// Lista de comandos: filas numeradas como el índice de categorías de la referencia (número rojo, nombre en
// mayúsculas condensadas, hanzi debajo y un dato a la derecha). Los números 1–9 son atajos de teclado.
import { staggerIn } from './motion.ts';

export interface MenuItem {
  label: string;
  /** Hanzi junto al nombre (si contiene caracteres chinos) o dato corto a la derecha (contador, marca…). */
  tag?: string;
  /** Qué hace el comando y para qué sirve: se ve siempre bajo el nombre, no solo al pasar el ratón. */
  hint?: string;
  /** Traducción al chino del nombre (si falta y `tag` es un hanzi, se usa el tag). */
  labelZh?: string;
  /** Traducción al chino de la explicación. */
  hintZh?: string;
  disabled?: boolean;
  /** Parpadea (algo requiere atención). */
  alert?: boolean;
  /** Se llama al poner el cursor sobre la fila (vista previa). */
  onFocus?: () => void;
  /** El panel flotante de ACCIONES sigue abierto tras ejecutarla (VOLVER, MÁS, interruptores…). */
  keep?: boolean;
  run: () => void;
}

export interface MenuHooks {
  onMove(): void;
  onOk(): void;
  onHover(item: MenuItem | undefined): void;
  /** Tras ejecutar una fila: decide si el panel flotante se cierra. */
  onDone?(item: MenuItem): void;
}

/** Filas máximas: coinciden con las teclas 1–9. */
export const SLOTS = 9;

const HAN = /\p{Script=Han}/u;

interface Row {
  li: HTMLElement;
  btn: HTMLButtonElement;
  n: HTMLElement;
  en: HTMLElement;
  zh: HTMLElement;
  d: HTMLElement;
  dEs: HTMLElement;
  dZh: HTMLElement;
  c: HTMLElement;
}

export class Menu {
  private readonly rows: Row[] = [];
  private items: MenuItem[] = [];
  private index = 0;
  private readonly hooks: MenuHooks;

  constructor(root: HTMLElement, hooks: MenuHooks) {
    this.hooks = hooks;
    for (let i = 0; i < SLOTS; i++) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slot';
      const n = document.createElement('b');
      n.className = 'n';
      n.textContent = String(i + 1).padStart(2, '0');
      const t = document.createElement('span');
      t.className = 't';
      // Nombre y hanzi en la misma línea; debajo, siempre visible, qué hace el comando y para qué sirve.
      const line = document.createElement('span');
      line.className = 'line';
      const en = document.createElement('span');
      en.className = 'en';
      const zh = document.createElement('span');
      zh.className = 'zh';
      zh.lang = 'zh';
      line.append(en, zh);
      const d = document.createElement('span');
      d.className = 'd';
      const dEs = document.createElement('span');
      const dZh = document.createElement('span');
      dZh.className = 'z';
      dZh.lang = 'zh';
      d.append(dEs, dZh);
      t.append(line, d);
      const c = document.createElement('span');
      c.className = 'c meta';
      btn.append(n, t, c);
      btn.addEventListener('mouseenter', () => this.hover(i));
      btn.addEventListener('focus', () => this.hover(i));
      btn.addEventListener('click', () => this.activate(i));
      li.append(btn);
      root.append(li);
      this.rows.push({ li, btn, n, en, zh, d, dEs, dZh, c });
    }
  }

  get cursor(): number {
    return this.index;
  }

  set(items: MenuItem[], cursor = 0): void {
    this.items = items.slice(0, SLOTS);
    this.index = Math.max(0, Math.min(cursor, this.items.length - 1));
    this.paint();
    // Un menú nuevo (cambio de modo) entra fila a fila; `refresh` y el cursor no animan para no marear.
    staggerIn(this.rows.filter((r) => !r.li.hidden).map((r) => r.li), 30, 12);
    this.hooks.onHover(this.items[this.index]);
  }

  /** Actualiza etiquetas sin mover el cursor (para cambios del snapshot). */
  refresh(items: MenuItem[]): void {
    this.items = items.slice(0, SLOTS);
    this.index = Math.max(0, Math.min(this.index, this.items.length - 1));
    this.paint();
  }

  move(delta: number): void {
    if (!this.items.length) return;
    this.index = (this.index + delta + this.items.length) % this.items.length;
    this.paint();
    // Si el foco está en una fila, se mueve con el cursor: si no, Enter activaría la fila enfocada y no la marcada.
    if (this.rows.some((r) => r.btn === document.activeElement)) this.rows[this.index].btn.focus();
    this.hooks.onMove();
    this.hooks.onHover(this.items[this.index]);
  }

  activate(i = this.index): void {
    const item = this.items[i];
    if (!item || item.disabled) return;
    this.index = i;
    this.paint();
    this.hooks.onOk();
    item.run();
    this.hooks.onDone?.(item);
  }

  private hover(i: number): void {
    if (!this.items[i] || this.index === i) return;
    this.index = i;
    this.paint();
    this.hooks.onMove();
    this.hooks.onHover(this.items[i]);
  }

  private paint(): void {
    this.rows.forEach((r, i) => {
      const it = this.items[i];
      r.li.hidden = !it;
      if (!it) return;
      r.btn.classList.toggle('on', i === this.index);
      r.btn.classList.toggle('disabled', !!it.disabled);
      r.btn.classList.toggle('alert', !!it.alert);
      r.btn.setAttribute('aria-disabled', it.disabled ? 'true' : 'false');
      // Los nodos se crean una vez y solo cambia su texto: reconstruirlos al pasar el ratón hacía que un clic
      // justo después del movimiento se perdiera.
      const tag = it.tag ?? '';
      const isHan = HAN.test(tag);
      r.en.textContent = it.label;
      const zhLabel = it.labelZh ?? (isHan ? tag : '');
      // Con traducción, el español se marca `.es` (lo oculta el interruptor ESPAÑOL); sin ella se queda siempre.
      r.en.classList.toggle('es', !!zhLabel);
      r.dEs.classList.toggle('es', !!it.hintZh);
      r.zh.textContent = zhLabel;
      r.zh.hidden = !zhLabel;
      r.dEs.textContent = it.hint ?? '';
      r.dZh.textContent = it.hintZh ?? '';
      r.dZh.hidden = !it.hintZh;
      r.d.hidden = !it.hint;
      r.c.textContent = isHan ? '' : tag;
    });
  }
}
