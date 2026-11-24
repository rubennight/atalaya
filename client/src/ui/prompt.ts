// Lee una decisión pendiente en la pantalla de Claude Code: la pregunta y la lista numerada de opciones que dibuja cuando
// pide permiso («¿Quieres continuar? 1. Sí  2. Sí, y no vuelvas a preguntar  3. No…») o cuando hace una pregunta con
// opciones. Función pura (recibe las líneas ya renderizadas por xterm) para poder probarla sin navegador.
//
// Por qué leer la pantalla: el registro de sesiones solo dice que la sesión espera (`waitingFor`, un resumen); las
// opciones exactas solo existen en lo que Claude Code pinta en su terminal.

export interface PromptOption {
  /** Número que Claude Code muestra delante de la opción (pulsarlo la elige). */
  n: number;
  label: string;
  /** Líneas de explicación que van debajo de la opción, si las hay. */
  detail?: string;
  /** La opción marcada ahora mismo (cursor ❯). */
  selected: boolean;
}

export interface ScreenPrompt {
  /** Texto encima de las opciones: la herramienta, el comando y la pregunta. */
  question: string;
  options: PromptOption[];
}

const OPTION = /^(\s*)(?:([❯>›▶])\s*)?(\d{1,2})[.)]\s+(.+?)\s*$/u;
/** Bordes de caja y reglas horizontales con las que Claude Code enmarca sus avisos. */
const RULE = /^[\s─━═╌┄\-–—_╭╮╰╯┌┐└┘]{3,}$/u;
/** Pie de ayuda bajo las opciones («Enter to select · ↑/↓ to navigate · Esc to cancel»). */
const FOOTER = /(enter to (select|confirm)|esc to (cancel|exit)|↑\/↓|to navigate)/i;
/** Cuántas líneas de contexto se toman, como mucho, encima de las opciones. */
const MAX_QUESTION_LINES = 14;

/** Quita el marco lateral de una caja (│ … │) y los espacios del final. */
function unbox(line: string): string {
  return line.replace(/^\s*[│┃|]\s?/u, (m) => ' '.repeat(m.length)).replace(/\s*[│┃|]\s*$/u, '').replace(/\s+$/u, '');
}

const indentOf = (s: string): number => s.length - s.trimStart().length;

/**
 * Busca, de abajo arriba, la última lista de opciones numeradas 1, 2, 3… (al menos dos) y el texto que la precede.
 * Devuelve `undefined` si en pantalla no hay ninguna decisión reconocible.
 */
export function parseScreenPrompt(screen: string[]): ScreenPrompt | undefined {
  const lines = screen.map(unbox);
  // Se recorren los bloques candidatos desde el final: el aviso activo siempre es el último que se dibujó.
  for (let end = lines.length - 1; end >= 0; end--) {
    const m = OPTION.exec(lines[end]);
    if (!m) continue;
    const block = readBlock(lines, end);
    if (block) return block;
  }
  return undefined;
}

/** Desde una línea de opción, sube hasta la «1.» y luego baja leyendo opciones y sus explicaciones. */
function readBlock(lines: string[], from: number): ScreenPrompt | undefined {
  let start = -1;
  for (let i = from; i >= 0 && from - i < 60; i--) {
    const m = OPTION.exec(lines[i]);
    if (m && Number(m[3]) === 1) {
      start = i;
      break;
    }
  }
  if (start < 0) return undefined;
  const firstIndent = indentOf(lines[start]);
  const options: PromptOption[] = [];
  let i = start;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const m = OPTION.exec(line);
    if (m && Number(m[3]) === options.length + 1 && Math.abs(indentOf(line) - firstIndent) <= 3) {
      options.push({ n: Number(m[3]), label: m[4], selected: !!m[2] });
      continue;
    }
    // Línea más sangrada que la opción: es su explicación. Cualquier otra cosa (pie de ayuda, regla) cierra la lista.
    const last = options[options.length - 1];
    if (last && indentOf(line) > firstIndent + 1 && !RULE.test(line) && !FOOTER.test(line)) {
      last.detail = last.detail ? `${last.detail}\n${line.trim()}` : line.trim();
      continue;
    }
    break;
  }
  if (options.length < 2) return undefined;
  // Si ninguna lleva el cursor (o se perdió al leer), la primera es la que Enter aceptaría.
  if (!options.some((o) => o.selected)) options[0].selected = true;
  return { question: readQuestion(lines, start), options };
}

/** Texto inmediatamente encima de las opciones, hasta una regla, un borde de caja o un tope de líneas. */
function readQuestion(lines: string[], start: number): string {
  const out: string[] = [];
  for (let i = start - 1; i >= 0 && out.length < MAX_QUESTION_LINES; i--) {
    const line = lines[i];
    if (RULE.test(line)) break;
    out.unshift(line);
  }
  // Se quita la sangría común y las líneas vacías de los extremos; las vacías de dentro se reducen a una.
  const body = out.join('\n').replace(/^\s*\n|\n\s*$/g, '').split('\n');
  const pad = Math.min(...body.filter((l) => l.trim()).map(indentOf), Infinity);
  return body
    .map((l) => (Number.isFinite(pad) ? l.slice(pad) : l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
