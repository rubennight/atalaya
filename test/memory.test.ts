import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexEntries, parseNote, wikiLinks } from '../server/claude/memory.ts';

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
