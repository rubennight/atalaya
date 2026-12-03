// Ventana de decisión: todo lo que pide elegir algo (un permiso o una pregunta de Claude, o una confirmación de ATALAYA
// como ASUMIR o APAGAR) aparece aquí, con su contenido completo y una fila por opción.
//
// Las teclas 1–9 eligen la opción con ese número; Esc (o la x) cierra sin decidir, y la decisión queda pendiente.
// Texto siempre con textContent: el contenido viene de la pantalla de un agente y nunca se interpreta como HTML.
import { modalIn, modalOut } from './motion.ts';
import { T, esSpan } from './zh.ts';

export interface Choice {
  label: string;
  /** Traducción al chino de la etiqueta (anotación: se oculta con CHINO apagado). */
  labelZh?: string;
  /** Explicación bajo la etiqueta. */
  detail?: string;
  /** Tecla que la elige (un dígito) y que se muestra a la izquierda. */
  key?: string;
  /** `primary`: la que Enter aceptaría en Claude Code; `danger`: rechazar o algo que no se deshace. */
  tone?: 'primary' | 'danger';
  run: () => void;
}

export interface DecisionContent {
  /** Barra superior: de quién es la decisión (bilingüe, pasa por T()). */
  kicker: string;
  title: string;
  /** Lo que se está decidiendo, tal cual (respeta saltos de línea y sangrías). */
  text?: string;
  /** Aviso secundario bajo el texto (bilingüe, pasa por T()). */
  note?: string;
  choices: Choice[];
}

export interface DecisionWindow {
  update(c: DecisionContent): void;
  close(): void;
  readonly isOpen: boolean;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

let seq = 0;

/** Abre la ventana. `onDismiss` corre si se cierra sin elegir (Esc, la x o un clic fuera). */
export function openDecision(content: DecisionContent, onDismiss: () => void): DecisionWindow {
  const previous = document.activeElement as HTMLElement | null;
  const id = `dc${++seq}`;
  const overlay = el('div', 'tmodal dmodal');
  const win = el('div', 'twin dwin');
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-modal', 'true');
  win.setAttribute('aria-labelledby', `${id}-t`);
  const bar = el('div', 'tbar');
  const kicker = el('span', 'ttitle');
  const btns = el('span', 'tbtns');
  const x = el('button', 'tbtn', 'x');
  x.type = 'button';
  x.title = T('Cerrar sin decidir (Esc) · 暂不决定（Esc）');
  x.setAttribute('aria-label', 'Cerrar sin decidir');
  btns.append(x);
  bar.append(kicker, btns);
  const body = el('div', 'dc-body');
  const title = el('h2', 'dc-title');
  title.id = `${id}-t`;
  const text = el('pre', 'dc-text');
  const note = el('p', 'dc-note');
  const list = el('ol', 'dc-list');
  body.append(title, text, note, list);
  win.append(bar, body);
  overlay.append(win);
  document.body.append(overlay);
  modalIn(overlay);

  let current = content;
  let open = true;

  const paint = (c: DecisionContent): void => {
    current = c;
    // Si la persona ya movía el foco por las opciones, se conserva la misma posición tras el repintado.
    const focused = [...list.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement);
    kicker.textContent = T(c.kicker);
    title.textContent = c.title;
    text.textContent = c.text ?? '';
    text.hidden = !c.text;
    note.textContent = c.note ? T(c.note) : '';
    note.hidden = !c.note;
    list.replaceChildren(
      ...c.choices.map((ch) => {
        const li = el('li');
        const b = el('button', `dc-ch${ch.tone ? ` ${ch.tone}` : ''}`);
        b.type = 'button';
        const k = el('b', 'dc-k', ch.key ?? '·');
        const t = el('span', 'dc-t');
        const label = el('span', 'dc-l');
        if (ch.labelZh) {
          const z = el('span', 'dc-zh', ch.labelZh);
          z.lang = 'zh';
          label.append(esSpan(ch.label), ' ', z);
        } else label.textContent = ch.label;
        t.append(label);
        if (ch.detail) t.append(el('span', 'dc-d', ch.detail));
        b.append(k, t);
        b.addEventListener('click', () => pick(ch));
        li.append(b);
        return li;
      }),
    );
    const buttons = list.querySelectorAll('button');
    if (focused >= 0) buttons[Math.min(focused, buttons.length - 1)]?.focus();
  };

  const finish = (): void => {
    if (!open) return;
    open = false;
    document.removeEventListener('keydown', onKey, true);
    modalOut(overlay, () => overlay.remove());
    if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
  };
  const pick = (ch: Choice): void => {
    finish();
    ch.run();
  };
  const dismiss = (): void => {
    finish();
    onDismiss();
  };

  // En fase de captura: mientras la ventana está abierta, ninguna tecla llega a los atajos de la página.
  const onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      return dismiss();
    }
    const byKey = /^[1-9]$/.test(e.key) ? current.choices.find((c) => c.key === e.key) : undefined;
    if (byKey) {
      e.preventDefault();
      e.stopPropagation();
      return pick(byKey);
    }
    if (e.key === 'Tab') {
      // El foco no sale de la ventana: de la última opción vuelve a la x y al revés.
      const f = [x, ...list.querySelectorAll('button')];
      const i = f.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const f = [...list.querySelectorAll('button')];
      const i = f.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      f[(i + (e.key === 'ArrowDown' ? 1 : -1) + f.length) % f.length]?.focus();
      return;
    }
    // Enter y Espacio los atiende el botón enfocado; el resto de teclas no debe disparar atajos de la página.
    if (e.key !== 'Enter' && e.key !== ' ') e.stopPropagation();
  };
  document.addEventListener('keydown', onKey, true);
  x.addEventListener('click', dismiss);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) dismiss();
  });

  paint(content);
  // El foco va a la opción que Claude Code tiene marcada (la que aceptaría Enter), o a la primera.
  requestAnimationFrame(() => {
    const buttons = [...list.querySelectorAll<HTMLButtonElement>('button')];
    (buttons[current.choices.findIndex((c) => c.tone === 'primary')] ?? buttons[0] ?? x).focus({ preventScroll: true });
  });

  return {
    update: (c) => {
      if (open) paint(c);
    },
    close: finish,
    get isOpen() {
      return open;
    },
  };
}
