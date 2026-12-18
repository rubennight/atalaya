import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const logic = createRequire(import.meta.url)('../vscode/logic.cjs') as {
  isAtalayaHealth(body: unknown): boolean;
  nodeVersionOk(v: string): boolean;
  acceptMessage(data: unknown, origin: string, expected: string): { type: string; path: string; line?: number } | null;
  classifyPath(p: string, folders: string[], win: boolean): 'inside' | 'outside' | 'invalid';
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
