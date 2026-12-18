// Panel de diálogo: cada línea nueva entra completa con un fundido (las respuestas del agente, bloque a bloque), avanzan
// solas o con clic, y el registro (LOG) guarda toda la conversación.
import type { DialogueKind } from '../../../shared/types.ts';
import { renderMarkdownInto } from './markdown.ts';
import { T } from './zh.ts';
import { setShown, reducedMotion } from './motion.ts';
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
  /** Unas pocas veces mientras entra una respuesta del agente (para el "bip" de voz). */
  onTick(): void;
  /** true mientras entra una línea del agente (para animar la boca del retrato). */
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
/** Fundido de entrada de una línea (ms) y retraso entre bloques de una respuesta con Markdown. Igual que en style.css. */
const FADE_MS = 480;
const STAGGER_MS = 70;
/** Bloques que entran escalonados; a partir de ahí todos llegan a la vez para que nada tarde más de ~1 s. */
const STAGGER_MAX = 8;
/** Fundido de salida al limpiar la pantalla. */
const FADE_OUT_MS = 200;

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
  /** `entering`: la línea actual está entrando con su fundido. */
  private state: 'idle' | 'entering' | 'hold' = 'idle';
  private enterTimer: number | undefined;
  private tickTimer: number | undefined;
  private holdTimer: number | undefined;
  private shownAt = 0;
  /** Historial visible encima de la línea actual. */
  private feed: Line[] = [];
  /** Fila de la línea actual. */
  private curRow: HTMLElement | undefined;
  /** Fundido de salida en curso al limpiar (se cancela si llega algo nuevo antes de que acabe). */
  private fadeOut: Animation | undefined;
  /** true mientras hay un campo de texto abierto: el historial se oculta para no quedar debajo del input. */
  private feedHidden = false;

  constructor(els: Els, hooks: DialogueHooks) {
    this.els = els;
    this.hooks = hooks;
  }

  get pending(): number {
    return this.queue.length;
  }

  /** Muestra una línea sin animación de entrada y vacía la cola. */
  setInstant(line: Line | undefined): void {
    this.stopTimers();
    this.queue = [];
    this.cur = line;
    this.state = line ? 'hold' : 'idle';
    this.shownAt = performance.now();
    this.feedHidden = false;
    // Sin línea = se limpia la pantalla; con línea (avisos, menús) el historial se conserva detrás.
    if (!line) {
      this.feed = [];
      if (this.fadeAway()) {
        this.els.root.dataset.kind = 'none';
        this.els.root.classList.remove('error');
        this.els.who.textContent = '';
        this.els.more.hidden = true;
        this.hooks.onLine(line);
        this.hooks.onSpeaking(false);
        return;
      }
    }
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

  /** Clic / Espacio: completa el fundido de la línea actual o pasa a la siguiente. */
  advance(): void {
    if (this.state === 'entering' && this.cur) {
      this.curRow?.classList.add('fr-now');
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
    this.state = 'entering';
    this.shownAt = performance.now();
    this.hooks.onLine(line);
    this.hooks.onSpeaking(line.kind === 'agent');
    const blocks = this.render(line, false);
    this.els.more.hidden = true;
    // La línea entra completa; solo se espera a que termine su fundido (y el escalonado de sus bloques).
    const dur = reducedMotion() ? 0 : FADE_MS + Math.min(blocks, STAGGER_MAX) * STAGGER_MS;
    if (line.kind === 'agent' && dur) {
      this.hooks.onTick();
      this.tickTimer = window.setInterval(() => this.hooks.onTick(), 160);
    }
    this.enterTimer = window.setTimeout(() => this.finish(), dur);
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

  /** Funde la pantalla antes de vaciarla. false si no hay nada que fundir (o se pidió menos movimiento). */
  private fadeAway(): boolean {
    const box = this.els.said;
    if (!box.childElementCount || reducedMotion() || typeof box.animate !== 'function') return false;
    this.fadeOut?.cancel();
    const a = box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_OUT_MS, easing: 'ease-in', fill: 'forwards' });
    this.fadeOut = a;
    a.onfinish = () => {
      if (this.fadeOut !== a) return;
      this.fadeOut = undefined;
      box.replaceChildren();
      a.cancel();
    };
    return true;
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
      // Cada bloque de una respuesta (párrafo, lista, tabla, código) entra un poco después que el anterior.
      if (line.kind === 'agent') {
        Array.from(tx.children).forEach((b, i) => (b as HTMLElement).style.setProperty('--i', String(Math.min(i, STAGGER_MAX))));
      }
      this.curRow = row;
    }
    return row;
  }

  /**
   * Repinta historial + línea actual. `all`: sin animación de entrada (avisos, menús, al volver de un campo de texto).
   * Devuelve cuántos bloques tiene la línea actual (para saber cuánto dura su entrada escalonada).
   */
  private render(line: Line | undefined, all: boolean): number {
    // Lo nuevo reemplaza a lo que se estaba desvaneciendo.
    if (this.fadeOut) {
      const a = this.fadeOut;
      this.fadeOut = undefined;
      a.cancel();
    }
    this.els.root.dataset.kind = line?.kind ?? 'none';
    this.els.root.classList.toggle('error', !!line?.error);
    this.els.who.textContent = T(line?.who ?? '');
    this.curRow = undefined;
    const rows = this.feedHidden ? [] : this.feed.map((l) => this.row(l, false));
    // Una línea vacía solo se dibuja si está entrando (si no, el prefijo quedaría suelto).
    if (line && (line.text !== '' || this.state === 'entering')) rows.push(this.row(line, true));
    // TypeScript no ve que row() asigna this.curRow por dentro tras el "= undefined" de arriba.
    const cur = this.curRow as HTMLElement | undefined;
    // Solo entra con fundido una línea nueva; repintar la que ya estaba (p. ej. al cerrar un campo de texto) no la repite.
    if (all || this.state !== 'entering') cur?.classList.add('fr-now');
    this.els.said.replaceChildren(...rows);
    // Una línea nueva siempre se ve: el panel baja hasta ella.
    this.els.said.scrollTop = this.els.said.scrollHeight;
    if (all) this.readFromStart();
    return cur?.querySelector('.tx')?.childElementCount ?? 0;
  }

  private stopTimers(): void {
    if (this.enterTimer !== undefined) window.clearTimeout(this.enterTimer);
    if (this.tickTimer !== undefined) window.clearInterval(this.tickTimer);
    if (this.holdTimer !== undefined) window.clearTimeout(this.holdTimer);
    this.enterTimer = undefined;
    this.tickTimer = undefined;
    this.holdTimer = undefined;
  }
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
