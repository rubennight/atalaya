// Lector de pantalla sin ventana: sigue la salida de un pseudo-terminal con una xterm que nunca se monta en la página y,
// cada vez que la pantalla se asienta, busca en ella una decisión pendiente (ver prompt.ts).
//
// Por qué una xterm y no el texto crudo: Claude Code redibuja su interfaz moviendo el cursor; quitar los códigos ANSI
// deja las líneas revueltas. xterm interpreta esos movimientos igual que la ventana de terminal y deja la pantalla real.
// No se conecta su `onData`: las respuestas automáticas de xterm a las consultas del programa nunca viajan al agente.
import { openPty } from '../net.ts';
import { parseScreenPrompt, type ScreenPrompt } from './prompt.ts';

export interface ScreenWatch {
  resize(cols: number, rows: number): void;
  close(): void;
}

/** Espera tras la última escritura antes de leer: Claude Code pinta un aviso en varias ráfagas seguidas. */
const SETTLE_MS = 220;

export function watchScreen(ptyId: string, cols: number, rows: number, onPrompt: (p: ScreenPrompt | undefined) => void): ScreenWatch | undefined {
  if (typeof Terminal === 'undefined') return undefined;
  const term = new Terminal({ cols, rows, scrollback: 0, allowProposedApi: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const read = (): void => {
    if (closed) return;
    const buf = term.buffer.active;
    const lines: string[] = [];
    for (let i = Math.max(0, buf.length - rows); i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? '');
    onPrompt(parseScreenPrompt(lines));
  };
  const settle = (): void => {
    clearTimeout(timer);
    timer = setTimeout(read, SETTLE_MS);
  };
  const stop = openPty(ptyId, {
    reset: (d) => {
      term.reset();
      term.write(d, settle);
    },
    data: (d) => term.write(d, settle),
    exit: () => onPrompt(undefined),
  });
  return {
    resize: (c, r) => {
      if (c === cols && r === rows) return;
      cols = c;
      rows = r;
      term.resize(c, r);
      settle();
    },
    close: () => {
      closed = true;
      clearTimeout(timer);
      stop();
      term.dispose();
    },
  };
}
