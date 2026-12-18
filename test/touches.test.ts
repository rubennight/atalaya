import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TouchFeed, touchesFromLine } from '../server/claude/touches.ts';
import { encodeCwd } from '../server/claude/history.ts';
import type { World } from '../server/world.ts';
import type { Touch } from '../shared/types.ts';

const AT = '2026-12-09T10:00:00.000Z';

const toolLine = (blocks: unknown[], timestamp = AT) => JSON.stringify({ type: 'assistant', timestamp, message: { content: blocks } });

test('touchesFromLine: Read, Edit y Write con su hora', () => {
  const line = toolLine([
    { type: 'tool_use', name: 'Read', input: { file_path: 'C:\\p\\a.ts' } },
    { type: 'tool_use', name: 'Edit', input: { file_path: '/p/b.md' } },
    { type: 'tool_use', name: 'Write', input: { file_path: '/p/c.md' } },
    { type: 'tool_use', name: 'Bash', input: { command: 'ls' } },
  ]);
  const t = Date.parse(AT);
  assert.deepEqual(touchesFromLine(line, 'x', 0).map((x) => [x.action, x.path, x.at, x.agentId]), [
    ['read', 'C:\\p\\a.ts', t, 'x'],
    ['edit', '/p/b.md', t, 'x'],
    ['write', '/p/c.md', t, 'x'],
  ]);
});

test('touchesFromLine: MultiEdit y NotebookEdit cuentan como editar; sin hora usa la de respaldo', () => {
  const line = JSON.stringify({ type: 'assistant', message: { content: [
    { type: 'tool_use', name: 'MultiEdit', input: { file_path: '/p/m.ts' } },
    { type: 'tool_use', name: 'NotebookEdit', input: { notebook_path: '/p/n.ipynb' } },
  ] } });
  assert.deepEqual(touchesFromLine(line, 'x', 42).map((x) => [x.action, x.path, x.at]), [['edit', '/p/m.ts', 42], ['edit', '/p/n.ipynb', 42]]);
});

test('touchesFromLine: línea a medias o de usuario → nada', () => {
  assert.deepEqual(touchesFromLine('{"type":"assist', 'x', 0), []);
  assert.deepEqual(touchesFromLine(JSON.stringify({ type: 'user', message: { content: 'hola' } }), 'x', 0), []);
  assert.deepEqual(touchesFromLine(toolLine([{ type: 'tool_use', name: 'Read', input: {} }]), 'x', 0), []);
});

test('touchesFromLine: la ruta pasa por clean y maskSecrets', () => {
  const [t] = touchesFromLine(toolLine([{ type: 'tool_use', name: 'Read', input: { file_path: '/p/token=abcdef123456\x07.txt' } }]), 'x', 0);
  assert.ok(!t.path.includes('abcdef123456'));
  assert.ok(!t.path.includes('\x07'));
});

test('TouchFeed: lee lo nuevo del transcript y olvida lo de hace más de 10 min', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atl-touch-'));
  const cwd = 'C:\\x\\atalaya';
  const folder = join(dir, 'projects', encodeCwd(cwd));
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'abc.jsonl');
  const now = Date.parse(AT);
  writeFileSync(file, '');
  const agents = [{ id: 'default:abc', sessionId: 'abc', cwd, account: 'default' }];
  const world = { snapshot: () => ({ agents }) } as unknown as World;
  const feed = new TouchFeed({ world, accounts: [{ id: 'default', dir, isDefault: true }], now: () => now });
  const seen: Touch[] = [];
  feed.on('touch', (t: Touch) => seen.push(t));
  try {
    feed.poll();
    appendFileSync(file, toolLine([{ type: 'tool_use', name: 'Read', input: { file_path: '/p/viejo.ts' } }], new Date(now - 11 * 60_000).toISOString()) + '\n');
    appendFileSync(file, toolLine([{ type: 'tool_use', name: 'Edit', input: { file_path: '/p/nuevo.ts' } }]) + '\n');
    feed.poll();
    assert.deepEqual(feed.recent().map((t) => t.path), ['/p/nuevo.ts']);
    assert.deepEqual(seen.map((t) => t.path), ['/p/nuevo.ts']);
    assert.equal(seen[0].agentId, 'default:abc');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('TouchFeed: al empezar trae lo reciente que ya estaba en el transcript', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atl-touch-'));
  const cwd = '/x/atalaya';
  const folder = join(dir, 'projects', encodeCwd(cwd));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 's1.jsonl'), toolLine([{ type: 'tool_use', name: 'Read', input: { file_path: '/p/ya.ts' } }]) + '\n');
  const world = { snapshot: () => ({ agents: [{ id: 'default:s1', sessionId: 's1', cwd, account: 'default' }] }) } as unknown as World;
  const feed = new TouchFeed({ world, accounts: [{ id: 'default', dir, isDefault: true }], now: () => Date.parse(AT) });
  try {
    feed.poll();
    assert.deepEqual(feed.recent().map((t) => t.path), ['/p/ya.ts']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
