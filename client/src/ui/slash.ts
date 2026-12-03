// Menú de comandos "/" sobre el campo de mensaje, como el de la terminal de Claude Code: al escribir `/` aparecen los
// comandos disponibles; se filtra mientras sigues escribiendo, ↑↓ eligen y Tab o Enter completan el nombre.
import type { SlashCommand } from '../../../shared/slash.ts';
import { setShown } from './motion.ts';
import { esSpan } from './zh.ts';

const SOURCE_LABEL: Record<SlashCommand['source'], string> = { builtin: 'integrado', user: 'usuario', project: 'proyecto', skill: 'skill' };

/** Comandos que casan con lo escrito, mejores primero: empiezan por el texto, lo contienen en el nombre, o en la descripción. */
export function filterCommands(all: SlashCommand[], query: string): SlashCommand[] {
  const q = query.toLowerCase();
  const scored: Array<[number, SlashCommand]> = [];
  for (const c of all) {
    const n = c.name.toLowerCase();
    const score = n.startsWith(q) ? 0 : n.includes(q) ? 1 : c.description.toLowerCase().includes(q) ? 2 : -1;
    if (score >= 0) scored.push([score, c]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).map(([, c]) => c);
}

export class SlashMenu {
  private readonly root: HTMLElement;
  private readonly chat: HTMLTextAreaElement;
  private readonly source: () => SlashCommand[];
  private items: SlashCommand[] = [];
  private index = 0;
  private on = false;

  constructor(root: HTMLElement, chat: HTMLTextAreaElement, source: () => SlashCommand[]) {
    this.root = root;
    this.chat = chat;
    this.source = source;
    // mousedown (y no click) con preventDefault: el campo conserva el foco y no se cierra el menú antes de elegir.
    root.addEventListener('mousedown', (e) => e.preventDefault());
    root.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
      if (row) this.pick(Number(row.dataset.i));
    });
  }

  /** Lógico, no `!hidden`: durante la animación de salida el menú ya no debe atender teclas. */
  get isOpen(): boolean {
    return this.on;
  }

  close(): void {
    this.on = false;
    setShown(this.root, false, 'drop');
    this.chat.removeAttribute('aria-activedescendant');
    this.chat.setAttribute('aria-expanded', 'false');
  }

  /** Reevalúa lo escrito: el menú solo existe mientras el texto es `/` seguido de un nombre sin espacios. */
  update(): void {
    const m = /^\/([^\s]*)$/.exec(this.chat.value);
    if (!m) return this.close();
    const prev = this.items[this.index]?.name;
    this.items = filterCommands(this.source(), m[1]);
    if (!this.items.length) return this.close();
    // Si el comando que estaba elegido sigue en la lista, se conserva la selección al seguir escribiendo.
    const keep = prev ? this.items.findIndex((c) => c.name === prev) : -1;
    this.index = keep >= 0 ? keep : 0;
    this.paint();
  }

  /** Devuelve true si la tecla era del menú (y ya la atendió). */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.isOpen || e.isComposing) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      this.index = (this.index + (e.key === 'ArrowDown' ? 1 : -1) + this.items.length) % this.items.length;
      this.paint();
    } else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) this.pick(this.index);
    else if (e.key === 'Escape') this.close();
    else return false;
    e.preventDefault();
    return true;
  }

  private pick(i: number): void {
    const c = this.items[i];
    if (!c) return;
    this.chat.value = `/${c.name} `;
    this.chat.setSelectionRange(this.chat.value.length, this.chat.value.length);
    this.close();
    // El campo crece o se actualiza igual que si hubieras tecleado el nombre.
    this.chat.dispatchEvent(new Event('input'));
    this.chat.focus();
  }

  private paint(): void {
    const rows = this.items.map((c, i) => {
      const row = document.createElement('div');
      row.className = `sl-row${i === this.index ? ' on' : ''}`;
      row.id = `sl-${i}`;
      row.dataset.i = String(i);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(i === this.index));
      const n = document.createElement('span');
      n.className = 'sl-n';
      n.textContent = `/${c.name}`;
      const d = document.createElement('span');
      d.className = 'sl-d';
      if (c.descriptionZh) {
        const z = document.createElement('span');
        z.className = 'z';
        z.lang = 'zh';
        z.textContent = c.descriptionZh;
        d.append(esSpan(c.description), z);
      } else d.textContent = c.description;
      const s = document.createElement('span');
      s.className = 'sl-s';
      s.textContent = SOURCE_LABEL[c.source];
      row.append(n, d, s);
      return row;
    });
    this.root.replaceChildren(...rows);
    this.on = true;
    setShown(this.root, true, 'drop');
    this.chat.setAttribute('aria-expanded', 'true');
    this.chat.setAttribute('aria-activedescendant', `sl-${this.index}`);
    rows[this.index]?.scrollIntoView({ block: 'nearest' });
  }
}
