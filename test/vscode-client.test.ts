import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridgeMessage, isEmbedded } from '../client/src/ui/vscode.ts';

test('isEmbedded: solo dentro de un marco y con ?embed=vscode', () => {
  assert.equal(isEmbedded('?embed=vscode', true), true);
  assert.equal(isEmbedded('?embed=vscode', false), false);
  assert.equal(isEmbedded('', true), false);
  assert.equal(isEmbedded('?embed=otro', true), false);
});

test('bridgeMessage arma el mensaje para la extensión', () => {
  assert.deepEqual(bridgeMessage('atalaya.open', '/a', 3), { type: 'atalaya.open', path: '/a', line: 3 });
  assert.deepEqual(bridgeMessage('atalaya.diff', '/a'), { type: 'atalaya.diff', path: '/a' });
  assert.ok(!('line' in bridgeMessage('atalaya.diff', '/a')));
});
