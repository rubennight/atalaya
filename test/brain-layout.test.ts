import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brainShape, insideHemisphere, layoutBrain, wireframe, type LayoutItem } from '../client/src/ui/brain-layout.ts';

/** 60 nodos: 5 grupos por lado, de tamaños distintos. */
function sample(): LayoutItem[] {
  const out: LayoutItem[] = [];
  for (const side of [-1, 1] as const) {
    for (let g = 0; g < 5; g++) for (let i = 0; i < 2 + g * 1; i++) out.push({ id: `${side}-${g}-${i}`, side, group: `g${side}${g}` });
  }
  while (out.length < 60) out.push({ id: `extra-${out.length}`, side: -1, group: 'g-10' });
  return out;
}

test('layoutBrain: mismo resultado con la entrada barajada', () => {
  const items = sample();
  const s = brainShape(items.length);
  const a = layoutBrain(items, s);
  const b = layoutBrain([...items].reverse(), s);
  for (const it of items) assert.deepEqual(a.get(it.id), b.get(it.id));
});

test('layoutBrain: todos dentro de su hemisferio (60 nodos en 5 grupos por lado)', () => {
  const items = sample();
  const s = brainShape(items.length);
  const pos = layoutBrain(items, s);
  for (const it of items) assert.ok(insideHemisphere(s, it.side, pos.get(it.id)!), `${it.id} fuera: ${pos.get(it.id)}`);
});

test('layoutBrain: ninguna pareja a menos de 20 (60 nodos)', () => {
  const items = sample();
  const pos = layoutBrain(items, brainShape(items.length));
  const ps = items.map((i) => pos.get(i.id)!);
  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      const d = Math.hypot(ps[i][0] - ps[j][0], ps[i][1] - ps[j][1], ps[i][2] - ps[j][2]);
      assert.ok(d >= 20, `${items[i].id} y ${items[j].id} a ${d.toFixed(1)}`);
    }
  }
});

test('brainShape crece por escalones: 80 → ×1, 81 → ×1.25, 201 → ×1.5', () => {
  assert.equal(brainShape(80).rx, 150);
  assert.equal(brainShape(81).rx, 187.5);
  assert.equal(brainShape(201).rx, 225);
  assert.equal(brainShape(10).flat, 0.75);
});

test('insideHemisphere: el centro de cada hemisferio sí, el del otro lado no', () => {
  const s = brainShape(10);
  assert.ok(insideHemisphere(s, -1, [-(s.rx + s.sep), 0, 0]));
  assert.ok(!insideHemisphere(s, -1, [s.rx + s.sep, 0, 0]));
  assert.ok(!insideHemisphere(s, 1, [0, 0, 0]), 'la cisura no es de nadie');
});

test('wireframe: 6 paralelos × 64 + 12 meridianos × 24 por hemisferio', () => {
  assert.equal(wireframe(brainShape(10)).length, 2 * (6 * 64 + 12 * 24));
});
