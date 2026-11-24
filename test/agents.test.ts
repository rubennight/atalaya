import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentDefError, createAgentDef, listAgentDefs, parseAgentFile } from '../server/claude/agents.ts';
import { PtyManager } from '../server/pty.ts';

test('parseAgentFile lee frontmatter con comillas y continuaciones', () => {
  const p = parseAgentFile('---\nname: revisor\ndescription: "Revisa: código y pruebas"\ntools: Read, Grep\nmodel: sonnet\n---\n\nEres un revisor.\n');
  assert.deepEqual([p?.name, p?.description, p?.model, p?.tools], ['revisor', 'Revisa: código y pruebas', 'sonnet', ['Read', 'Grep']]);
  assert.equal(p?.prompt, 'Eres un revisor.');
  const folded = parseAgentFile('---\ndescription: primera\n  segunda línea\n---\ncuerpo', 'sin-nombre');
  assert.deepEqual([folded?.name, folded?.description], ['sin-nombre', 'primera segunda línea']);
  assert.equal(parseAgentFile('sin frontmatter'), undefined);
});

test('createAgentDef escribe, se lista y no pisa', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cd98-'));
  try {
    const cfg = join(dir, '.claude');
    mkdirSync(cfg);
    const acc = [{ id: 'default', dir: cfg, isDefault: true }];
    const d = createAgentDef(acc, { name: 'guardia', description: 'Vigila: errores', prompt: 'Eres un guardia.\nSé breve.', scope: 'user', model: 'haiku', tools: ['Read', 'Grep'] });
    assert.ok(existsSync(d.path));
    const raw = readFileSync(d.path, 'utf8');
    assert.match(raw, /^---\nname: guardia\ndescription: "Vigila: errores"\ntools: Read, Grep\nmodel: haiku\n---/);
    const proj = join(dir, 'proyecto');
    mkdirSync(proj);
    createAgentDef(acc, { name: 'doc-writer', description: 'Documenta', prompt: 'Documenta.', scope: 'project', cwd: proj });
    const all = listAgentDefs(acc, [proj, proj]);
    assert.deepEqual(all.map((a) => [a.name, a.scope]), [['doc-writer', 'project'], ['guardia', 'user']]);
    assert.equal(all.find((a) => a.name === 'guardia')?.model, 'haiku');
    assert.throws(() => createAgentDef(acc, { name: 'guardia', description: 'x', prompt: 'y', scope: 'user' }), (e: unknown) => e instanceof AgentDefError && e.status === 409);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createAgentDef rechaza nombres con rutas, herramientas raras y datos vacíos', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cd98-'));
  try {
    const acc = [{ id: 'default', dir, isDefault: true }];
    const base = { description: 'd', prompt: 'p', scope: 'user' as const };
    for (const name of ['../x', 'Mayus', 'a', 'con espacio', 'x/y']) assert.throws(() => createAgentDef(acc, { ...base, name }), /nombre/);
    assert.throws(() => createAgentDef(acc, { ...base, name: 'ok-1', tools: ['Rm'] }), /herramienta/);
    assert.throws(() => createAgentDef(acc, { ...base, name: 'ok-1', description: ' ' }), /descripción/);
    assert.throws(() => createAgentDef(acc, { ...base, name: 'ok-1', prompt: '' }), /instrucciones/);
    assert.throws(() => createAgentDef(acc, { ...base, name: 'ok-1', scope: 'project', cwd: join(dir, 'no-existe') }), /no existe/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PtyManager lanza claude --agent y valida el nombre', () => {
  const spawned: string[][] = [];
  const spawn = (_f: string, a: string[]) => {
    spawned.push(a);
    return { pid: 1, onData() {}, onExit() {}, write() {}, resize() {}, kill() {} };
  };
  const ptys = new PtyManager({ spawn, claudeBin: '/bin/claude', accounts: () => [{ id: 'default', dir: '/x', isDefault: true }], onChange: () => {}, platform: 'linux' });
  const info = ptys.create({ cwd: process.cwd(), agent: 'guardia' });
  assert.deepEqual(spawned[0], ['--agent', 'guardia']);
  assert.equal(info.agentName, 'guardia');
  assert.throws(() => ptys.create({ cwd: process.cwd(), agent: '--dangerously-skip-permissions' }), /inválido/);
});

test('PtyManager anota el tamaño del terminal al abrirlo y al cambiarlo', () => {
  const sizes: number[][] = [];
  let changes = 0;
  const spawn = () => ({ pid: 1, onData() {}, onExit() {}, write() {}, resize(c: number, r: number) { sizes.push([c, r]); }, kill() {} });
  const ptys = new PtyManager({ spawn, claudeBin: '/bin/claude', accounts: () => [{ id: 'default', dir: '/x', isDefault: true }], onChange: () => changes++, platform: 'linux' });
  const info = ptys.create({ cwd: process.cwd(), cols: 100, rows: 30 });
  assert.deepEqual([info.cols, info.rows], [100, 30]);
  const before = changes;
  ptys.resize(info.id, 90, 9999);
  const now = ptys.status().terminals.find((t) => t.id === info.id)!;
  assert.deepEqual([now.cols, now.rows], [90, 200]);
  assert.deepEqual(sizes, [[90, 200]]);
  assert.equal(changes, before + 1);
  // El mismo tamaño otra vez no avisa a nadie (la xterm reajusta a menudo mientras se arrastra la esquina).
  ptys.resize(info.id, 90, 200);
  assert.equal(changes, before + 1);
});
