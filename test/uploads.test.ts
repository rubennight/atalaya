import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_UPLOAD, UPLOAD_TTL_MS, cleanOldUploads, safeName, saveUpload } from '../server/uploads.ts';
import { frontmatterValue, listCustomCommands } from '../server/claude/commands.ts';

test('safeName: sin carpetas, espacios ni caracteres raros, y conserva la extensión', () => {
  assert.equal(safeName('C:\\Users\\yo\\Mi foto (1).PNG'), 'Mi_foto_1_.PNG');
  assert.equal(safeName('../../etc/passwd'), 'passwd');
  assert.equal(safeName('.bashrc'), 'bashrc');
  assert.equal(safeName('canción ñandú.jpg'), 'cancion_nandu.jpg');
  assert.equal(safeName('???'), 'archivo');
  assert.ok(safeName('a'.repeat(300) + '.png').length <= 80);
});

test('saveUpload: guarda la copia con prefijo aleatorio, rechaza vacíos y exceso de tamaño', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atalaya-test-'));
  const a = saveUpload('x.png', Buffer.from('abc'), dir);
  const b = saveUpload('x.png', Buffer.from('abc'), dir);
  assert.notEqual(a.path, b.path);
  assert.ok(a.path.startsWith(dir) && a.path.endsWith('-x.png'));
  assert.equal(readFileSync(a.path, 'utf8'), 'abc');
  assert.throws(() => saveUpload('v.txt', Buffer.alloc(0), dir), /vacío/);
  assert.throws(() => saveUpload('g.bin', Buffer.alloc(MAX_UPLOAD + 1), dir), /supera/);
});

test('cleanOldUploads: borra lo que pasó del plazo y respeta lo reciente', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atalaya-test-'));
  const old = saveUpload('viejo.txt', Buffer.from('1'), dir).path;
  const fresh = saveUpload('nuevo.txt', Buffer.from('2'), dir).path;
  const past = new Date(Date.now() - UPLOAD_TTL_MS - 60_000);
  utimesSync(old, past, past);
  cleanOldUploads(dir);
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(fresh), true);
});

test('frontmatterValue: valor simple, entre comillas y plegado con >', () => {
  assert.equal(frontmatterValue('---\ndescription: "Hace algo"\n---\ncuerpo', 'description'), 'Hace algo');
  assert.equal(frontmatterValue('---\nname: x\ndescription: >\n  una frase\n  larga\n---\n', 'description'), 'una frase larga');
  assert.equal(frontmatterValue('sin frontmatter', 'description'), undefined);
});

test('listCustomCommands: usuario, proyecto, subcarpetas con ":" y skills; el proyecto gana a igualdad de nombre', () => {
  const home = mkdtempSync(join(tmpdir(), 'atalaya-cfg-'));
  const proj = mkdtempSync(join(tmpdir(), 'atalaya-proj-'));
  mkdirSync(join(home, 'commands', 'git'), { recursive: true });
  writeFileSync(join(home, 'commands', 'hola.md'), '---\ndescription: Saluda\n---\nDi hola');
  writeFileSync(join(home, 'commands', 'git', 'commit.md'), '# Haz un commit\nresto');
  mkdirSync(join(home, 'skills', 'revisar'), { recursive: true });
  writeFileSync(join(home, 'skills', 'revisar', 'SKILL.md'), '---\nname: revisar\ndescription: Revisa código\n---\n');
  mkdirSync(join(proj, '.claude', 'commands'), { recursive: true });
  writeFileSync(join(proj, '.claude', 'commands', 'hola.md'), '---\ndescription: Saluda (proyecto)\n---\n');
  writeFileSync(join(proj, '.claude', 'commands', 'no valido!.md'), 'x');
  const list = listCustomCommands(home, proj);
  const by = Object.fromEntries(list.map((c) => [c.name, c]));
  assert.equal(by.hola.description, 'Saluda (proyecto)');
  assert.equal(by.hola.source, 'project');
  assert.equal(by['git:commit'].description, 'Haz un commit');
  assert.equal(by.revisar.source, 'skill');
  assert.equal(Object.keys(by).includes('no valido!'), false);
});

test('listCustomCommands: carpetas inexistentes dan lista vacía', () => {
  assert.deepEqual(listCustomCommands('/no/existe/a', '/no/existe/b'), []);
});

import { filterCommands } from '../client/src/ui/slash.ts';
import { BUILTIN_COMMANDS } from '../shared/slash.ts';

test('filterCommands: primero los que empiezan por el texto, luego los que lo contienen y por último la descripción', () => {
  const all = [
    { name: 'review', description: 'Revisa un PR', source: 'builtin' as const },
    { name: 'pr-comments', description: 'Comentarios', source: 'builtin' as const },
    { name: 'init', description: 'Crea CLAUDE.md para revisar', source: 'builtin' as const },
    { name: 'prune', description: 'x', source: 'user' as const },
  ];
  assert.deepEqual(filterCommands(all, 'pr').map((c) => c.name), ['pr-comments', 'prune', 'review']);
  assert.deepEqual(filterCommands(all, 'revis').map((c) => c.name), ['init', 'review']);
  assert.equal(filterCommands(all, 'zzz').length, 0);
  assert.equal(filterCommands(all, '').length, 4);
  assert.ok(BUILTIN_COMMANDS.every((c) => /^[a-z][a-z-]*$/.test(c.name)) && new Set(BUILTIN_COMMANDS.map((c) => c.name)).size === BUILTIN_COMMANDS.length);
});

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/http.ts';
import { PtyManager } from '../server/pty.ts';
import { World } from '../server/world.ts';
import { TouchFeed } from '../server/claude/touches.ts';
import { uploadsDir } from '../server/uploads.ts';

test('POST /api/upload: guarda el archivo, exige octet-stream y origen propio', async () => {
  const config = { host: '127.0.0.1', port: 0, demo: false, allowedHosts: [], trustedNets: [], accounts: [{ id: 'default', dir: '/c', isDefault: true }], root: process.cwd() };
  const ptys = new PtyManager({ spawn: null, accounts: () => config.accounts, onChange: () => {} });
  const world = new World({ config, ptys, readRegistry: () => ({ ok: true, entries: [] }) });
  const server = createServer(createApp({ config, world, ptys, touches: new TouchFeed({ world, accounts: config.accounts }) }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const ok = await fetch(`${base}/api/upload?name=${encodeURIComponent('mi captura (1).png')}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Origin: base }, body: Buffer.from('PNGDATA') });
    assert.equal(ok.status, 201);
    const j = (await ok.json()) as { path: string; name: string; size: number };
    assert.ok(j.path.startsWith(uploadsDir()) && j.name === 'mi_captura_1_.png' && j.size === 7);
    assert.equal(readFileSync(j.path, 'utf8'), 'PNGDATA');
    const wrongType = await fetch(`${base}/api/upload?name=a.txt`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{}' });
    assert.equal(wrongType.status, 415);
    const foreign = await fetch(`${base}/api/upload?name=a.txt`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Origin: 'http://evil.example' }, body: 'x' });
    assert.equal(foreign.status, 403);
    const empty = await fetch(`${base}/api/upload?name=a.txt`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Origin: base }, body: '' });
    assert.equal(empty.status, 400);
  } finally {
    server.close();
    ptys.dispose();
  }
});
