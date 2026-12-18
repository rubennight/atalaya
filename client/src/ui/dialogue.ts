// Panel de diálogo tipo terminal: las respuestas del agente se escriben poco a poco (con su formato Markdown ya aplicado),
// avanzan solas o con clic, y el registro (LOG) guarda toda la conversación.
import type { DialogueKind } from '../../../shared/types.ts';
import { renderMarkdownInto } from './markdown.ts';
import { T } from './zh.ts';
import { setShown } from './motion.ts';
import { fileActions } from './vscode.ts';

export type LineKind = DialogueKind | 'narr';

export interface Line {
  who: string;
  kind: LineKind;
  text: string;
  error?: boolean;
  /** Archivo que toca una herramienta (para abrirlo en VS Code). */
  file?: string;
  line?: number;
}

export interface DialogueHooks {
  /** Cada vez que empieza una línea (o undefined al limpiar). */
  onLine(line: Line | undefined): void;
  /** Cada pocas letras de una respuesta del agente (para el "bip" de voz). */
  onTick(): void;
  /** true mientras se escribe una línea del agente (para animar la boca del retrato). */
  onSpeaking(on: boolean): void;
}

interface Els {
  root: HTMLElement;
  who: HTMLElement;
  said: HTMLElement;
  more: HTMLElement;
}

const PAGE = 150;
const MAX_CHARS = 600;
/** Líneas ya terminadas que se conservan en pantalla, como el historial de una terminal (las que no caben se recortan arriba). */
const FEED_MAX = 40;

/** Prefijo de cada tipo de línea, igual que en la terminal de Claude Code. */
function prefixOf(line: Line): string {
  switch (line.kind) {
    case 'user':
      return '>';
    case 'agent':
      return '●';
    case 'tool': {
      const name = line.who.replace(/^▶\s*/, '').toLowerCase();
      return `● ${name.charAt(0).toUpperCase()}${name.slice(1)}`;
    }
    case 'result':
      return ' ⎿ ';
    default:
      return '✻';
  }
}

/**
 * Páginas de una intervención. Las del agente van enteras: son Markdown y partirlas en trozos de 150 caracteres rompería
 * listas, tablas y bloques de código (el panel hace scroll si el mensaje es largo). El resto se pagina como siempre.
 */
export function pagesOf(line: Pick<Line, 'kind' | 'text'>): string[] {
  return line.kind === 'agent' ? (line.text.trim() ? [line.text.trim()] : []) : paginate(line.text);
}

/** Parte un texto largo en páginas de ~150 caracteres, cortando en espacios o saltos de línea. */
export function paginate(text: string): string[] {
  let t = text.trim();
  let cut = false;
  if (t.length > MAX_CHARS) {
    t = t.slice(0, MAX_CHARS);
    cut = true;
  }
  const pages: string[] = [];
  while (t.length > PAGE) {
    let i = t.lastIndexOf('\n', PAGE);
    if (i < PAGE * 0.5) i = t.lastIndexOf(' ', PAGE);
    if (i < PAGE * 0.4) i = PAGE;
    pages.push(t.slice(0, i).trim());
    t = t.slice(i).trim();
  }
  if (t) pages.push(t);
  if (cut && pages.length) pages[pages.length - 1] += T(' … [sigue en el REGISTRO · 完整内容见日志]');
  return pages;
}

export class DialogueBox {
  auto = true;
  /** Mientras hay un campo de texto abierto sobre la caja, las líneas nuevas esperan en la cola. */
  hold = false;
  private readonly els: Els;
  private readonly hooks: DialogueHooks;
  private queue: Line[] = [];
  private cur: Line | undefined;
  private pos = 0;
  private state: 'idle' | 'typing' | 'hold' = 'idle';
  private typeTimer: number | undefined;
  private holdTimer: number | undefined;
  private shownAt = 0;
  /** Historial visible encima de la línea actual. */
  private feed: Line[] = [];
  /** Revelado progresivo de la línea que se está escribiendo (pinta sin reconstruir todo el DOM). */
  private reveal: Reveal | undefined;
  /** Fila de la línea actual y total de caracteres visibles que tiene (el Markdown renderizado es más corto que su fuente). */
  private curRow: HTMLElement | undefined;
  private total = 0;
  private ticks = 0;
  /** true mientras hay un campo de texto abierto: el historial se oculta para no quedar debajo del input. */
  private feedHidden = false;

  constructor(els: Els, hooks: DialogueHooks) {
    this.els = els;
    this.hooks = hooks;
  }

  get pending(): number {
    return this.queue.length;
  }

  /** Muestra una línea de golpe (sin máquina de escribir) y vacía la cola. */
  setInstant(line: Line | undefined): void {
    this.stopTimers();
    this.queue = [];
    this.cur = line;
    this.state = line ? 'hold' : 'idle';
    this.shownAt = performance.now();
    this.feedHidden = false;
    // Sin línea = se limpia la pantalla; con línea (avisos, menús) el historial se conserva detrás.
    if (!line) this.feed = [];
    this.render(line, true);
    this.els.more.hidden = true;
    this.hooks.onLine(line);
    this.hooks.onSpeaking(false);
  }

  /** Texto fijo (pistas del menú, avisos). No toca la cola. */
  hint(who: string, text: string): void {
    this.stopTimers();
    this.cur = undefined;
    this.state = 'idle';
    this.feedHidden = true;
    this.render({ who, kind: 'narr', text }, true);
    this.els.more.hidden = true;
    this.hooks.onSpeaking(false);
  }

  clear(): void {
    this.setInstant(undefined);
  }

  /** Precarga el historial (al elegir un agente) para que se vea qué estaba pasando, no solo la última frase. */
  setHistory(lines: Line[]): void {
    this.feed = lines.slice(-FEED_MAX);
  }

  push(lines: Line[]): void {
    for (const l of lines) {
      const pages = pagesOf(l);
      for (const p of pages.length ? pages : ['']) if (p || l.kind === 'narr') this.queue.push({ ...l, text: p });
    }
    this.compact();
    if (this.hold) return;
    if (this.state === 'idle') this.next();
    else if (this.state === 'hold') this.pump();
  }

  /** Clic / Espacio: completa la línea que se escribe o pasa a la siguiente. */
  advance(): void {
    if (this.state === 'typing' && this.cur) {
      this.pos = this.total;
      this.paint();
      this.finish();
    } else if (this.queue.length) {
      this.next();
    }
  }

  private compact(): void {
    if (this.queue.length <= 10) return;
    const keep: Line[] = [];
    const tools = this.queue.filter((l) => l.kind === 'tool');
    const lastTools = new Set(tools.slice(-2));
    for (const l of this.queue) {
      if (l.kind === 'tool') {
        if (lastTools.has(l)) keep.push(l);
      } else if (l.kind === 'result') {
        if (l.error) keep.push(l);
      } else keep.push(l);
    }
    this.queue = keep.slice(-14);
  }

  /** Quita la retención y deja avanzar lo que quedó en la cola. */
  release(): void {
    this.hold = false;
    // Vuelve a mostrar el historial que se ocultó mientras había un campo de texto.
    if (this.feedHidden) {
      this.feedHidden = false;
      this.render(this.cur, false);
    }
    if (this.state === 'idle') this.next();
    else if (this.state === 'hold') this.pump();
  }

  private next(): void {
    if (this.hold) return;
    this.stopTimers();
    const line = this.queue.shift();
    if (!line) {
      this.state = this.cur ? 'hold' : 'idle';
      return;
    }
    // La línea que acaba de terminar pasa al historial antes de empezar la siguiente.
    if (this.cur && this.cur.text) this.feed = [...this.feed, this.cur].slice(-FEED_MAX);
    this.feedHidden = false;
    this.cur = line;
    this.pos = 0;
    this.state = 'typing';
    this.shownAt = performance.now();
    this.hooks.onLine(line);
    this.hooks.onSpeaking(line.kind === 'agent');
    this.ticks = 0;
    this.render(line, false);
    this.els.more.hidden = true;
    this.tick();
  }

  private tick(): void {
    const l = this.cur;
    if (!l) return;
    const fast = l.kind === 'tool' || l.kind === 'result' || l.kind === 'system' || l.kind === 'narr';
    // Escribir un mensaje largo no debe tardar minutos: el paso crece con el tamaño para que dure ~3 s como mucho.
    const step = fast ? 3 : Math.max(1, Math.ceil(this.total / 130));
    this.pos = Math.min(this.total, this.pos + step);
    this.paint();
    if (l.kind === 'agent' && ++this.ticks % 3 === 0) this.hooks.onTick();
    if (this.pos >= this.total) this.finish();
    else this.typeTimer = window.setTimeout(() => this.tick(), fast ? 14 : 24);
  }

  private finish(): void {
    this.stopTimers();
    this.state = 'hold';
    this.hooks.onSpeaking(false);
    this.readFromStart();
    this.pump();
  }

  /** Un mensaje más alto que el panel se lee desde su primera línea, no desde el final al que lo llevó la escritura. */
  private readFromStart(): void {
    const row = this.curRow;
    const box = this.els.said;
    if (row && row.offsetHeight > box.clientHeight * 0.9) box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top;
  }

  /** Terminada la línea: avanzar sola tras un tiempo de lectura (si hay cola y está en modo auto). */
  private pump(): void {
    if (this.hold) return;
    if (!this.queue.length) {
      this.els.more.hidden = true;
      return;
    }
    this.els.more.hidden = false;
    if (!this.auto || this.holdTimer !== undefined) return;
    const l = this.cur;
    const fast = !l || l.kind === 'tool' || l.kind === 'result' || l.kind === 'system';
    const reading = fast ? 650 : 1200 + (l?.text.length ?? 0) * 22;
    const wait = Math.max(0, reading - (performance.now() - this.shownAt));
    this.holdTimer = window.setTimeout(() => {
      this.holdTimer = undefined;
      this.next();
    }, wait);
  }

  private paint(): void {
    const box = this.els.said;
    // Si quien lee subió con la rueda para releer, no se le arrastra hacia abajo.
    const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    this.reveal?.show(this.pos);
    if (follow) box.scrollTop = box.scrollHeight;
  }

  private row(line: Line, current: boolean): HTMLElement {
    const row = document.createElement('div');
    // Solo la línea nueva entra animada (`fr-in`); el historial que se repinta a su alrededor no debe parpadear.
    row.className = `fr k-${line.kind}${line.error ? ' error' : ''}${current ? ' cur fr-in' : ''}`;
    const pre = document.createElement('span');
    pre.className = 'pre';
    pre.textContent = prefixOf(line);
    const tx = document.createElement('span');
    tx.className = 'tx';
    if (line.kind === 'agent') renderMarkdownInto(tx, line.text);
    else tx.textContent = line.text;
    row.append(pre, tx);
    const fa = line.file ? fileActions(line.file, line.line) : null;
    if (fa) row.append(fa);
    if (current) {
      this.reveal = makeReveal(tx);
      this.total = this.reveal.total;
      this.curRow = row;
    }
    return row;
  }

  /** `all`: la línea actual se muestra entera; si no, hasta `this.pos` caracteres (escritura en curso). */
  private render(line: Line | undefined, all: boolean): void {
    this.els.root.dataset.kind = line?.kind ?? 'none';
    this.els.root.classList.toggle('error', !!line?.error);
    this.els.who.textContent = T(line?.who ?? '');
    this.reveal = undefined;
    this.curRow = undefined;
    this.total = 0;
    const rows = this.feedHidden ? [] : this.feed.map((l) => this.row(l, false));
    // Una línea vacía solo se dibuja si se está escribiendo (si no, el prefijo quedaría suelto).
    if (line && (line.text !== '' || this.state === 'typing')) rows.push(this.row(line, true));
    this.els.said.replaceChildren(...rows);
    if (all) this.pos = this.total;
    // row() asigna this.reveal por dentro; TypeScript no lo ve tras el "= undefined" de arriba y lo da por vacío.
    (this.reveal as Reveal | undefined)?.show(this.pos);
    // Una línea nueva siempre se ve: el panel baja hasta ella.
    this.els.said.scrollTop = this.els.said.scrollHeight;
    if (all) this.readFromStart();
  }

  private stopTimers(): void {
    if (this.typeTimer !== undefined) window.clearTimeout(this.typeTimer);
    if (this.holdTimer !== undefined) window.clearTimeout(this.holdTimer);
    this.typeTimer = undefined;
    this.holdTimer = undefined;
  }
}

interface Reveal {
  total: number;
  show(n: number): void;
}

/**
 * Deja visibles solo los primeros `n` caracteres de texto de `root`, recorriendo sus nodos de texto. Así la escritura
 * progresiva funciona igual con texto plano que con Markdown ya renderizado (listas, tablas, código…) sin volver a
 * analizarlo en cada paso.
 */
function makeReveal(root: HTMLElement): Reveal {
  const nodes: Text[] = [];
  const full: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push(n as Text);
    full.push((n as Text).data);
  }
  const total = full.reduce((s, t) => s + t.length, 0);
  return {
    total,
    show(n) {
      let left = n;
      nodes.forEach((node, i) => {
        const t = full[i];
        node.data = left >= t.length ? t : t.slice(0, Math.max(0, left));
        left -= t.length;
      });
    },
  };
}

/** Panel de registro: toda la conversación, con scroll. */
export class Backlog {
  private readonly el: HTMLElement;
  private lines: Line[] = [];
  private on = false;

  constructor(el: HTMLElement) {
    this.el = el;
  }

  /** Lógico: durante el fundido de salida el registro ya cuenta como cerrado. */
  get visible(): boolean {
    return this.on;
  }

  set(lines: Line[]): void {
    this.lines = lines.slice(-400);
    if (this.visible) this.paint();
  }

  add(lines: Line[]): void {
    this.lines.push(...lines);
    if (this.lines.length > 400) this.lines = this.lines.slice(-400);
    if (this.visible) this.paint();
  }

  toggle(force?: boolean): void {
    this.on = force === undefined ? !this.on : force;
    // Primero se muestra (con el panel oculto no hay alto y el scroll al final no se aplicaría) y luego se pinta; ambas
    // cosas ocurren antes del siguiente fotograma, así que el fundido de entrada ya lleva el contenido.
    setShown(this.el, this.on, 'fade');
    if (this.on) this.paint();
  }

  private paint(): void {
    const stick = this.el.scrollHeight - this.el.scrollTop - this.el.clientHeight < 40 || this.el.childElementCount === 0;
    this.el.textContent = '';
    const head = document.createElement('div');
    head.className = 'bl-head';
    head.textContent = T('REGISTRO 日志 · clic o L para cerrar · 点击或按 L 关闭');
    this.el.append(head);
    for (const l of this.lines) {
      const row = document.createElement('div');
      row.className = `bl-row k-${l.kind}${l.error ? ' error' : ''}`;
      const who = document.createElement('span');
      who.className = 'bl-who';
      who.textContent = T(l.who);
      const text = document.createElement('span');
      text.className = 'bl-text';
      if (l.kind === 'agent') renderMarkdownInto(text, l.text);
      else text.textContent = l.text;
      row.append(who, text);
      const fa = l.file ? fileActions(l.file, l.line) : null;
      if (fa) row.append(fa);
      this.el.append(row);
    }
    if (stick) this.el.scrollTop = this.el.scrollHeight;
  }
}
