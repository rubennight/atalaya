// Utilidades deterministas compartidas: hash, generador pseudoaleatorio y alias de los agentes.

/** Hash FNV-1a de 32 bits. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Generador pseudoaleatorio mulberry32: misma semilla, misma secuencia. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const CALLSIGNS = [
  'ARISA', 'KAI', 'MIRAI', 'RYO', 'NOVA', 'ZERO', 'SORA', 'LUNA', 'HIRO', 'YUKI',
  'AKIRA', 'KIRA', 'MAYA', 'JIN', 'REI', 'SAKI', 'DAIKI', 'NEO', 'ECHO', 'VEGA',
  'ORION', 'LYRA', 'MIKA', 'RUNE', 'SHADE', 'CIPHER', 'GLITCH', 'PIXEL', 'VOLT', 'ONYX',
  'NYX', 'KIRIN', 'HANA', 'TOMO', 'ASUKA', 'JUNO', 'CODA', 'MIKO', 'TAKA', 'IRIS',
];

/** Elige un alias a partir de una semilla, saltando los que ya están en uso. */
export function pickCallsign(seed: number, taken: ReadonlySet<string> = new Set()): string {
  const n = CALLSIGNS.length;
  for (let i = 0; i < n; i++) {
    const name = CALLSIGNS[(seed + i) % n];
    if (!taken.has(name)) return name;
  }
  // Más agentes que alias: se numera.
  let k = 2;
  const base = CALLSIGNS[seed % n];
  while (taken.has(`${base}-${k}`)) k++;
  return `${base}-${k}`;
}

/** Último componente de una ruta, sea de Windows o de POSIX. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}
