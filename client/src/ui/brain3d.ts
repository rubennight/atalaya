// El lienzo 3D del CEREBRO: un canvas 2D propio (sin WebGL ni librerías) que proyecta el alambre del cerebro y los
// nodos con perspectiva. Estilo de ATALAYA: tinta, rojo y azul planos, sin degradados ni brillos; la profundidad solo
// baja la opacidad. Los colores salen de las variables de style.css y se releen al cambiar el tema.
import type { TouchAction } from '../../../shared/types.ts';
import { wireframe, type Shape, type Vec3 } from './brain-layout.ts';
import type { View, ViewNode } from './brain-view.ts';
import { reducedMotion } from './motion.ts';
import { onThemeChange } from './themes.ts';

export interface DrawNode extends ViewNode {
  pos: Vec3;
  /** Agente en espera o carpeta sin agentes: se pinta en gris. */
  idle?: boolean;
}

export interface DrawEdge {
  a: string;
  b: string;
  style: 'link' | 'index' | 'cross' | 'agent';
}

export interface DrawTouch {
  from: string;
  to: string;
  action: TouchAction;
  at: number;
}

interface Palette {
  fg: string;
  bg: string;
  red: string;
  blue: string;
  muted: string;
  warn: string;
  ok: string;
}

/** Lo que dura encendido un toque. */
const LIVE_MS = 600_000;
const YAW0 = 0.5;
const PITCH0 = 0.32;
const MONO = "'IBM Plex Mono', monospace";
const COND = "'IBM Plex Sans Condensed', sans-serif";
const HANZI = "'Noto Serif SC', serif";

function readPalette(): Palette {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string) => s.getPropertyValue(n).trim();
  return { fg: v('--fg'), bg: v('--bg'), red: v('--red'), blue: v('--blue'), muted: v('--muted'), warn: v('--warn'), ok: v('--ok') };
}

export class BrainCanvas {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly onSelect: (id: string) => void;
  private nodes: DrawNode[] = [];
  private byId = new Map<string, DrawNode>();
  private edges: DrawEdge[] = [];
  private shape: Shape | undefined;
  private wire: Array<[Vec3, Vec3]> = [];
  private view: View | undefined;
  private touches: DrawTouch[] = [];
  private selected: string | null = null;
  private openKey: string | null = null;
  private spin = true;
  private yaw = YAW0;
  private pitch = PITCH0;
  private readonly cur = new Map<string, Vec3>();
  private readonly op = new Map<string, number>();
  private hits: Array<{ id: string; x: number; y: number; r: number }> = [];
  private drag: { x: number; y: number; moved: boolean; id: number } | undefined;
  private palette: Palette;
  private raf = 0;
  private last = 0;
  private readonly t0 = performance.now();
  private readonly cleanups: Array<() => void> = [];

  constructor(canvas: HTMLCanvasElement, opts: { onSelect(id: string): void }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.onSelect = opts.onSelect;
    this.palette = readPalette();
    this.cleanups.push(onThemeChange(() => {
      // El tema cambia las variables de :root en el mismo ciclo; se leen en el cuadro siguiente.
      requestAnimationFrame(() => (this.palette = readPalette()));
    }));
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      canvas.addEventListener(type, fn as EventListener);
      this.cleanups.push(() => canvas.removeEventListener(type, fn as EventListener));
    };
    on('pointerdown', (e) => {
      this.drag = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
      canvas.setPointerCapture?.(e.pointerId);
    });
    on('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      this.yaw += dx * 0.008;
      this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + dy * 0.008));
      d.x = e.clientX;
      d.y = e.clientY;
    });
    const up = (e: PointerEvent) => {
      const d = this.drag;
      this.drag = undefined;
      if (!d || d.moved || e.type !== 'pointerup') return;
      // El rectángulo en pantalla incluye la escala de la animación de entrada; se pasa a las medidas del lienzo.
      const r = canvas.getBoundingClientRect();
      const px = ((e.clientX - r.left) * canvas.clientWidth) / (r.width || 1), py = ((e.clientY - r.top) * canvas.clientHeight) / (r.height || 1);
      let best: string | undefined, bd = Infinity;
      for (const h of this.hits) {
        const dist = Math.hypot(h.x - px, h.y - py);
        if (dist < h.r + 6 && dist < bd) {
          bd = dist;
          best = h.id;
        }
      }
      if (best) this.onSelect(best);
    };
    on('pointerup', up);
    on('pointercancel', up);
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this.cleanups.push(() => ro.disconnect());
    const vis = () => {
      if (document.visibilityState === 'visible') this.loop();
    };
    document.addEventListener('visibilitychange', vis);
    this.cleanups.push(() => document.removeEventListener('visibilitychange', vis));
    this.resize();
    this.loop();
  }

  setScene(nodes: DrawNode[], edges: DrawEdge[], shape: Shape): void {
    this.nodes = nodes;
    this.byId = new Map(nodes.map((n) => [n.id, n]));
    this.edges = edges;
    if (!this.shape || this.shape.rx !== shape.rx) this.wire = wireframe(shape);
    this.shape = shape;
  }

  setView(v: View): void {
    this.view = v;
  }

  setTouches(t: DrawTouch[]): void {
    this.touches = t;
  }

  setSelected(id: string | null): void {
    this.selected = id;
  }

  setOpenGroup(key: string | null): void {
    this.openKey = key;
  }

  setSpin(on: boolean): void {
    this.spin = on;
  }

  /** Vuelve al encuadre de partida. */
  frame(): void {
    this.yaw = YAW0;
    this.pitch = PITCH0;
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const c of this.cleanups) c();
  }

  private resize(): void {
    // clientWidth/Height y no getBoundingClientRect: este último incluye la escala de la animación de la ventana, y
    // ResizeObserver no avisa cuando esa escala termina, así que el lienzo quedaría medido pequeño.
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr)), h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private loop(): void {
    if (this.raf) return;
    this.last = performance.now();
    const tick = (now: number) => {
      this.raf = 0;
      // Fuera de la página o con la pestaña oculta no se pinta: el bucle se retoma al volver.
      if (!this.canvas.isConnected || document.visibilityState !== 'visible') return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (this.spin && !this.drag && !reducedMotion()) this.yaw += dt * 0.22;
      this.draw(now, dt);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private draw(now: number, dt: number): void {
    const { ctx: g, canvas, palette: P } = this;
    const rect = { width: canvas.clientWidth, height: canvas.clientHeight };
    const dpr = window.devicePixelRatio || 1;
    // Si cambió la densidad de píxeles (la ventana pasó a otro monitor), se ajusta el lienzo.
    if (canvas.width !== Math.max(1, Math.round(rect.width * dpr))) this.resize();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, rect.width, rect.height);
    const view = this.view;
    if (!this.shape || !view) return;
    const cx = rect.width / 2, cy = rect.height / 2 + 10, esc = Math.min(rect.width / 820, rect.height / 560) / (this.shape.rx / 150);
    const ca = Math.cos(this.yaw), sa = Math.sin(this.yaw), cb = Math.cos(this.pitch), sb = Math.sin(this.pitch);
    const pr = (p: Vec3): [number, number, number, number] => {
      const x1 = p[0] * ca + p[2] * sa, z1 = -p[0] * sa + p[2] * ca;
      const y2 = p[1] * cb - z1 * sb, z2 = p[1] * sb + z1 * cb;
      const k = (900 / (900 + z2)) * esc;
      return [cx + x1 * k, cy - y2 * k, z2, k];
    };
    const depth = (z: number) => Math.max(0.08, Math.min(0.85, 0.5 - z / 650));

    g.lineWidth = 1;
    g.strokeStyle = P.fg;
    for (const [a, b] of this.wire) {
      const A = pr(a), B = pr(b);
      g.globalAlpha = depth((A[2] + B[2]) / 2) * 0.4;
      g.beginPath();
      g.moveTo(A[0], A[1]);
      g.lineTo(B[0], B[1]);
      g.stroke();
    }

    // Cada nodo vuela hacia su sitio (o al centro de su racimo) y se funde al ocultarse.
    const k = reducedMotion() ? 1 : 1 - Math.exp(-7 * dt);
    const centroid = new Map<string, Vec3>();
    for (const c of view.clusters.values()) {
      const s: Vec3 = [0, 0, 0];
      for (const m of c.members) {
        const p = this.byId.get(m)?.pos;
        if (p) for (let i = 0; i < 3; i++) s[i] += p[i] / c.members.length;
      }
      centroid.set(c.id, s);
    }
    const move = (id: string, dest: Vec3, o: number) => {
      let c = this.cur.get(id);
      if (!c) this.cur.set(id, (c = [...dest] as Vec3));
      for (let i = 0; i < 3; i++) c[i] += (dest[i] - c[i]) * k;
      const prev = this.op.get(id) ?? 0;
      this.op.set(id, prev + (o - prev) * k);
    };
    for (const n of this.nodes) {
      const r = view.rep.get(n.id);
      const dest = r && r !== n.id ? centroid.get(r) ?? n.pos : n.pos;
      move(n.id, dest, r === n.id ? (view.ghost.has(n.id) ? 0.15 : 1) : 0);
    }
    for (const [id, c] of centroid) move(id, c, 1);
    for (const id of this.op.keys()) if (id.startsWith('c|') && !centroid.has(id)) this.op.set(id, (this.op.get(id) ?? 0) * (1 - k));

    const proj = new Map<string, [number, number, number, number]>();
    for (const [id, p] of this.cur) proj.set(id, pr(p));
    const repOf = (id: string) => view.rep.get(id) ?? null;
    const done = new Set<string>();
    const line = (a: string, b: string, color: string, width: number, dash: number[] = [], offset = 0, alpha = 1) => {
      const A0 = repOf(a), B0 = repOf(b);
      if (!A0 || !B0 || A0 === B0) return;
      const key = `${A0}|${B0}|${color}|${width}`;
      if (done.has(key)) return;
      done.add(key);
      const A = proj.get(A0), B = proj.get(B0);
      const o = Math.min(this.op.get(A0) ?? 0, this.op.get(B0) ?? 0) * alpha;
      if (!A || !B || o < 0.03) return;
      g.globalAlpha = (depth((A[2] + B[2]) / 2) + 0.1) * o;
      g.strokeStyle = color;
      g.lineWidth = width;
      g.setLineDash(dash);
      g.lineDashOffset = offset;
      g.beginPath();
      g.moveTo(A[0], A[1]);
      g.lineTo(B[0], B[1]);
      g.stroke();
      g.setLineDash([]);
    };
    for (const e of this.edges) {
      if (e.style === 'link') line(e.a, e.b, P.fg, 2);
      else if (e.style === 'index') line(e.a, e.b, P.fg, 1, [], 0, 0.45);
      else if (e.style === 'cross') line(e.a, e.b, P.muted, 1.5, [3, 5]);
      else line(e.a, e.b, P.fg, 2);
    }
    const fase = (now - this.t0) / 1000;
    const still = reducedMotion();
    const wall = Date.now();
    const actColor = (a: TouchAction) => (a === 'read' ? P.blue : a === 'edit' ? P.warn : P.ok);
    const liveBy = new Map<string, TouchAction>();
    for (const t of this.touches) {
      const age = wall - t.at;
      if (age > LIVE_MS || age < -60_000) continue;
      liveBy.set(t.to, t.action);
      line(t.from, t.to, actColor(t.action), 2.5, [8, 4], still ? 0 : -fase * 22, Math.max(0.35, 1 - age / LIVE_MS));
    }

    // El racimo abierto lleva un aro punteado alrededor, para que se lea como «desplegado».
    if (this.openKey) {
      const keyOf = (n: DrawNode) => (this.openKey!.startsWith('g:') ? `g:${n.group}` : `k:${n.kind}`);
      const members = this.nodes.filter((n) => repOf(n.id) === n.id && keyOf(n) === this.openKey && !['folder', 'agent', 'file'].includes(n.kind));
      if (members.length > 1) {
        const c: Vec3 = [0, 0, 0];
        for (const m of members) for (let i = 0; i < 3; i++) c[i] += m.pos[i] / members.length;
        const C = pr(c);
        let rad = 0;
        for (const m of members) {
          const Q = proj.get(m.id);
          if (Q) rad = Math.max(rad, Math.hypot(Q[0] - C[0], Q[1] - C[1]));
        }
        g.globalAlpha = 0.6;
        g.strokeStyle = P.blue;
        g.lineWidth = 2;
        g.setLineDash([6, 5]);
        g.beginPath();
        g.arc(C[0], C[1], rad + 26, 0, Math.PI * 2);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 0.9;
        g.fillStyle = P.blue;
        g.font = `700 12px ${COND}`;
        g.textAlign = 'center';
        g.textBaseline = 'bottom';
        const label = this.openLabel(members[0]);
        g.fillText(`${label} · ABIERTO`, C[0], C[1] - rad - 30);
      }
    }

    const ids = [...proj.keys()].filter((id) => (this.op.get(id) ?? 0) > 0.02).sort((a, b) => proj.get(b)![2] - proj.get(a)![2]);
    const searching = view.ghost.size > 0;
    const pulse = (x: number, y: number, r: number, color: string, o: number) => {
      const u = still ? 0.35 : (fase % 1.8) / 1.8;
      g.globalAlpha = (1 - u) * o;
      g.strokeStyle = color;
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(x, y, r * (1.2 + u * 1.6), 0, Math.PI * 2);
      g.stroke();
    };
    this.hits = [];
    for (const id of ids) {
      const [x, y, z, kk] = proj.get(id)!;
      const o = this.op.get(id) ?? 0;
      const sel = this.selected === id;
      const base = Math.min(1, depth(z) + 0.35) * o;
      g.globalAlpha = base;
      const cluster = view.clusters.get(id);
      if (id.startsWith('c|')) {
        if (!cluster) continue;
        const rad = (14 + cluster.members.length * 2.2) * kk;
        const col = cluster.kind === 'feedback' ? P.red : cluster.kind === 'project' ? P.blue : P.fg;
        g.fillStyle = sel ? P.blue : P.bg;
        g.strokeStyle = sel ? P.blue : col;
        g.lineWidth = 3;
        g.beginPath();
        g.arc(x, y, rad, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.fillStyle = sel ? P.bg : col;
        g.font = `700 ${Math.round(15 * kk)}px ${COND}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(cluster.members.length), x, y + 1);
        g.fillStyle = sel ? P.blue : P.fg;
        g.font = `700 12px ${COND}`;
        g.textAlign = 'left';
        g.fillText(cluster.label.toUpperCase(), x + rad + 6, y);
        if (cluster.members.some((m) => liveBy.has(m))) pulse(x, y, rad * 0.75, P.blue, o);
        if (o > 0.5) this.hits.push({ id, x, y, r: rad });
        continue;
      }
      const n = this.byId.get(id);
      if (!n) continue;
      const s = 10 * kk;
      const fill = sel ? P.blue : undefined;
      g.lineWidth = 2.5;
      if (n.kind === 'folder') {
        g.font = `700 ${Math.round(14 * kk)}px ${COND}`;
        const w = g.measureText(n.label).width + 24 * kk, h = 32 * kk;
        g.fillStyle = sel ? P.blue : P.bg;
        g.strokeStyle = n.idle ? P.muted : P.fg;
        g.lineWidth = 3;
        g.setLineDash(n.idle ? [4, 3] : []);
        g.beginPath();
        g.roundRect(x - w / 2, y - h / 2, w, h, 4);
        g.fill();
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = sel ? P.bg : n.idle ? P.muted : P.fg;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(n.label, x, y + 1);
        if (o > 0.5) this.hits.push({ id, x, y, r: w / 2 });
        continue;
      }
      if (n.kind === 'agent') {
        g.fillStyle = sel ? P.blue : P.bg;
        g.strokeStyle = n.idle ? P.muted : P.red;
        g.lineWidth = 3;
        g.beginPath();
        g.arc(x, y, 19 * kk, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.font = `900 ${Math.round((n.label.length > 2 ? 13 : 20) * kk)}px ${HANZI}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = sel ? P.bg : n.idle ? P.muted : P.red;
        g.fillText(n.label, x, y + 1);
        if (o > 0.5) this.hits.push({ id, x, y, r: 19 * kk });
        continue;
      }
      if (n.kind === 'feedback') {
        g.fillStyle = fill ?? P.red;
        g.fillRect(x - s, y - s, 2 * s, 2 * s);
      } else if (n.kind === 'project') {
        g.fillStyle = fill ?? P.blue;
        g.beginPath();
        g.arc(x, y, s, 0, Math.PI * 2);
        g.fill();
      } else if (n.kind === 'user' || n.kind === 'unknown') {
        g.fillStyle = fill ?? (n.kind === 'unknown' ? P.muted : P.fg);
        g.beginPath();
        g.moveTo(x, y - s * 1.1);
        g.lineTo(x + s, y + s * 0.8);
        g.lineTo(x - s, y + s * 0.8);
        g.fill();
      } else if (n.kind === 'reference') {
        g.fillStyle = fill ?? P.bg;
        g.strokeStyle = P.fg;
        g.beginPath();
        g.moveTo(x, y - s);
        g.lineTo(x + s, y);
        g.lineTo(x, y + s);
        g.lineTo(x - s, y);
        g.closePath();
        g.fill();
        g.stroke();
      } else if (n.kind === 'instructions') {
        g.fillStyle = fill ?? P.bg;
        g.strokeStyle = P.fg;
        g.fillRect(x - s, y - s, 2 * s, 2 * s);
        g.strokeRect(x - s, y - s, 2 * s, 2 * s);
      } else if (n.kind === 'index') {
        g.font = `10px ${MONO}`;
        const w = g.measureText(n.label).width + 12, h = 18;
        g.fillStyle = fill ?? P.bg;
        g.strokeStyle = P.fg;
        g.lineWidth = 2;
        g.beginPath();
        g.roundRect(x - w / 2, y - h / 2, w, h, 3);
        g.fill();
        g.stroke();
        g.fillStyle = sel ? P.bg : P.fg;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(n.label, x, y + 1);
        if (o > 0.5) this.hits.push({ id, x, y, r: w / 2 });
        continue;
      } else {
        // Archivo que no es memoria, junto al agente que lo tocó.
        g.strokeStyle = sel ? P.blue : P.muted;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(x, y, 5 * kk, 0, Math.PI * 2);
        g.stroke();
      }
      if (sel) {
        g.strokeStyle = P.blue;
        g.lineWidth = 3;
        g.strokeRect(x - s - 4, y - s - 4, 2 * s + 8, 2 * s + 8);
      }
      const act = liveBy.get(id);
      if (act) pulse(x, y, s, actColor(act), o);
      // Rótulos solo de lo que está de frente, de lo elegido y de lo que coincide con la búsqueda: así no se enciman.
      if (z < 40 || sel || (searching && !view.ghost.has(id))) {
        g.globalAlpha = base;
        g.fillStyle = sel ? P.blue : n.kind === 'file' ? P.muted : P.fg;
        g.font = `${sel ? 600 : 400} 11px ${MONO}`;
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText(n.label, x + s + 6, y);
      }
      if (o > 0.5) this.hits.push({ id, x, y, r: s + 4 });
    }
    g.globalAlpha = 1;
  }

  /** Nombre del racimo abierto, para su leyenda. */
  private openLabel(sample: DrawNode): string {
    if (!this.openKey) return '';
    if (this.openKey.startsWith('k:')) return this.openKey.slice(2).toUpperCase();
    const c = [...(this.view?.clusters.values() ?? [])].find((x) => x.key === this.openKey);
    return (c?.label ?? this.groupName?.(sample.group) ?? sample.group).toUpperCase();
  }

  /** Lo pone la ventana: traduce un id de grupo a su nombre visible. */
  groupName: ((group: string) => string) | undefined;
}
