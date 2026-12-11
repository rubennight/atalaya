// Qué se ve en el CEREBRO con los filtros puestos: qué nodos se ocultan, cuáles quedan tenues (búsqueda) y qué notas
// se pliegan en un racimo para que no se amontonen. Puro, con prueba (test/brain-view.test.ts).
import type { NoteType } from '../../../shared/types.ts';

export type NodeKind = NoteType | 'folder' | 'agent' | 'file';
export type FilterKind = 'feedback' | 'project' | 'user' | 'reference' | 'instructions' | 'agent';
export type GroupBy = 'none' | 'group' | 'kind';

export interface ViewNode {
  id: string;
  kind: NodeKind;
  /** id del grupo (proyecto) al que pertenece. */
  group: string;
  label: string;
  /** Un agente lo tocó en los últimos 10 minutos (o, si es agente o carpeta, está trabajando). */
  live: boolean;
}

export interface Filters {
  /** id de grupo, o 'todos'. */
  group: string;
  kinds: Record<FilterKind, boolean>;
  groupBy: GroupBy;
  /** Clave del racimo desplegado (`g:<grupo>` o `k:<tipo>`). */
  open: string | null;
  onlyLive: boolean;
  query: string;
}

export interface Cluster {
  /** `c|` + clave. */
  id: string;
  key: string;
  label: string;
  kind?: NoteType;
  members: string[];
  live: boolean;
}

export interface View {
  /** A quién se dibuja cada nodo: a sí mismo, a su racimo, o null si está oculto. */
  rep: Map<string, string | null>;
  ghost: Set<string>;
  clusters: Map<string, Cluster>;
  visible: number;
  total: number;
}

export const FILTER_KINDS: FilterKind[] = ['feedback', 'project', 'user', 'reference', 'instructions', 'agent'];
const NOTE_TYPES: NoteType[] = ['user', 'feedback', 'project', 'reference', 'instructions', 'index', 'unknown'];

export const DEFAULT_FILTERS: Filters = {
  group: 'todos',
  kinds: { feedback: true, project: true, user: true, reference: true, instructions: true, agent: true },
  groupBy: 'group',
  open: null,
  onlyLive: false,
  query: '',
};

/** Nombre de los racimos por tipo. */
export const KIND_LABEL: Record<NoteType, string> = {
  feedback: 'REGLAS', project: 'PROYECTO', user: 'USUARIO', reference: 'REFERENCIAS', instructions: 'INSTRUCCIONES', index: 'ÍNDICES', unknown: 'SIN TIPO',
};

const isNote = (k: NodeKind): k is NoteType => (NOTE_TYPES as string[]).includes(k);

/** Con qué chip de TIPO se enciende o apaga cada clase de nodo. Las carpetas de proyecto no se filtran por tipo. */
export function filterKindOf(k: NodeKind): FilterKind | null {
  if (k === 'folder') return null;
  if (k === 'index') return 'instructions';
  if (k === 'unknown') return 'user';
  if (k === 'file') return 'agent';
  return k;
}

export function computeView(nodes: ViewNode[], f: Filters, groupLabel: (group: string) => string = (g) => g): View {
  const q = f.query.trim().toLowerCase();
  const rep = new Map<string, string | null>();
  const ghost = new Set<string>();
  const clusters = new Map<string, Cluster>();
  for (const n of nodes) {
    const fk = filterKindOf(n.kind);
    const shown = (!fk || f.kinds[fk]) && (f.group === 'todos' || n.group === f.group) && (!f.onlyLive || n.live);
    if (!shown) {
      rep.set(n.id, null);
      continue;
    }
    const match = !!q && n.label.toLowerCase().includes(q);
    if (q && !match) ghost.add(n.id);
    const key = f.groupBy !== 'none' && isNote(n.kind) ? (f.groupBy === 'group' ? `g:${n.group}` : `k:${n.kind}`) : null;
    // Lo que coincide con la búsqueda sale de su racimo, igual que lo del racimo abierto.
    if (!key || key === f.open || match) {
      rep.set(n.id, n.id);
      continue;
    }
    const id = `c|${key}`;
    let c = clusters.get(id);
    if (!c) {
      c = { id, key, label: f.groupBy === 'group' ? groupLabel(n.group) : KIND_LABEL[n.kind as NoteType], kind: f.groupBy === 'kind' ? (n.kind as NoteType) : undefined, members: [], live: false };
      clusters.set(id, c);
    }
    c.members.push(n.id);
    c.live ||= n.live;
    rep.set(n.id, id);
  }
  // Un racimo de una sola nota no ahorra nada: se deshace.
  for (const [id, c] of clusters) {
    if (c.members.length > 1) continue;
    rep.set(c.members[0], c.members[0]);
    clusters.delete(id);
  }
  let visible = 0;
  for (const v of rep.values()) if (v) visible++;
  return { rep, ghost, clusters, visible, total: nodes.length };
}

/** Filtros guardados en `localStorage` (`atalaya.brain`). Cada campo que no tenga la forma esperada vuelve a su valor por defecto. */
export function parseFilters(raw: string | null): Filters {
  const d = DEFAULT_FILTERS;
  let o: Record<string, unknown>;
  try {
    o = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (!o || typeof o !== 'object') o = {};
  } catch {
    o = {};
  }
  const k = (o.kinds && typeof o.kinds === 'object' ? o.kinds : {}) as Record<string, unknown>;
  const kinds = Object.fromEntries(FILTER_KINDS.map((x) => [x, typeof k[x] === 'boolean' ? k[x] : d.kinds[x]])) as Record<FilterKind, boolean>;
  return {
    group: typeof o.group === 'string' && o.group ? o.group : d.group,
    kinds,
    groupBy: o.groupBy === 'none' || o.groupBy === 'group' || o.groupBy === 'kind' ? o.groupBy : d.groupBy,
    open: typeof o.open === 'string' ? o.open : d.open,
    onlyLive: typeof o.onlyLive === 'boolean' ? o.onlyLive : d.onlyLive,
    query: typeof o.query === 'string' ? o.query : d.query,
  };
}
