import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { indexEntries, parseNote, readNote, scanMemory, wikiLinks } from '../server/claude/memory.ts';
import type { Account } from '../server/config.ts';

/** Una cuenta de Claude Code de mentira con los archivos dados (rutas relativas a su carpeta). */
function fakeAccount(files: Record<string, string>): { acc: Account; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'atl-mem-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return { acc: { id: 'default', dir, isDefault: true }, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const note = (name: string, type: string, body = '', description = `sobre ${name}`) =>
  `---\nname: ${name}\n${description ? `description: ${description}\n` : ''}metadata:\n  type: ${type}\n---\n${body}\n`;

test('parseNote lee metadata.type y description', () => {
  const n = parseNote('---\nname: sin-compilacion\ndescription: solo sintaxis borrable\nmetadata:\n  type: feedback\n---\nCuerpo [[otra]]', 'sin-compilacion.md');
  assert.deepEqual([n.name, n.description, n.type, n.body], ['sin-compilacion', 'solo sintaxis borrable', 'feedback', 'Cuerpo [[otra]]']);
});

test('parseNote acepta type de primer nivel y cae a unknown sin cabecera', () => {
  assert.equal(parseNote('---\nname: a\ntype: user\n---\nx', 'a.md').type, 'user');
  const s = parseNote('texto suelto', 'suelta.md');
  assert.deepEqual([s.name, s.type, s.body], ['suelta', 'unknown', 'texto suelto']);
});

test('parseNote: un tipo que no existe cuenta como unknown', () => {
  assert.equal(parseNote('---\nname: a\nmetadata:\n  type: rara\n---\nx', 'a.md').type, 'unknown');
});

test('wikiLinks: únicos y recortados', () => {
  assert.deepEqual(wikiLinks('ver [[ a ]] y [[b]] y otra vez [[a]]'), ['a', 'b']);
});

test('indexEntries: solo los .md, sin carpeta', () => {
  assert.deepEqual(indexEntries('- [Uno](uno.md) — gancho\n- [Web](https://x.y)\n- [Dos](sub/dos.md)'), ['uno.md', 'dos.md']);
});

const ATL = 'projects/C--x-atalaya/memory';

test('scanMemory: grupo con etiqueta del cwd conocido, índice, enlaces y problemas', () => {
  const { acc, done } = fakeAccount({
    [`${ATL}/MEMORY.md`]: '- [A](a.md) — regla\n- [B](b.md) — otra\n',
    [`${ATL}/a.md`]: note('a', 'feedback', 'ver [[b]] y [[nada]]'),
    [`${ATL}/b.md`]: note('b', 'project', '', ''),
    [`${ATL}/c.md`]: note('c', 'user'),
  });
  try {
    const m = scanMemory([acc], ['C:\\x\\atalaya']);
    assert.equal(m.groups.length, 1);
    assert.equal(m.groups[0].label, 'ATALAYA');
    assert.equal(m.groups[0].cwd, 'C:\\x\\atalaya');
    const by = (n: string) => m.notes.find((x) => x.name === n)!;
    assert.deepEqual(by('a').links, [by('b').id]);
    assert.equal(by('a').type, 'feedback');
    assert.equal(by('c').indexed, false);
    assert.equal(by('a').indexed, true);
    assert.equal(by('MEMORY').type, 'index');
    assert.deepEqual([...by('MEMORY').links].sort(), [by('a').id, by('b').id].sort());
    assert.deepEqual(m.problems.map((p) => p.kind).sort(), ['broken-link', 'no-description', 'not-indexed']);
    assert.match(m.problems.find((p) => p.kind === 'broken-link')!.text, /\[\[nada\]\] no existe/);
  } finally {
    done();
  }
});

test('scanMemory: sin MEMORY.md nadie queda «no listado»', () => {
  const { acc, done } = fakeAccount({ [`${ATL}/x.md`]: note('x', 'user') });
  try {
    const m = scanMemory([acc], []);
    assert.equal(m.notes[0].indexed, true);
    assert.deepEqual(m.problems, []);
  } finally {
    done();
  }
});

test('scanMemory: cabecera rota → unknown y aviso no-type', () => {
  const { acc, done } = fakeAccount({ [`${ATL}/suelta.md`]: 'texto suelto' });
  try {
    const m = scanMemory([acc], []);
    assert.equal(m.notes[0].name, 'suelta');
    assert.equal(m.notes[0].type, 'unknown');
    assert.ok(m.problems.some((p) => p.kind === 'no-type' && p.noteId === m.notes[0].id));
  } finally {
    done();
  }
});

test('scanMemory: carpeta cuyo cwd no se conoce usa la última parte del nombre', () => {
  const { acc, done } = fakeAccount({ 'projects/C--a-b-agente-ventas/memory/x.md': note('x', 'user') });
  try {
    const g = scanMemory([acc], []).groups[0];
    assert.equal(g.label, 'VENTAS');
    assert.equal(g.cwd, undefined);
  } finally {
    done();
  }
});

test('scanMemory: MEMORY.md de más de 200 líneas', () => {
  const { acc, done } = fakeAccount({ [`${ATL}/MEMORY.md`]: '- línea\n'.repeat(201) });
  try {
    const p = scanMemory([acc], []).problems.find((x) => x.kind === 'index-too-long');
    assert.ok(p);
    assert.match(p.text, /201 líneas/);
  } finally {
    done();
  }
});

test('scanMemory: MEMORY.md que enlaza a un archivo que no está', () => {
  const { acc, done } = fakeAccount({ [`${ATL}/MEMORY.md`]: '- [Fantasma](fantasma.md)\n' });
  try {
    assert.ok(scanMemory([acc], []).problems.some((x) => x.kind === 'index-missing-file' && /fantasma\.md/.test(x.text)));
  } finally {
    done();
  }
});

test('scanMemory: CLAUDE.md de la cuenta va a GLOBAL y el del proyecto a su grupo', () => {
  const { acc, done } = fakeAccount({ 'CLAUDE.md': '# Reglas globales', [`${ATL}/a.md`]: note('a', 'user') });
  const proj = mkdtempSync(join(tmpdir(), 'atl-proj-'));
  writeFileSync(join(proj, 'CLAUDE.md'), '# Reglas del proyecto');
  try {
    const m = scanMemory([acc], [proj]);
    const global = m.groups.find((g) => g.label === 'GLOBAL')!;
    const gNote = m.notes.find((n) => n.group === global.id)!;
    assert.equal(gNote.type, 'instructions');
    const pNote = m.notes.find((n) => n.path === join(proj, 'CLAUDE.md'))!;
    assert.equal(pNote.type, 'instructions');
    assert.equal(m.groups.find((g) => g.id === pNote.group)!.cwd, proj);
    assert.ok(!m.problems.some((p) => p.kind === 'no-type' || p.kind === 'no-description'), 'los CLAUDE.md no llevan cabecera');
  } finally {
    done();
    rmSync(proj, { recursive: true, force: true });
  }
});

test('readNote: id inventado o con .. no lee nada; id válido devuelve texto enmascarado', () => {
  const { acc, done } = fakeAccount({ [`${ATL}/a.md`]: note('a', 'reference', 'la clave es sk-ant-api03-abcdefghijklmnop'), 'secreto.md': 'no' });
  try {
    assert.equal(readNote([acc], [], 'default|..|..|secreto.md'), undefined);
    assert.equal(readNote([acc], [], 'default|C--x-atalaya|../../secreto.md'), undefined);
    assert.equal(readNote([acc], [], 'cualquier-cosa'), undefined);
    const id = scanMemory([acc], []).notes[0].id;
    const r = readNote([acc], [], id)!;
    assert.ok(r.text.includes('sk-ant-••••'));
    assert.ok(!r.text.includes('abcdefghijklmnop'));
  } finally {
    done();
  }
});

test('scanMemory: la description que sale también va enmascarada', () => {
  const { acc, done } = fakeAccount({ [`${ATL}/a.md`]: note('a', 'reference', '', 'token: abcdef123456') });
  try {
    assert.equal(scanMemory([acc], []).notes[0].description, 'token: ••••');
  } finally {
    done();
  }
});

test('demoBrain: cada enlace apunta a una nota que existe y cada nota a un grupo que existe', async () => {
  const { demoBrain, demoTouches } = await import('../server/demo.ts');
  const m = demoBrain();
  const ids = new Set(m.notes.map((n) => n.id));
  const groups = new Set(m.groups.map((g) => g.id));
  assert.ok(m.notes.length >= 12);
  for (const n of m.notes) {
    assert.ok(groups.has(n.group), `grupo de ${n.id}`);
    for (const l of n.links) assert.ok(ids.has(l), `${n.id} → ${l}`);
  }
  for (const p of m.problems) if (p.noteId) assert.ok(ids.has(p.noteId));
  assert.deepEqual([...new Set(m.problems.map((p) => p.kind))].sort(), ['broken-link', 'index-missing-file', 'index-too-long', 'no-description', 'no-type', 'not-indexed']);
  const t = demoTouches(['demo:a', 'demo:b'], 1_000_000);
  assert.ok(t.length > 0);
  assert.ok(t.some((x) => m.notes.some((n) => n.path === x.path)), 'algún toque cae en una nota');
  assert.ok(t.every((x) => x.at <= 1_000_000 && x.at > 1_000_000 - 600_000));
});

test('GET /api/brain y /api/brain/note: memoria, id inventado → 404, otro origen → 403', async () => {
  const { createServer } = await import('node:http');
  const { createApp } = await import('../server/http.ts');
  const { PtyManager } = await import('../server/pty.ts');
  const { World } = await import('../server/world.ts');
  const { TouchFeed } = await import('../server/claude/touches.ts');
  const { acc, done } = fakeAccount({ [`${ATL}/a.md`]: note('a', 'feedback', 'hola') });
  const config = { host: '127.0.0.1', port: 0, demo: false, allowedHosts: [], trustedNets: [], accounts: [acc], root: process.cwd() };
  const ptys = new PtyManager({ spawn: null, accounts: () => config.accounts, onChange: () => {} });
  const world = new World({ config, ptys, readRegistry: () => ({ ok: true, entries: [] }) });
  const server = createServer(createApp({ config, world, ptys, touches: new TouchFeed({ world, accounts: config.accounts }) }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const m = (await (await fetch(`${base}/api/brain`)).json()) as { notes: Array<{ id: string; name: string }> };
    assert.deepEqual(m.notes.map((n) => n.name), ['a']);
    const ok = await fetch(`${base}/api/brain/note?id=${encodeURIComponent(m.notes[0].id)}`);
    assert.equal(ok.status, 200);
    assert.match(((await ok.json()) as { text: string }).text, /hola/);
    assert.equal((await fetch(`${base}/api/brain/note?id=${encodeURIComponent('../../x')}`)).status, 404);
    assert.equal((await fetch(`${base}/api/brain`, { headers: { Origin: 'http://evil.example' } })).status, 403);
  } finally {
    server.close();
    ptys.dispose();
    done();
  }
});

test('scanMemory: el texto de los avisos del médico también va enmascarado', () => {
  const { acc, done } = fakeAccount({
    [`${ATL}/MEMORY.md`]: '- [x](sk-ant-abcdefghijklmnop.md)\n- [a](a.md)\n',
    [`${ATL}/a.md`]: note('a', 'reference', 'ver [[sk-ant-qrstuvwxyzabcdef]]', 'algo'),
  });
  try {
    const texts = scanMemory([acc], []).problems.map((p) => `${p.text} ${p.textZh}`).join('\n');
    assert.ok(texts.includes('sk-ant-••••'), texts);
    assert.ok(!texts.includes('abcdefghijklmnop') && !texts.includes('qrstuvwxyzabcdef'), texts);
  } finally {
    done();
  }
});

test('GET /api/brain: tras un toque que escribe en memory/, la memoria se relee sin esperar a la caché', async () => {
  const { createServer } = await import('node:http');
  const { writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { createApp } = await import('../server/http.ts');
  const { PtyManager } = await import('../server/pty.ts');
  const { World } = await import('../server/world.ts');
  const { TouchFeed } = await import('../server/claude/touches.ts');
  const { acc, done } = fakeAccount({ [`${ATL}/a.md`]: note('a', 'feedback', 'hola') });
  const config = { host: '127.0.0.1', port: 0, demo: false, allowedHosts: [], trustedNets: [], accounts: [acc], root: process.cwd() };
  const ptys = new PtyManager({ spawn: null, accounts: () => config.accounts, onChange: () => {} });
  const world = new World({ config, ptys, readRegistry: () => ({ ok: true, entries: [] }) });
  const touches = new TouchFeed({ world, accounts: config.accounts });
  const server = createServer(createApp({ config, world, ptys, touches }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const names = async () => ((await (await fetch(`${base}/api/brain`)).json()) as { notes: Array<{ name: string }> }).notes.map((n) => n.name).sort();
  try {
    assert.deepEqual(await names(), ['a']);
    const file = join(acc.dir, ATL, 'b.md');
    writeFileSync(file, note('b', 'user', 'nueva'));
    touches.emit('touch', { agentId: 'x', action: 'write', path: file, at: Date.now() });
    assert.deepEqual(await names(), ['a', 'b']);
  } finally {
    server.close();
    ptys.dispose();
    done();
  }
});
