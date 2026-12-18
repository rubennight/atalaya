import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const logic = createRequire(import.meta.url)('../vscode/logic.cjs') as {
  isAtalayaHealth(body: unknown): boolean;
  nodeVersionOk(v: string): boolean;
  acceptMessage(data: unknown, origin: string, expected: string): { type: string; path: string; line?: number } | null;
  classifyPath(p: string, folders: string[], win: boolean): 'inside' | 'outside' | 'invalid';
  portOf(v: unknown): number;
};
const URL = 'http://127.0.0.1:4798';

test('isAtalayaHealth reconoce ATALAYA, también versiones anteriores sin `app`', () => {
  assert.equal(logic.isAtalayaHealth({ app: 'atalaya' }), true);
  assert.equal(logic.isAtalayaHealth({ ok: true, version: '0.1.0', pty: {} }), true);
  assert.equal(logic.isAtalayaHealth({ ok: true }), false);
  assert.equal(logic.isAtalayaHealth(null), false);
  assert.equal(logic.isAtalayaHealth('ok'), false);
});

test('nodeVersionOk exige Node 22.13 o más', () => {
  assert.equal(logic.nodeVersionOk('v22.13.0'), true);
  assert.equal(logic.nodeVersionOk('v22.12.9'), false);
  assert.equal(logic.nodeVersionOk('v24.1.0'), true);
  assert.equal(logic.nodeVersionOk('v18.0.0'), false);
  assert.equal(logic.nodeVersionOk('basura'), false);
});

test('acceptMessage: solo de nuestro origen, tipos conocidos y rutas válidas', () => {
  assert.deepEqual(logic.acceptMessage({ type: 'atalaya.open', path: '/a', line: 4 }, URL, URL), { type: 'atalaya.open', path: '/a', line: 4 });
  assert.deepEqual(logic.acceptMessage({ type: 'atalaya.diff', path: '/a', line: -1 }, URL, URL), { type: 'atalaya.diff', path: '/a' });
  assert.equal(logic.acceptMessage({ type: 'atalaya.open', path: '/a' }, 'http://evil', URL), null);
  assert.equal(logic.acceptMessage({ type: 'atalaya.borrar', path: '/a' }, URL, URL), null);
  assert.equal(logic.acceptMessage({ type: 'atalaya.open', path: 3 }, URL, URL), null);
  assert.equal(logic.acceptMessage({ type: 'atalaya.open', path: '' }, URL, URL), null);
  assert.equal(logic.acceptMessage({ type: 'atalaya.open', path: '/a\0b' }, URL, URL), null);
  assert.equal(logic.acceptMessage(null, URL, URL), null);
});

test('classifyPath: dentro, fuera o inválida', () => {
  assert.equal(logic.classifyPath('c:/ws/a.ts', ['C:\\ws'], true), 'inside');
  assert.equal(logic.classifyPath('C:\\WS\\sub\\b.ts', ['c:\\ws\\'], true), 'inside');
  assert.equal(logic.classifyPath('/ws/a.ts', ['/ws'], false), 'inside');
  assert.equal(logic.classifyPath('/ws/../etc/passwd', ['/ws'], false), 'outside');
  assert.equal(logic.classifyPath('/ws-otro/a', ['/ws'], false), 'outside');
  assert.equal(logic.classifyPath('/WS/a', ['/ws'], false), 'outside');
  assert.equal(logic.classifyPath('src/a.ts', ['/ws'], false), 'invalid');
  assert.equal(logic.classifyPath('', ['/ws'], false), 'invalid');
  assert.equal(logic.classifyPath('/x/a', [], false), 'outside');
});

test('portOf: solo un puerto entero válido; si no, el de siempre', () => {
  assert.equal(logic.portOf(5000), 5000);
  assert.equal(logic.portOf('4798"><script>'), 4798);
  assert.equal(logic.portOf('1; script-src *'), 4798);
  assert.equal(logic.portOf(0), 4798);
  assert.equal(logic.portOf(70000), 4798);
  assert.equal(logic.portOf(80.5), 4798);
});

test('los ajustes que deciden qué se ejecuta no se pueden fijar desde un repositorio', () => {
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'));
  const props = pkg.contributes.configuration.properties;
  for (const k of ['atalaya.nodePath', 'atalaya.serverPath', 'atalaya.port', 'atalaya.demo']) assert.equal(props[k].scope, 'machine', k);
});
