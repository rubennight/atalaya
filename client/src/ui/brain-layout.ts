// Forma del CEREBRO y lugar de cada nodo. Todo es determinista (sin azar): el mismo mapa da siempre las mismas
// posiciones, así la memoria visual no se «baraja» al recargar. Puro, con prueba (test/brain-layout.test.ts).

export type Vec3 = [number, number, number];

/** Medidas de un hemisferio (elipsoide) y la cisura entre los dos. `flat` aplana la cara que mira a la cisura. */
export interface Shape {
  rx: number;
  ry: number;
  rz: number;
  sep: number;
  flat: number;
}

/** Un nodo a colocar: en qué hemisferio (−1 memoria, 1 proyectos) y con qué grupo va junto. */
export interface LayoutItem {
  id: string;
  side: -1 | 1;
  group: string;
}

const BASE: Shape = { rx: 150, ry: 130, rz: 210, sep: 12, flat: 0.75 };
/** Hasta dónde llega el volumen útil (fracción de los radios al cuadrado): deja aire contra la corteza. */
const FILL = 0.85;
/** Distancia mínima buscada entre dos nodos. */
export const MIN_GAP = 22;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** El cerebro crece por escalones (no con cada nota) para que no cambie de tamaño a cada rato. */
export function brainShape(count: number): Shape {
  const k = count <= 80 ? 1 : count <= 200 ? 1.25 : 1.5;
  return { rx: BASE.rx * k, ry: BASE.ry * k, rz: BASE.rz * k, sep: BASE.sep * k, flat: BASE.flat };
}

const center = (s: Shape, side: -1 | 1): Vec3 => [side * (s.rx + s.sep), 0, 0];

/** Cuánto «mide» un punto relativo al centro de su hemisferio: 1 = la superficie, sin pliegues. */
function reach(s: Shape, side: -1 | 1, q: Vec3): number {
  let x = q[0] / s.rx;
  if (x * side < 0) x /= s.flat;
  return Math.sqrt(x * x + (q[1] / s.ry) ** 2 + (q[2] / s.rz) ** 2);
}

export function insideHemisphere(s: Shape, side: -1 | 1, p: Vec3): boolean {
  const c = center(s, side);
  return reach(s, side, [p[0] - c[0], p[1] - c[1], p[2] - c[2]]) <= Math.sqrt(FILL) + 1e-9;
}

/** Dirección `i` de `n` repartidas parejo sobre una esfera (espiral áurea). */
function sphereDir(i: number, n: number): Vec3 {
  const y = n <= 1 ? 0 : 1 - (2 * (i + 0.5)) / n;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  return [Math.cos(i * GOLDEN) * r, y, Math.sin(i * GOLDEN) * r];
}

/** Escala un punto hacia el centro de su hemisferio hasta que quede dentro del volumen útil. */
function clamp(s: Shape, side: -1 | 1, p: Vec3, limit = Math.sqrt(FILL) * 0.97): Vec3 {
  const c = center(s, side);
  const q: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
  const v = reach(s, side, q);
  if (v <= limit) return p;
  const k = limit / v;
  return [c[0] + q[0] * k, c[1] + q[1] * k, c[2] + q[2] * k];
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Coloca cada nodo: los grupos de un lado reparten el hemisferio (espiral áurea a 0.55 de sus radios) y sus miembros
 * rodean el centro de su grupo. Después unas pasadas separan lo que quedó encimado y lo devuelven a su hemisferio.
 */
export function layoutBrain(items: LayoutItem[], s: Shape): Map<string, Vec3> {
  const sorted = [...items].sort(byId);
  const pos = new Map<string, Vec3>();
  for (const side of [-1, 1] as const) {
    const mine = sorted.filter((i) => i.side === side);
    const groups = [...new Set(mine.map((i) => i.group))].sort();
    const c = center(s, side);
    groups.forEach((g, gi) => {
      const d = sphereDir(gi, groups.length);
      const rr = groups.length === 1 ? 0 : 0.55 * Math.cbrt((gi + 0.5) / groups.length + 0.35);
      const gx = d[0] * (d[0] * side < 0 ? s.flat : 1);
      const gc: Vec3 = [c[0] + s.rx * gx * rr, c[1] + s.ry * d[1] * rr, c[2] + s.rz * d[2] * rr];
      const members = mine.filter((i) => i.group === g);
      members.forEach((m, k) => {
        const md = sphereDir(k, members.length);
        const r = members.length === 1 ? 0 : 18 * Math.sqrt(k + 1);
        pos.set(m.id, clamp(s, side, [gc[0] + md[0] * r, gc[1] + md[1] * r, gc[2] + md[2] * r]));
      });
    });
  }
  // Separar lo encimado. Pocas pasadas bastan: los grupos ya parten repartidos.
  const list = sorted.map((i) => ({ item: i, p: pos.get(i.id)! }));
  for (let pass = 0; pass < 24; pass++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.item.side !== b.item.side) continue;
        let dx = b.p[0] - a.p[0], dy = b.p[1] - a.p[1], dz = b.p[2] - a.p[2];
        let d = Math.hypot(dx, dy, dz);
        if (d >= MIN_GAP) continue;
        if (d < 1e-6) {
          // Dos en el mismo punto: se separan en una dirección fija que sale de su orden.
          [dx, dy, dz] = sphereDir(j, list.length);
          d = 1;
        }
        const push = (MIN_GAP - d) / 2 / d;
        a.p = [a.p[0] - dx * push, a.p[1] - dy * push, a.p[2] - dz * push];
        b.p = [b.p[0] + dx * push, b.p[1] + dy * push, b.p[2] + dz * push];
        moved = true;
      }
    }
    for (const e of list) e.p = clamp(s, e.item.side, e.p);
    if (!moved) break;
  }
  return new Map(list.map((e) => [e.item.id, e.p]));
}

/** Un punto de la corteza: elipsoide con la cara de la cisura aplanada y pliegues suaves (las circunvoluciones). */
function cortex(s: Shape, side: -1 | 1, th: number, ph: number): Vec3 {
  const w = 1 + 0.035 * Math.sin(7 * th + 3 * ph) * Math.cos(5 * ph);
  let x = Math.cos(ph) * Math.cos(th);
  if (x * side < 0) x *= s.flat;
  return [side * (s.rx + s.sep) + s.rx * x * w, s.ry * Math.sin(ph) * w, s.rz * Math.cos(ph) * Math.sin(th) * w];
}

/** Las líneas de alambre de los dos hemisferios: 6 paralelos y 12 meridianos cada uno. */
export function wireframe(s: Shape): Array<[Vec3, Vec3]> {
  const segs: Array<[Vec3, Vec3]> = [];
  for (const side of [-1, 1] as const) {
    for (const ph of [-1.05, -0.6, -0.2, 0.2, 0.6, 1.05]) {
      let a = cortex(s, side, 0, ph);
      for (let i = 1; i <= 64; i++) {
        const b = cortex(s, side, (i / 64) * Math.PI * 2, ph);
        segs.push([a, b]);
        a = b;
      }
    }
    for (let m = 0; m < 12; m++) {
      const th = (m / 12) * Math.PI * 2;
      let a = cortex(s, side, th, -Math.PI / 2);
      for (let i = 1; i <= 24; i++) {
        const b = cortex(s, side, th, -Math.PI / 2 + (i / 24) * Math.PI);
        segs.push([a, b]);
        a = b;
      }
    }
  }
  return segs;
}
