import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentProblems, cleanDraft, importAgentMarkdown, parseAgentFile, renderAgentFile, slugify } from '../shared/agentfile.ts';

test('slugify: acentos, mayúsculas y símbolos se convierten en un nombre válido', () => {
  assert.equal(slugify('Revisor de Código'), 'revisor-de-codigo');
  assert.equal(slugify('  Ñandú__v2!! '), 'nandu-v2');
  assert.equal(slugify('123 prueba'), 'prueba');
  assert.equal(slugify('???'), '');
  assert.ok(slugify('a'.repeat(100)).length <= 41);
});

test('parseAgentFile: listas YAML, corchetes, bloques plegados y claves extra', () => {
  const p = parseAgentFile('---\nname: x\ndescription: >\n  Primera línea\n  segunda línea\ntools:\n  - Read\n  - "Grep"\ncolor: blue\nmodel: opus\n---\ncuerpo');
  assert.equal(p?.description, 'Primera línea segunda línea');
  assert.deepEqual(p?.tools, ['Read', 'Grep']);
  assert.deepEqual(p?.extraKeys, ['color']);
  assert.deepEqual(parseAgentFile('---\nname: y\ntools: [Read, Bash]\n---\nz')?.tools, ['Read', 'Bash']);
  // CRLF y cierre sin salto de línea final
  assert.equal(parseAgentFile('---\r\nname: w\r\n---')?.name, 'w');
});

test('renderAgentFile y parseAgentFile son inversos', () => {
  const d = cleanDraft({ name: 'guardia', description: 'Vigila: errores', prompt: 'Eres un guardia.\nSé breve.', model: 'haiku', tools: ['Read', 'Grep'] });
  const back = parseAgentFile(renderAgentFile(d));
  assert.deepEqual([back?.name, back?.description, back?.model, back?.tools, back?.prompt], ['guardia', 'Vigila: errores', 'haiku', ['Read', 'Grep'], 'Eres un guardia.\nSé breve.']);
});

test('agentProblems: nombre, descripción, instrucciones, modelo y herramientas', () => {
  const ok = { name: 'ok-1', description: 'd', prompt: 'p' };
  assert.deepEqual(agentProblems(ok), {});
  assert.match(agentProblems({ ...ok, name: '../x' }).name ?? '', /nombre/);
  assert.match(agentProblems({ ...ok, description: '' }).description ?? '', /descripción/);
  assert.match(agentProblems({ ...ok, description: 'x'.repeat(2001) }).description ?? '', /2000/);
  assert.deepEqual(agentProblems({ ...ok, description: 'x'.repeat(2000) }), {});
  // Un agente real de ~37 000 caracteres (y bastante más) es válido; solo se corta la cota de cordura.
  assert.deepEqual(agentProblems({ ...ok, prompt: 'x'.repeat(37_593) }), {});
  assert.match(agentProblems({ ...ok, prompt: 'x'.repeat(200_001) }).prompt ?? '', /200000/);
  assert.match(agentProblems({ ...ok, model: 'gpt' }).model ?? '', /modelo/);
  assert.match(agentProblems({ ...ok, tools: ['Rm'] }).tools ?? '', /herramienta/);
});

test('importAgentMarkdown: un archivo completo no deja nada por pedir', () => {
  const raw = '---\nname: revisor-codigo\ndescription: Revisa el código\ntools: Read, Grep\nmodel: sonnet\n---\n\nEres un revisor.\n';
  const r = importAgentMarkdown(raw, 'revisor-codigo.md');
  assert.equal(r.hadHeader, true);
  assert.deepEqual(r.notes, []);
  assert.deepEqual(agentProblems(r.draft), {});
  assert.deepEqual([r.draft.model, r.draft.tools], ['sonnet', ['Read', 'Grep']]);
});

test('importAgentMarkdown: sin cabecera todo es instrucciones y el nombre sale del archivo', () => {
  const r = importAgentMarkdown('Eres un traductor.\nTraduce todo.', 'Mi Traductor.md');
  assert.equal(r.hadHeader, false);
  assert.equal(r.draft.name, 'mi-traductor');
  assert.equal(r.draft.prompt, 'Eres un traductor.\nTraduce todo.');
  assert.deepEqual(Object.keys(agentProblems(r.draft)), ['description']);
  assert.equal(r.notes.length, 1);
});

test('importAgentMarkdown: nombre inválido se ajusta, modelo raro se hereda y se avisa de lo que se pierde', () => {
  const raw = '---\nname: Mi Agente Útil\ndescription: d\nmodel: claude-opus-9\ncolor: red\npermissionMode: plan\n---\np';
  const r = importAgentMarkdown(raw, 'x.md');
  assert.equal(r.draft.name, 'mi-agente-util');
  assert.equal(r.draft.model, undefined);
  assert.equal(r.notes.length, 3);
  assert.ok(r.notes.every((n) => n.es && n.zh));
  assert.equal(importAgentMarkdown('---\nname: a\ndescription: d\nmodel: inherit\n---\np', 'a.md').notes.length, 0);
});

test('importAgentMarkdown: herramientas desconocidas nunca se convierten en «todas»', () => {
  const some = importAgentMarkdown('---\nname: ab\ndescription: d\ntools: Read, mcp__x__y\n---\np', 'ab.md');
  assert.deepEqual(some.draft.tools, ['Read']);
  const none = importAgentMarkdown('---\nname: ab\ndescription: d\ntools: mcp__x__y\n---\np', 'ab.md');
  assert.deepEqual(none.draft.tools, ['Read', 'Grep', 'Glob']);
});

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/http.ts';
import { PtyManager } from '../server/pty.ts';
import { World } from '../server/world.ts';
import { TouchFeed } from '../server/claude/touches.ts';
import { parseAgentFile as parseBack } from '../shared/agentfile.ts';

test('POST /api/agent-defs: unas instrucciones largas (incluso mayores que el tope por defecto del cuerpo) se guardan enteras', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atalaya-long-'));
  const cfgDir = join(dir, '.claude');
  mkdirSync(cfgDir);
  const accounts = [{ id: 'default', dir: cfgDir, isDefault: true }];
  const config = { host: '127.0.0.1', port: 0, demo: false, allowedHosts: [], trustedNets: [], accounts, root: process.cwd() };
  const ptys = new PtyManager({ spawn: null, accounts: () => accounts, onChange: () => {} });
  const world = new World({ config, ptys, readRegistry: () => ({ ok: true, entries: [] }) });
  const server = createServer(createApp({ config, world, ptys, touches: new TouchFeed({ world, accounts: config.accounts }) }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    // ~45 000 caracteres (el caso real) y otro de 100 000 caracteres chinos (~300 KB en JSON: por encima de los 256 KB que
    // admitía el cuerpo por defecto, pero dentro de la cota de 200 000 caracteres).
    for (const [name, unit, size] of [['largo-real', 'Línea de instrucciones con acentos y ñ.\n', 45_000], ['enorme', '指令说明，请仔细阅读。\n', 100_000]] as const) {
      const prompt = unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
      const res = await fetch(`${base}/api/agent-defs`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ name, description: 'd', prompt, scope: 'user' }) });
      assert.equal(res.status, 201, await res.clone().text());
      const back = parseBack(readFileSync(join(cfgDir, 'agents', `${name}.md`), 'utf8'));
      assert.equal(back?.prompt, prompt.trim());
    }
  } finally {
    server.close();
    ptys.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
