import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInline, parseMarkdown, safeHref } from '../client/src/ui/markdown.ts';

test('inline: negrita, cursiva, código y tachado', () => {
  assert.deepEqual(parseInline('a **b** _c_ `d` ~~e~~'), [
    { t: 'text', v: 'a ' },
    { t: 'strong', c: [{ t: 'text', v: 'b' }] },
    { t: 'text', v: ' ' },
    { t: 'em', c: [{ t: 'text', v: 'c' }] },
    { t: 'text', v: ' ' },
    { t: 'code', v: 'd' },
    { t: 'text', v: ' ' },
    { t: 'del', c: [{ t: 'text', v: 'e' }] },
  ]);
});

test('inline: snake_case y asteriscos sueltos no se convierten en cursiva', () => {
  assert.deepEqual(parseInline('mi_variable_larga y 2 * 3 * 4'), [{ t: 'text', v: 'mi_variable_larga y 2 * 3 * 4' }]);
});

test('inline: el código no interpreta el énfasis de dentro', () => {
  assert.deepEqual(parseInline('`**x**`'), [{ t: 'code', v: '**x**' }]);
});

test('inline: enlaces solo http(s) y mailto; javascript: queda como texto', () => {
  assert.equal(safeHref('javascript:alert(1)'), undefined);
  assert.equal(safeHref('https://example.com'), 'https://example.com');
  const bad = parseInline('[x](javascript:alert(1))');
  assert.ok(bad.every((n) => n.t !== 'link'));
  const ok = parseInline('[doc](https://example.com/a)');
  assert.deepEqual(ok, [{ t: 'link', href: 'https://example.com/a', c: [{ t: 'text', v: 'doc' }] }]);
});

test('inline: una URL suelta se enlaza sin comerse el punto final', () => {
  const r = parseInline('ver https://example.com/a.');
  assert.deepEqual(r[1], { t: 'link', href: 'https://example.com/a', c: [{ t: 'text', v: 'https://example.com/a' }] });
});

test('bloques: títulos, párrafos y regla', () => {
  const b = parseMarkdown('# Hola\n\nUn párrafo\ncon dos líneas\n\n---');
  assert.equal(b[0].t, 'h');
  assert.equal(b[1].t, 'p');
  assert.equal(b[2].t, 'hr');
});

test('bloques: código con valla, y valla sin cerrar llega hasta el final', () => {
  const closed = parseMarkdown('```ts\nconst a = 1;\n```\ntexto');
  assert.deepEqual(closed[0], { t: 'code', lang: 'ts', v: 'const a = 1;' });
  assert.equal(closed[1].t, 'p');
  const open = parseMarkdown('```\nsigue\n# no es título');
  assert.deepEqual(open, [{ t: 'code', lang: '', v: 'sigue\n# no es título' }]);
});

test('bloques: listas anidadas, ordenadas y tareas', () => {
  const [l] = parseMarkdown('- uno\n  - sub\n- dos\n- [x] hecho');
  assert.equal(l.t, 'list');
  if (l.t !== 'list') return;
  assert.equal(l.items.length, 3);
  assert.equal(l.items[0].c[1].t, 'list');
  assert.equal(l.items[2].checked, true);
  const [o] = parseMarkdown('3. a\n4. b');
  assert.ok(o.t === 'list' && o.ordered && o.start === 3 && o.items.length === 2);
});

test('bloques: lista con huecos entre elementos sigue siendo una sola lista', () => {
  const b = parseMarkdown('1. a\n\n2. b\n\n3. c');
  assert.equal(b.length, 1);
  assert.ok(b[0].t === 'list' && b[0].items.length === 3);
});

test('bloques: tablas con alineación y celdas con tubería escapada', () => {
  const [t] = parseMarkdown('| A | B |\n|:--|--:|\n| 1 | a\\|b |\n| 2 |');
  assert.equal(t.t, 'table');
  if (t.t !== 'table') return;
  assert.deepEqual(t.align, ['left', 'right']);
  assert.equal(t.rows.length, 2);
  assert.deepEqual(t.rows[0][1], [{ t: 'text', v: 'a|b' }]);
  assert.deepEqual(t.rows[1][1], []);
});

test('bloques: citas', () => {
  const [q] = parseMarkdown('> uno\n> dos');
  assert.equal(q.t, 'quote');
});

test('un párrafo con "|" pero sin separador de tabla no es tabla', () => {
  const b = parseMarkdown('a | b\nc | d');
  assert.equal(b[0].t, 'p');
});

test('texto vacío y espacios no producen bloques', () => {
  assert.deepEqual(parseMarkdown('  \n\n'), []);
});
