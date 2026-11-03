// Markdown mínimo para las respuestas del agente. Dos fases:
//  1. parseMarkdown(): texto -> árbol de bloques (función pura, con prueba en test/markdown.test.ts).
//  2. renderMarkdown(): árbol -> nodos DOM.
// Nunca se usa innerHTML: el texto viene de un transcript (dato no confiable) y así no hay forma de inyectar HTML.
// Solo cubre lo que Claude suele escribir (títulos, listas, tablas, código, citas, énfasis, enlaces); no es CommonMark completo.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'br' }
  | { t: 'strong' | 'em' | 'del'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] };

export type Align = 'left' | 'center' | 'right' | undefined;

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'quote'; c: Block[] }
  | { t: 'hr' }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'table'; head: Inline[][]; align: Align[]; rows: Inline[][][] };

export interface ListItem {
  /** undefined = elemento normal; true/false = casilla de tarea `[x]` / `[ ]`. */
  checked?: boolean;
  c: Block[];
}

// ------------------------------------------------------------------------------------------------ inline

/** Solo enlaces que no ejecutan nada: un `javascript:` en un transcript no debe llegar a ser clicable. */
export function safeHref(href: string): string | undefined {
  return /^(https?:\/\/|mailto:)/i.test(href) ? href : undefined;
}

const PUNCT = /[!-/:-@[-`{-~]/;
const isWord = (ch: string | undefined): boolean => !!ch && /[\p{L}\p{N}]/u.test(ch);
const isSpace = (ch: string | undefined): boolean => !ch || /\s/.test(ch);

/** Posición del cierre `close` que empieza en `from` o después, saltando bloques de código. -1 si no hay. */
function findClose(s: string, close: string, from: number, ok: (j: number) => boolean): number {
  for (let j = from; j <= s.length - close.length; j++) {
    if (s[j] === '`') {
      const run = /^`+/.exec(s.slice(j))![0].length;
      const end = s.indexOf('`'.repeat(run), j + run);
      if (end === -1) j += run - 1;
      else j = end + run - 1;
      continue;
    }
    if (s[j] === '\\') {
      j++;
      continue;
    }
    if (s.startsWith(close, j) && ok(j)) return j;
  }
  return -1;
}

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    const prev = s[i - 1];
    if (ch === '\\' && i + 1 < s.length && PUNCT.test(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (ch === '\n') {
      flush();
      out.push({ t: 'br' });
      i++;
      continue;
    }
    if (ch === '`') {
      const run = /^`+/.exec(s.slice(i))![0];
      const end = s.indexOf(run, i + run.length);
      if (end !== -1) {
        let v = s.slice(i + run.length, end).replace(/\n/g, ' ');
        if (v.length > 2 && v.startsWith(' ') && v.endsWith(' ')) v = v.slice(1, -1);
        flush();
        out.push({ t: 'code', v });
        i = end + run.length;
        continue;
      }
      buf += run;
      i += run.length;
      continue;
    }
    // Énfasis doble: **negrita**, __negrita__, ~~tachado~~.
    const two = s.slice(i, i + 2);
    if ((two === '**' || two === '__' || two === '~~') && !isSpace(s[i + 2]) && !(two === '__' && isWord(prev))) {
      const end = findClose(s, two, i + 2, (j) => !isSpace(s[j - 1]) && !(two === '__' && isWord(s[j + 2])));
      if (end > i + 2) {
        flush();
        out.push({ t: two === '~~' ? 'del' : 'strong', c: parseInline(s.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    // Énfasis simple: *cursiva*, _cursiva_ (el guion bajo solo en límite de palabra, para no romper snake_case).
    if ((ch === '*' || ch === '_') && s[i + 1] !== ch && !isSpace(s[i + 1]) && !(ch === '_' && isWord(prev))) {
      const end = findClose(s, ch, i + 1, (j) => s[j + 1] !== ch && s[j - 1] !== ch && !isSpace(s[j - 1]) && !(ch === '_' && isWord(s[j + 1])));
      if (end > i + 1) {
        flush();
        out.push({ t: 'em', c: parseInline(s.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    if (ch === '[') {
      const m = /^\[((?:[^\]\\]|\\.)+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/.exec(s.slice(i));
      if (m && safeHref(m[2])) {
        flush();
        out.push({ t: 'link', href: m[2], c: parseInline(m[1]) });
        i += m[0].length;
        continue;
      }
    }
    if ((ch === 'h' || ch === 'H') && !isWord(prev)) {
      const m = /^https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]]/i.exec(s.slice(i));
      if (m) {
        flush();
        out.push({ t: 'link', href: m[0], c: [{ t: 'text', v: m[0] }] });
        i += m[0].length;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

// ------------------------------------------------------------------------------------------------ bloques

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

const isBlank = (l: string): boolean => l.trim() === '';

function splitRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '`') inCode = !inCode;
    if (ch === '\\' && t[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/** ¿Esta línea abre un bloque propio (así interrumpe un párrafo)? */
function startsBlock(line: string, next: string | undefined): boolean {
  return FENCE.test(line) || HEADING.test(line) || HR.test(line) || QUOTE.test(line) || ITEM.test(line) || (line.includes('|') && next !== undefined && TABLE_SEP.test(next) && next.includes('|'));
}

export function parseMarkdown(src: string): Block[] {
  return parseBlocks(src.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'));
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }
    // Código con vallas. Si la valla no se cierra (respuesta cortada), todo lo que sigue es código.
    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^ {0,3}${mark[0]}{${mark.length},}\\s*$`).test(lines[i])) body.push(lines[i++]);
      i++;
      blocks.push({ t: 'code', lang: fence[2], v: body.join('\n') });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      blocks.push({ t: 'h', level: h[1].length, c: parseInline(h[2]) });
      i++;
      continue;
    }
    if (HR.test(line)) {
      blocks.push({ t: 'hr' });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) inner.push(QUOTE.exec(lines[i++])![1]);
      blocks.push({ t: 'quote', c: parseBlocks(inner) });
      continue;
    }
    if (line.includes('|') && lines[i + 1] !== undefined && lines[i + 1].includes('|') && TABLE_SEP.test(lines[i + 1])) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c): Align => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : undefined));
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) {
        const cells = splitRow(lines[i++]);
        // Toda fila tiene tantas celdas como la cabecera: sobrantes se descartan y faltantes quedan vacías.
        rows.push(head.map((_, k) => parseInline(cells[k] ?? '')));
      }
      blocks.push({ t: 'table', head: head.map((c) => parseInline(c)), align: head.map((_, k) => align[k]), rows });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const r = parseList(lines, i);
      blocks.push(r.block);
      i = r.next;
      continue;
    }
    // Párrafo: líneas seguidas hasta una en blanco o el inicio de otro bloque.
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines[i], lines[i + 1])) para.push(lines[i++].trim());
    blocks.push({ t: 'p', c: parseInline(para.join('\n')) });
  }
  return blocks;
}

function parseList(lines: string[], from: number): { block: Block; next: number } {
  const first = ITEM.exec(lines[from])!;
  const base = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: ListItem[] = [];
  let i = from;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    // Otro elemento del mismo nivel y del mismo tipo continúa la lista; cualquier otra cosa la cierra.
    if (!m || m[1].length < base || m[1].length >= base + 2 || /\d/.test(m[2]) !== ordered) break;
    const width = m[1].length + m[2].length + 1;
    const body: string[] = [m[3]];
    i++;
    while (i < lines.length) {
      const l = lines[i];
      if (isBlank(l)) {
        // Una línea en blanco sigue dentro del elemento solo si lo próximo está sangrado más que el marcador.
        let k = i;
        while (k < lines.length && isBlank(lines[k])) k++;
        if (k < lines.length && indentOf(lines[k]) >= base + 2 && !(ITEM.test(lines[k]) && indentOf(lines[k]) < width)) {
          for (; i < k; i++) body.push('');
          continue;
        }
        break;
      }
      if (indentOf(l) >= base + 2) {
        body.push(l.slice(Math.min(indentOf(l), width)));
        i++;
        continue;
      }
      // Continuación "perezosa" de un párrafo sin sangría; un nuevo elemento o bloque la corta.
      if (!ITEM.test(l) && !startsBlock(l, lines[i + 1]) && !isBlank(body[body.length - 1] ?? '')) {
        body.push(l.trim());
        i++;
        continue;
      }
      break;
    }
    let checked: boolean | undefined;
    const task = /^\[([ xX])\]\s+/.exec(body[0]);
    if (task) {
      checked = task[1] !== ' ';
      body[0] = body[0].slice(task[0].length);
    }
    items.push({ checked, c: parseBlocks(body) });
    // Los huecos entre elementos no cortan la lista si el siguiente sigue siendo un elemento del mismo nivel.
    let k = i;
    while (k < lines.length && isBlank(lines[k])) k++;
    const nx = k < lines.length ? ITEM.exec(lines[k]) : null;
    if (nx && nx[1].length === base && /\d/.test(nx[2]) === ordered) i = k;
  }
  return { block: { t: 'list', ordered, start: ordered ? Number.parseInt(first[2], 10) : 1, items }, next: i };
}

const indentOf = (l: string): number => l.length - l.trimStart().length;

// ------------------------------------------------------------------------------------------------ DOM

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

function inlineNodes(items: Inline[]): Node[] {
  return items.map((n): Node => {
    switch (n.t) {
      case 'text':
        return document.createTextNode(n.v);
      case 'br':
        return document.createElement('br');
      case 'code': {
        const c = el('code', 'md-ic');
        c.textContent = n.v;
        return c;
      }
      case 'strong':
      case 'em':
      case 'del': {
        const e = document.createElement(n.t === 'del' ? 's' : n.t);
        e.append(...inlineNodes(n.c));
        return e;
      }
      case 'link': {
        const a = el('a');
        a.href = n.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        // El panel avanza o se cierra al hacer clic: el enlace debe abrirse sin disparar eso.
        a.addEventListener('click', (e) => e.stopPropagation());
        a.append(...inlineNodes(n.c));
        return a;
      }
    }
  });
}

function blockNode(b: Block): Node {
  switch (b.t) {
    case 'p': {
      const p = el('p');
      p.append(...inlineNodes(b.c));
      return p;
    }
    case 'h': {
      // Dentro de la página el título del panel ya es <h2>: los del mensaje empiezan en <h3>.
      const h = el(`h${Math.min(6, b.level + 2)}` as 'h3', `md-h md-h${b.level}`);
      h.append(...inlineNodes(b.c));
      return h;
    }
    case 'code': {
      const pre = el('pre', 'md-code');
      if (b.lang) pre.dataset.lang = b.lang;
      const code = el('code');
      code.textContent = b.v;
      pre.append(code);
      return pre;
    }
    case 'quote': {
      const q = el('blockquote');
      q.append(...b.c.map(blockNode));
      return q;
    }
    case 'hr':
      return el('hr');
    case 'list': {
      const l = el(b.ordered ? 'ol' : 'ul');
      if (b.ordered && b.start !== 1) l.setAttribute('start', String(b.start));
      for (const it of b.items) {
        const li = el('li');
        if (it.checked !== undefined) {
          li.className = `task${it.checked ? ' done' : ''}`;
          li.dataset.box = it.checked ? '☑' : '☐';
        }
        li.append(...it.c.map(blockNode));
        l.append(li);
      }
      return l;
    }
    case 'table': {
      const wrap = el('div', 'md-table');
      const t = el('table');
      const cell = (tag: 'th' | 'td', c: Inline[], a: Align) => {
        const e = el(tag);
        if (a) e.style.textAlign = a;
        e.append(...inlineNodes(c));
        return e;
      };
      const hr = el('tr');
      b.head.forEach((c, k) => hr.append(cell('th', c, b.align[k])));
      const thead = el('thead');
      thead.append(hr);
      const tbody = el('tbody');
      for (const r of b.rows) {
        const tr = el('tr');
        r.forEach((c, k) => tr.append(cell('td', c, b.align[k])));
        tbody.append(tr);
      }
      t.append(thead, tbody);
      wrap.append(t);
      return wrap;
    }
  }
}

// El mismo mensaje se vuelve a pintar muchas veces (historial, registro): se analiza una vez.
const cache = new Map<string, Block[]>();
const CACHE_MAX = 300;

function parsed(src: string): Block[] {
  let b = cache.get(src);
  if (!b) {
    b = parseMarkdown(src);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(src, b);
  }
  return b;
}

/** Vuelca el Markdown dentro de `target` (que pasa a llevar la clase `md`). */
export function renderMarkdownInto(target: HTMLElement, src: string): void {
  target.classList.add('md');
  target.replaceChildren(...parsed(src).map(blockNode));
}
