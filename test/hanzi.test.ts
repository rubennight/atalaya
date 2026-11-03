import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hanzi } from '../shared/hanzi.ts';
import { CALLSIGNS } from '../shared/names.ts';

test('los alias del juego tienen traducción fija y exacta', () => {
  assert.deepEqual(hanzi('NOVA'), { text: '新星', exact: true });
  for (const c of CALLSIGNS) {
    const h = hanzi(c);
    assert.equal(h.exact, true, `${c} debería estar en el diccionario de alias`);
    assert.match(h.text, /^\p{Script=Han}{1,4}$/u, c);
  }
});

test('los alias numerados añaden el número en hanzi', () => {
  assert.equal(hanzi('NOVA-2').text, '新星二');
});

test('palabras de oficio en español e inglés, con tildes y camelCase', () => {
  assert.equal(hanzi('revisor-código').text, '审查代码');
  assert.equal(hanzi('code-reviewer').text, '代码审查');
  assert.equal(hanzi('SecurityAuditor').text, '安全审计');
  assert.equal(hanzi('tests').text, '测试');
  assert.equal(hanzi('frontend-specialist').text, '前端专家');
});

test('un nombre desconocido recibe un respaldo determinista y marcado como no exacto', () => {
  const a = hanzi('zxqv');
  assert.equal(a.exact, false);
  assert.equal(Array.from(a.text).length, 2);
  assert.deepEqual(hanzi('zxqv'), a);
});

test('nunca pasa de cuatro caracteres', () => {
  const h = hanzi('revisor-codigo-seguridad-datos-servidor');
  assert.ok(Array.from(h.text).length <= 4, h.text);
  assert.equal(h.text, '审查代码');
});

test('un nombre sin letras no rompe nada', () => {
  assert.equal(hanzi('---').text, '无');
  assert.equal(hanzi('').text, '无');
});
