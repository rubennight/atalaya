// La escena del CEREBRO, sin DOM: junta la memoria, las carpetas abiertas, los agentes y sus toques en nodos, líneas y
// toques que pintar. Es pura (recibe `now`) para poder probarla; brain.ts solo la coloca (brain-layout.ts) y la dibuja.
import type { AgentInfo, BrainMemory, BrainNote, Snapshot, Touch } from '../../../shared/types.ts';
import { baseName } from '../../../shared/names.ts';
import { hanzi } from '../../../shared/hanzi.ts';
import type { DrawEdge, DrawNode, DrawTouch } from './brain3d.ts';

/** Lo que dura encendido un toque. */
export const LIVE_MS = 600_000;
/** Lo que un archivo que no es memoria se queda junto al agente que lo tocó. */
export const FILE_MS = 120_000;

export type SceneNode = Omit<DrawNode, 'pos'> & { side: -1 | 1 };

export interface Scene {
  nodes: SceneNode[];
  edges: DrawEdge[];
  touches: DrawTouch[];
  /** Nombre visible de cada grupo (memoria o carpeta). */
  labels: Map<string, string>;
  /** Agente de cada nodo `a|…`. */
  agents: Map<string, AgentInfo>;
}

/** Rutas comparables: en Windows no distinguen mayúsculas ni el tipo de barra. */
export const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export function buildScene(mem: BrainMemory | null, snap: Snapshot | null, allTouches: Touch[], now: number): Scene {
  const notes = mem?.notes ?? [];
  const groups = mem?.groups ?? [];
  const labels = new Map<string, string>(groups.map((g) => [g.id, g.label]));
  // Cada carpeta abierta va con el grupo de memoria de su mismo cwd; si no tiene memoria, con uno propio.
  const groupOfCwd = new Map<string, string>();
  for (const g of groups) if (g.cwd) groupOfCwd.set(norm(g.cwd), g.id);
  for (const l of snap?.locations ?? []) {
    const k = norm(l.cwd);
    if (!groupOfCwd.has(k)) {
      groupOfCwd.set(k, `loc:${l.id}`);
      labels.set(`loc:${l.id}`, l.name.toUpperCase());
    }
  }
  const notePath = new Map<string, BrainNote>(notes.map((n) => [norm(n.path), n]));
  const recent = allTouches.filter((t) => now - t.at <= LIVE_MS);
  const touched = new Set(recent.map((t) => norm(t.path)));

  const nodes: SceneNode[] = [];
  for (const n of notes) {
    const label = n.type === 'index' ? 'MEMORY.md' : n.type === 'instructions' ? 'CLAUDE.md' : n.name;
    nodes.push({ id: n.id, kind: n.type, group: n.group, label, live: touched.has(norm(n.path)), side: -1 });
  }
  const agentsIn = new Map<string, AgentInfo[]>();
  for (const a of snap?.agents ?? []) {
    const g = groupOfCwd.get(norm(a.cwd)) ?? `loc:${a.location}`;
    if (!labels.has(g)) labels.set(g, baseName(a.cwd).toUpperCase());
    agentsIn.set(g, [...(agentsIn.get(g) ?? []), a]);
  }
  const agentLive = (a: AgentInfo) => a.status === 'working' || recent.some((t) => t.agentId === a.id);
  const folders = new Set<string>([...groups.filter((g) => g.cwd).map((g) => g.id), ...[...groupOfCwd.values()].filter((g) => g.startsWith('loc:')), ...agentsIn.keys()]);
  for (const g of folders) {
    const mine = agentsIn.get(g) ?? [];
    // La carpeta está viva si lo está alguno de sus agentes: así «Solo lo vivo» nunca deja a un agente sin su proyecto.
    nodes.push({ id: `f|${g}`, kind: 'folder', group: g, label: labels.get(g) ?? g, live: mine.some(agentLive), idle: !mine.length, side: 1 });
  }
  const edges: DrawEdge[] = [];
  const draws: DrawTouch[] = [];
  const agents = new Map<string, AgentInfo>();
  for (const [g, list] of agentsIn) {
    for (const a of list) {
      const id = `a|${a.id}`;
      agents.set(id, a);
      const mine = recent.filter((t) => t.agentId === a.id);
      nodes.push({ id, kind: 'agent', group: g, label: hanzi(a.name).text, live: agentLive(a), idle: a.status !== 'working', side: 1 });
      edges.push({ a: `f|${g}`, b: id, style: 'agent' });
      // Los últimos archivos que no son memoria aparecen un rato junto al agente.
      const files = [...new Map(mine.filter((t) => now - t.at <= FILE_MS && !notePath.has(norm(t.path))).map((t) => [norm(t.path), t])).values()].slice(-3);
      const shown = new Set<string>();
      for (const t of files) {
        const fid = `file|${a.id}|${norm(t.path)}`;
        shown.add(fid);
        nodes.push({ id: fid, kind: 'file', group: g, label: baseName(t.path), live: true, side: 1 });
        edges.push({ a: id, b: fid, style: 'agent' });
      }
      for (const t of mine) {
        const n = notePath.get(norm(t.path));
        const to = n ? n.id : `file|${a.id}|${norm(t.path)}`;
        if (n || shown.has(to)) draws.push({ from: id, to, action: t.action, at: t.at });
      }
    }
  }
  for (const n of notes) for (const l of n.links) edges.push({ a: n.id, b: l, style: n.type === 'index' ? 'index' : 'link' });
  for (const g of groups) {
    if (!folders.has(g.id)) continue;
    const mine = notes.filter((n) => n.group === g.id);
    const anchor = mine.find((n) => n.type === 'index') ?? mine[0];
    if (anchor) edges.push({ a: anchor.id, b: `f|${g.id}`, style: 'cross' });
  }
  return { nodes, edges, touches: draws, labels, agents };
}

/**
 * Lo que decide dónde va cada nodo. Si no cambia, las posiciones se reutilizan: un toque o un cambio de estado no
 * recoloca el cerebro. Los archivos sueltos no cuentan (se cuelgan de su agente), para que no empujen a los vecinos.
 */
export function layoutKey(nodes: SceneNode[]): string {
  return nodes.filter((n) => n.kind !== 'file').map((n) => `${n.side}|${n.group}|${n.id}`).join('\n');
}
