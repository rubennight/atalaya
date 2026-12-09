import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeView, DEFAULT_FILTERS, filterKindOf, parseFilters, type Filters, type ViewNode } from '../client/src/ui/brain-view.ts';

const N = (id: string, kind: ViewNode['kind'], group: string, live = false): ViewNode => ({ id, kind, group, label: id, live });

/** Grupo A: 3 notas (una viva), grupo B: 2, grupo C: 1; carpetas A y B; un agente vivo en A. */
const NODES: ViewNode[] = [
  N('a1', 'feedback', 'A', true), N('a2', 'project', 'A'), N('a3', 'user', 'A'),
  N('b1', 'feedback', 'B'), N('b2', 'reference', 'B'),
  N('c1', 'instructions', 'C'),
  N('fA', 'folder', 'A', true), N('fB', 'folder', 'B'),
  N('ag', 'agent', 'A', true),
];
const f = (o: Partial<Filters>): Filters => ({ ...DEFAULT_FILTERS, kinds: { ...DEFAULT_FILTERS.kinds }, ...o });

test('por defecto agrupa por proyecto y deshace racimos de 1', () => {
  const v = computeView(NODES, DEFAULT_FILTERS);
  assert.equal(DEFAULT_FILTERS.groupBy, 'group');
  assert.equal(v.rep.get('a1'), 'c|g:A');
  assert.equal(v.rep.get('b2'), 'c|g:B');
  assert.equal(v.rep.get('c1'), 'c1', 'un racimo de una sola nota se deshace');
  assert.equal(v.rep.get('fA'), 'fA');
  assert.equal(v.rep.get('ag'), 'ag');
  assert.deepEqual([...v.clusters.keys()].sort(), ['c|g:A', 'c|g:B']);
  const a = v.clusters.get('c|g:A')!;
  assert.deepEqual(a.members, ['a1', 'a2', 'a3']);
  assert.equal(a.live, true);
  assert.equal(v.clusters.get('c|g:B')!.live, false);
  assert.equal(v.visible, NODES.length);
  assert.equal(v.total, NODES.length);
});

test('agrupar por tipo junta por NoteType y lleva el tipo', () => {
  const v = computeView(NODES, f({ groupBy: 'kind' }));
  assert.equal(v.rep.get('a1'), 'c|k:feedback');
  assert.equal(v.rep.get('b1'), 'c|k:feedback');
  assert.equal(v.clusters.get('c|k:feedback')!.kind, 'feedback');
  assert.equal(v.rep.get('a2'), 'a2', 'proyecto solo tiene una');
});

test('el grupo abierto queda suelto', () => {
  const v = computeView(NODES, f({ open: 'g:A' }));
  assert.equal(v.rep.get('a1'), 'a1');
  assert.ok(!v.clusters.has('c|g:A'));
  assert.equal(v.rep.get('b1'), 'c|g:B');
});

test('sin agrupar no hay racimos', () => {
  const v = computeView(NODES, f({ groupBy: 'none' }));
  assert.equal(v.clusters.size, 0);
  assert.ok(NODES.every((n) => v.rep.get(n.id) === n.id));
});

test('filtrar por tipo oculta y no agrupa lo oculto', () => {
  const v = computeView(NODES, f({ kinds: { ...DEFAULT_FILTERS.kinds, feedback: false, agent: false } }));
  assert.equal(v.rep.get('a1'), null);
  assert.equal(v.rep.get('b1'), null);
  assert.equal(v.rep.get('ag'), null);
  assert.equal(v.rep.get('b2'), 'b2', 'en B solo queda una: el racimo se deshace');
  assert.deepEqual(v.clusters.get('c|g:A')!.members, ['a2', 'a3']);
  assert.equal(v.rep.get('fA'), 'fA', 'las carpetas no se filtran por tipo');
  assert.equal(v.visible, NODES.length - 3);
});

test('filtrar por grupo deja solo lo de ese grupo', () => {
  const v = computeView(NODES, f({ group: 'B', groupBy: 'none' }));
  assert.deepEqual(NODES.filter((n) => v.rep.get(n.id)).map((n) => n.id), ['b1', 'b2', 'fB']);
});

test('la búsqueda saca del racimo lo que coincide y atenúa el resto', () => {
  const v = computeView(NODES, f({ query: '  A2 ' }));
  assert.equal(v.rep.get('a2'), 'a2');
  assert.deepEqual(v.clusters.get('c|g:A')!.members, ['a1', 'a3']);
  assert.ok(!v.ghost.has('a2'));
  assert.ok(v.ghost.has('a1') && v.ghost.has('fA') && v.ghost.has('ag'));
});

test('solo lo vivo deja lo vivo', () => {
  const v = computeView(NODES, f({ onlyLive: true, groupBy: 'none' }));
  assert.deepEqual(NODES.filter((n) => v.rep.get(n.id)).map((n) => n.id), ['a1', 'fA', 'ag']);
  assert.equal(v.visible, 3);
});

test('filterKindOf: índice va con instrucciones, unknown con usuario, archivo con agentes, carpeta sin filtro', () => {
  assert.equal(filterKindOf('index'), 'instructions');
  assert.equal(filterKindOf('unknown'), 'user');
  assert.equal(filterKindOf('file'), 'agent');
  assert.equal(filterKindOf('folder'), null);
});

test('parseFilters con basura da los valores por defecto', () => {
  assert.deepEqual(parseFilters(null), DEFAULT_FILTERS);
  assert.deepEqual(parseFilters('{no es json'), DEFAULT_FILTERS);
  assert.deepEqual(parseFilters('{"groupBy":"raro","kinds":{"feedback":"sí"},"query":5}'), DEFAULT_FILTERS);
  const ok = parseFilters(JSON.stringify({ ...DEFAULT_FILTERS, groupBy: 'kind', kinds: { ...DEFAULT_FILTERS.kinds, user: false } }));
  assert.equal(ok.groupBy, 'kind');
  assert.equal(ok.kinds.user, false);
  assert.equal(ok.kinds.feedback, true);
});
