import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clip, maskSecrets, parseTranscriptLine, summarizeTool } from '../server/claude/transcript.ts';

const line = (o: unknown) => JSON.stringify(o);

test('prompt del usuario y respuesta del agente', () => {
  const u = parseTranscriptLine(line({ type: 'user', timestamp: '2026-10-25T10:00:00Z', message: { role: 'user', content: 'hola' } }), 10);
  assert.equal(u.length, 1);
  assert.equal(u[0].kind, 'user');
  assert.equal(u[0].id, '10.0');
  assert.equal(u[0].at, Date.parse('2026-10-25T10:00:00Z'));
  const a = parseTranscriptLine(line({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Listo.' }] } }), 11);
  assert.deepEqual(a.map((e) => [e.kind, e.text]), [['agent', 'Listo.']]);
});

test('herramientas y resultados', () => {
  const t = parseTranscriptLine(line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test\nsegunda línea' } }] } }), 1);
  assert.equal(t[0].kind, 'tool');
  assert.equal(t[0].tool, 'Bash');
  assert.equal(t[0].text, 'Bash: npm test');
  const r = parseTranscriptLine(line({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: 'falló' }], is_error: true }] } }), 2);
  assert.equal(r[0].kind, 'result');
  assert.equal(r[0].error, true);
});

test('ruido interno se omite y los comandos de barra se resumen', () => {
  assert.deepEqual(parseTranscriptLine(line({ type: 'user', isMeta: true, message: { content: 'x' } }), 1), []);
  assert.deepEqual(parseTranscriptLine(line({ type: 'user', message: { content: '<system-reminder>solo esto</system-reminder>' } }), 1), []);
  const c = parseTranscriptLine(line({ type: 'user', message: { content: '<command-name>/clear</command-name><command-args></command-args>' } }), 1);
  assert.deepEqual([c[0].kind, c[0].text], ['system', '/clear']);
  assert.deepEqual(parseTranscriptLine('esto no es json', 1), []);
});

test('los secretos se enmascaran', () => {
  assert.ok(!maskSecrets('clave sk-ant-api03-abcdefghijklmnop').includes('abcdefghij'));
  assert.ok(!maskSecrets('ghp_abcdefghijklmnopqrstuvwxyz0123').includes('abcdefghij'));
  assert.ok(!maskSecrets('password=hunter2hunter2').includes('hunter2'));
  const e = parseTranscriptLine(line({ type: 'user', message: { content: 'mi token: Bearer abcdefghijklmnopqrstuvwxyz' } }), 1);
  assert.ok(!e[0].text.includes('abcdefghijklmnop'));
});

test('clip no parte un emoji a la mitad', () => {
  const s = `${'a'.repeat(9)}😀bbbb`;
  assert.equal(clip(s, 10), `${'a'.repeat(9)}…`);
  assert.equal(clip('corto', 10), 'corto');
});

test('summarizeTool para varias herramientas', () => {
  assert.equal(summarizeTool('Read', { file_path: 'C:\\a\\b.java' }), 'Read: C:\\a\\b.java');
  assert.equal(summarizeTool('Grep', { pattern: 'foo' }), 'Grep: foo');
  assert.equal(summarizeTool('Desconocida', {}), 'Desconocida');
});

test('las herramientas de archivo llevan su ruta', () => {
  const use = (name: string, input: unknown) =>
    parseTranscriptLine(line({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } }), 1)[0];
  const edit = use('Edit', { file_path: 'C:\\p\\a.ts' });
  assert.equal(edit.file, 'C:\\p\\a.ts');
  assert.equal(edit.line, undefined);
  const read = use('Read', { file_path: '/p/b.ts', offset: 40 });
  assert.equal(read.file, '/p/b.ts');
  assert.equal(read.line, 40);
  assert.equal(use('Read', { file_path: '/p/b.ts', offset: -2 }).line, undefined);
  assert.equal(use('NotebookEdit', { notebook_path: '/p/n.ipynb' }).file, '/p/n.ipynb');
  assert.equal(use('Bash', { command: 'ls' }).file, undefined);
});

test('la ruta del archivo también pasa por maskSecrets', () => {
  const e = parseTranscriptLine(line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/tmp/ghp_abcdefghijklmnopqrstuvwxyz0123.txt' } }] } }), 1)[0];
  assert.ok(e.file && !e.file.includes('abcdefghij'));
});
