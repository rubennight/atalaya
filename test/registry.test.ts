import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRegistryEntry, readRegistry, registryStatus } from '../server/claude/registry.ts';
import { discoverAccounts } from '../server/config.ts';
import { findTranscript, listRecentSessions, encodeCwd } from '../server/claude/history.ts';

test('parseRegistryEntry exige pid, sessionId y cwd', () => {
  assert.equal(parseRegistryEntry('{"pid":1}'), undefined);
  assert.equal(parseRegistryEntry('no json'), undefined);
  const e = parseRegistryEntry('{"pid":42,"sessionId":"abc","cwd":"C:\\\\x","status":"waiting","waitingFor":"aprobar","name":"mi sesión"}');
  assert.deepEqual([e?.pid, e?.status, e?.name], [42, 'waiting', 'mi sesión']);
  assert.equal(registryStatus(e!), 'waiting');
  assert.equal(registryStatus({ pid: 1, sessionId: 's', cwd: '/', status: 'busy' }), 'working');
  assert.equal(registryStatus({ pid: 1, sessionId: 's', cwd: '/' }), 'idle');
});

test('readRegistry descarta procesos muertos', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cd98-'));
  try {
    mkdirSync(join(dir, 'sessions'));
    writeFileSync(join(dir, 'sessions', '1.json'), '{"pid":1,"sessionId":"vivo","cwd":"/a"}');
    writeFileSync(join(dir, 'sessions', '2.json'), '{"pid":2,"sessionId":"muerto","cwd":"/b"}');
    writeFileSync(join(dir, 'sessions', '3.json'), '{roto');
    const r = readRegistry(dir, (pid) => pid === 1);
    assert.equal(r.ok, true);
    assert.deepEqual(r.entries.map((e) => e.sessionId), ['vivo']);
    assert.equal(readRegistry(join(dir, 'nada')).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('discoverAccounts encuentra ~/.claude y ~/.claude-*', () => {
  const home = mkdtempSync(join(tmpdir(), 'cd98-'));
  try {
    mkdirSync(join(home, '.claude'));
    mkdirSync(join(home, '.claude-trabajo', 'projects'), { recursive: true });
    mkdirSync(join(home, '.claude-server-commander'));
    writeFileSync(join(home, '.claude.json'), '{}');
    const accs = discoverAccounts({}, home);
    assert.deepEqual(accs.map((a) => a.id).sort(), ['default', 'trabajo']);
    assert.equal(accs.find((a) => a.id === 'default')?.isDefault, true);
    const forced = discoverAccounts({ ATALAYA_CLAUDE_DIRS: join(home, '.claude-trabajo') }, home);
    assert.deepEqual(forced.map((a) => a.id), ['trabajo']);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('historial: cwd y título salen del transcript; findTranscript lo ubica', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cd98-'));
  try {
    const cwd = 'C:\\Users\\ru\\mi proyecto';
    const proj = join(dir, 'projects', encodeCwd(cwd));
    mkdirSync(proj, { recursive: true });
    const lines = [
      JSON.stringify({ type: 'summary' }),
      JSON.stringify({ type: 'user', cwd, message: { content: 'arregla el login' } }),
    ].join('\n');
    writeFileSync(join(proj, 'sesion-0001.jsonl'), `${lines}\n`);
    const items = listRecentSessions([{ id: 'default', dir, isDefault: true }]);
    assert.equal(items.length, 1);
    assert.deepEqual([items[0].cwd, items[0].title, items[0].sessionId], [cwd, 'arregla el login', 'sesion-0001']);
    assert.ok(findTranscript(dir, cwd, 'sesion-0001')?.endsWith('sesion-0001.jsonl'));
    assert.equal(findTranscript(dir, cwd, 'otra'), undefined);
    assert.equal(listRecentSessions([{ id: 'default', dir, isDefault: true }], { exclude: new Set(['default:sesion-0001']) }).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
