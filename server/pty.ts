// Terminales de verdad: ATALAYA abre Claude Code dentro de un pseudo-terminal (node-pty) y el navegador
// lo muestra (xterm.js). Salida por SSE en GET /api/pty/:id/stream; entrada, tamaño y cierre por POST.
//
// Tres usos: sesión nueva en una carpeta; retomar una conversación (`claude --resume <id>`); y "asumir" una
// sesión abierta en otro terminal (se cierra allá y la misma conversación continúa aquí).
//
// Seguridad: quien controla un terminal ejecuta comandos en esta máquina. Por eso las rutas solo aceptan
// conexiones locales (ver http.ts) y el recurso se apaga solo si node-pty no está disponible.
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Account } from './config.ts';
import type { PtyInfo, PtyStatus } from '../shared/types.ts';
import { launchPlan } from './claude/bin.ts';
import type { RegistryEntry } from './claude/registry.ts';
import { openSse } from './sse.ts';
import { errMsg, log } from './log.ts';

export interface PtyProcess {
  readonly pid: number;
  onData(cb: (data: string) => void): void;
  onExit(cb: (e: { exitCode: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export type SpawnPty = (file: string, args: string[], opts: { cwd: string; cols: number; rows: number; env: NodeJS.ProcessEnv }) => PtyProcess;

export class PtyError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Carga node-pty (dependencia opcional). Devuelve el spawn o el motivo por el que no está. */
export function loadNodePty(): { spawn: SpawnPty | null; reason?: string } {
  try {
    const mod = createRequire(import.meta.url)('node-pty') as { spawn: (f: string, a: string[], o: Record<string, unknown>) => PtyProcess };
    const native = mod.spawn;
    if (typeof native !== 'function') return { spawn: null, reason: 'node-pty sin spawn()' };
    return { spawn: (file, args, o) => native(file, args, { name: 'xterm-256color', cwd: o.cwd, cols: o.cols, rows: o.rows, env: o.env as Record<string, string> }) };
  } catch (err) {
    return { spawn: null, reason: `node-pty no está instalado (${errMsg(err).split('\n')[0]}). Ejecuta: npm install node-pty` };
  }
}

interface Terminal {
  info: PtyInfo;
  proc: PtyProcess;
  /** Salida reciente, para quien se conecta tarde. */
  buffer: string;
  clients: Set<{ send: (event: string, data: unknown) => void }>;
  /** Último instante en que el proceso escribió algo (para saber si ya terminó de dibujar su pantalla). */
  lastDataAt: number;
  /** Claude Code ya activó el modo de pegado entre corchetes (`ESC[?2004h`): su campo de texto existe y lee teclas. */
  inputReady: boolean;
  /** Entregas de mensajes en curso, encadenadas para que dos mensajes seguidos no se mezclen. */
  sending: Promise<unknown>;
}

/** Secuencia con la que Claude Code anuncia que su prompt ya acepta texto (modo de pegado entre corchetes). */
const PASTE_MODE_ON = '\x1b[?2004h';

export const BUFFER_MAX = 200_000;
/** Un texto de una sola línea más largo que esto también se entrega como pegado entre corchetes (ver `deliver`). */
const PASTE_ABOVE = 80;
const ENTER_DELAY_MS = 90;
const ENTER_DELAY_MAX_MS = 700;
const MAX_TERMINALS = 8;
const KEEP_EXITED_MS = 10 * 60_000;

export interface PtyOptions {
  spawn: SpawnPty | null;
  disabledReason?: string;
  claudeBin?: string;
  accounts: () => Account[];
  onChange: () => void;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  platform?: NodeJS.Platform;
}

export interface CreateRequest {
  cwd: string;
  account?: string;
  resume?: string;
  /** Lanza `claude --agent <nombre>`. */
  agent?: string;
  cols?: number;
  rows?: number;
}

const clamp = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

export class PtyManager {
  private readonly opts: PtyOptions;
  private readonly terms = new Map<string, Terminal>();

  constructor(opts: PtyOptions) {
    this.opts = opts;
  }

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  status(): PtyStatus {
    const enabled = !!this.opts.spawn && !!this.opts.claudeBin;
    const reason = !this.opts.spawn ? this.opts.disabledReason : !this.opts.claudeBin ? 'no encuentro el ejecutable `claude` en el PATH (o define ATALAYA_CLAUDE_BIN)' : undefined;
    return { enabled, reason, claudeBin: this.opts.claudeBin, terminals: [...this.terms.values()].map((t) => ({ ...t.info })) };
  }

  create(req: CreateRequest): PtyInfo {
    const { spawn, claudeBin } = this.opts;
    if (!spawn) throw new PtyError(503, `terminal apagado: ${this.opts.disabledReason ?? 'node-pty no disponible'}`);
    if (!claudeBin) throw new PtyError(503, 'no encuentro el ejecutable `claude`');
    let isDir = false;
    try {
      isDir = statSync(req.cwd).isDirectory();
    } catch {
      isDir = false;
    }
    if (!req.cwd || !isDir) throw new PtyError(400, `la carpeta no existe: ${req.cwd || '(vacía)'}`);
    if ([...this.terms.values()].filter((t) => t.info.exitedAt === undefined).length >= MAX_TERMINALS) throw new PtyError(429, 'demasiados terminales abiertos');
    if (req.resume !== undefined && !/^[A-Za-z0-9._-]{6,80}$/.test(req.resume)) throw new PtyError(400, 'sessionId inválido');

    const accounts = this.opts.accounts();
    const account = (req.account && accounts.find((a) => a.id === req.account)) || accounts.find((a) => a.isDefault) || accounts[0];
    const env: NodeJS.ProcessEnv = { ...(this.opts.env ?? process.env), TERM: 'xterm-256color', COLORTERM: 'truecolor' };
    if (account && !account.isDefault) env.CLAUDE_CONFIG_DIR = account.dir;
    else delete env.CLAUDE_CONFIG_DIR;

    const cols = clamp(req.cols, 20, 400, 120);
    const rows = clamp(req.rows, 5, 200, 32);
    if (req.agent !== undefined && !/^[a-z][a-z0-9-]{1,40}$/.test(req.agent)) throw new PtyError(400, 'nombre de agente inválido');
    const plan = launchPlan(claudeBin, req.resume ? ['--resume', req.resume] : req.agent ? ['--agent', req.agent] : [], this.opts.platform);
    let proc: PtyProcess;
    try {
      proc = spawn(plan.file, plan.args, { cwd: req.cwd, cols, rows, env });
    } catch (err) {
      throw new PtyError(500, `no pude abrir Claude Code: ${errMsg(err)}`);
    }
    const id = `t${randomBytes(4).toString('hex')}`;
    const info: PtyInfo = { id, pid: proc.pid, cwd: req.cwd, account: account?.id ?? 'default', startedAt: this.now(), cols, rows };
    if (req.resume) info.resumed = req.resume;
    if (req.agent) info.agentName = req.agent;
    const term: Terminal = { info, proc, buffer: '', clients: new Set(), lastDataAt: this.now(), inputReady: false, sending: Promise.resolve() };
    this.terms.set(id, term);
    proc.onData((data) => {
      term.lastDataAt = this.now();
      term.buffer += data;
      if (!term.inputReady && term.buffer.includes(PASTE_MODE_ON)) term.inputReady = true;
      if (term.buffer.length > BUFFER_MAX) term.buffer = term.buffer.slice(term.buffer.length - BUFFER_MAX);
      for (const c of term.clients) c.send('data', data);
    });
    proc.onExit(({ exitCode }) => {
      info.exitedAt = this.now();
      info.exitCode = exitCode;
      for (const c of term.clients) c.send('exit', { code: exitCode });
      this.opts.onChange();
      setTimeout(() => {
        if (this.terms.get(id) === term && term.clients.size === 0) this.terms.delete(id);
      }, KEEP_EXITED_MS).unref();
    });
    log.info(`terminal ${id} abierto en ${req.cwd}${req.resume ? ` (retomando ${req.resume})` : ''}`);
    this.opts.onChange();
    return { ...info };
  }

  private get(id: string): Terminal {
    const t = this.terms.get(id);
    if (!t) throw new PtyError(404, 'terminal desconocido');
    return t;
  }

  /** Conecta un navegador: primero la salida guardada ("reset") y luego lo nuevo. */
  attach(id: string, req: IncomingMessage, res: ServerResponse): void {
    const term = this.get(id);
    const sse = openSse(req, res);
    sse.send('reset', term.buffer);
    if (term.info.exitedAt !== undefined) sse.send('exit', { code: term.info.exitCode ?? 0 });
    const client = { send: sse.send };
    term.clients.add(client);
    req.on('close', () => term.clients.delete(client));
  }

  input(id: string, data: string): void {
    const t = this.get(id);
    if (t.info.exitedAt !== undefined) throw new PtyError(409, 'el terminal ya terminó');
    if (data.length > 100_000) throw new PtyError(413, 'entrada demasiado grande');
    t.proc.write(data);
  }

  /**
   * Entrega un mensaje como si lo teclearas y pulsaras Enter, pero esperando a que Claude Code esté listo.
   *
   * Hace falta porque el registro de sesiones marca `idle` apenas arranca `claude` (≈3 s antes de que su pantalla esté
   * dibujada). Un texto que llega en ese hueco se pierde o se mezcla con el arranque y la terminal se descontrola.
   * "Listo" = ya activó el modo de pegado entre corchetes y lleva `quietMs` sin escribir nada. Con `immediate` (sesión que
   * ya llevaba tiempo abierta) se escribe sin esperar, pero con el mismo tratamiento del texto.
   *
   * Un mensaje de varias líneas se envía como pegado entre corchetes: así cada salto de línea es parte del texto y no
   * un Enter que lo enviaría a medias. El Enter final va aparte, un instante después, porque Claude Code trata el
   * texto que llega de golpe como "pegado" y se tragaría el retorno de carro.
   */
  deliver(id: string, text: string, o: { quietMs?: number; timeoutMs?: number; pollMs?: number; immediate?: boolean } = {}): Promise<void> {
    const t = this.get(id);
    const run = async (): Promise<void> => {
      const quiet = o.quietMs ?? 1500;
      const poll = o.pollMs ?? 150;
      const deadline = this.now() + (o.timeoutMs ?? 45_000);
      for (;;) {
        if (t.info.exitedAt !== undefined) throw new PtyError(409, 'el terminal terminó antes de poder entregar el mensaje');
        // `immediate`: terminal ya en marcha (puede estar trabajando y no callarse nunca): no se espera a que la salida pare.
        if (o.immediate || (t.inputReady && this.now() - t.lastDataAt >= quiet)) break;
        if (this.now() >= deadline) throw new PtyError(504, 'Claude Code no llegó a mostrar su prompt a tiempo');
        await new Promise((r) => setTimeout(r, poll));
      }
      // Fuera cualquier carácter de control (sobre todo ESC): el texto no puede colar teclas ni cerrar el pegado.
      const clean = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim();
      if (!clean) return;
      // Una sola escritura, y entre corchetes si es larga o de varias líneas: ConPTY/node-pty pueden partir una escritura
      // grande en trozos, y Claude Code vería teclas sueltas (con un salto de línea cualquiera = Enter). Con los
      // marcadores de pegado el mensaje llega como una unidad aunque la tubería lo fragmente. Lo corto se escribe tal cual
      // para que un comando como `/clear` siga siendo un comando.
      const paste = clean.includes('\n') || clean.length > PASTE_ABOVE;
      this.input(id, paste ? `\x1b[200~${clean}\x1b[201~` : clean);
      // El Enter espera a que Claude Code termine de procesar el pegado: cuanto más texto, más margen.
      await new Promise((r) => setTimeout(r, ENTER_DELAY_MS + Math.min(ENTER_DELAY_MAX_MS, Math.floor(clean.length / 8))));
      this.input(id, '\r');
    };
    const next = t.sending.then(run, run);
    t.sending = next.catch(() => undefined);
    return next;
  }

  resize(id: string, cols: number, rows: number): void {
    const t = this.get(id);
    if (t.info.exitedAt !== undefined) return;
    const c = clamp(cols, 20, 400, 120);
    const r = clamp(rows, 5, 200, 32);
    try {
      t.proc.resize(c, r);
    } catch {
      // el proceso acaba de salir
      return;
    }
    // Se anota para que la interfaz reproduzca la pantalla con el mismo ancho (si no, las líneas se parten distinto).
    if (t.info.cols !== c || t.info.rows !== r) {
      t.info.cols = c;
      t.info.rows = r;
      this.opts.onChange();
    }
  }

  close(id: string): void {
    const t = this.get(id);
    if (t.info.exitedAt === undefined) {
      try {
        t.proc.kill();
      } catch {
        // ya salió
      }
    }
    this.terms.delete(id);
    this.opts.onChange();
  }

  byAgent(agentId: string): Terminal | undefined {
    for (const t of this.terms.values()) if (t.info.agentId === agentId && t.info.exitedAt === undefined) return t;
    return undefined;
  }

  /**
   * Vincula los terminales con las sesiones que ya aparecen en el registro de Claude Code. Primero por PID
   * (el proceso del terminal es la sesión); si no coincide —por ejemplo porque `claude` es un shim que lanza
   * otro proceso—, por carpeta, cuenta e inicio posterior a la apertura del terminal.
   */
  reconcile(entries: Array<{ account: string; entry: RegistryEntry }>): void {
    const claimed = new Set<string>();
    for (const t of this.terms.values()) if (t.info.agentId) claimed.add(t.info.agentId);
    for (const t of this.terms.values()) {
      if (t.info.exitedAt !== undefined) continue;
      const mine = entries.filter((e) => e.account === t.info.account);
      const idOf = (e: { account: string; entry: RegistryEntry }) => `${e.account}:${e.entry.sessionId}`;
      if (t.info.agentId) {
        // si la sesión ya no existe, se suelta el vínculo
        if (!mine.some((e) => idOf(e) === t.info.agentId)) delete t.info.agentId;
        else continue;
      }
      let match = mine.find((e) => e.entry.pid === t.info.pid && !claimed.has(idOf(e)));
      if (!match) {
        const norm = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase();
        match = mine.find(
          (e) => !claimed.has(idOf(e)) && norm(e.entry.cwd) === norm(t.info.cwd) && (e.entry.startedAt ?? 0) >= t.info.startedAt - 5000,
        );
      }
      if (match) {
        t.info.agentId = idOf(match);
        claimed.add(t.info.agentId);
      }
    }
  }

  ptyIdFor(agentId: string): string | undefined {
    return this.byAgent(agentId)?.info.id;
  }

  dispose(): void {
    for (const t of this.terms.values()) {
      try {
        t.proc.kill();
      } catch {
        // nada
      }
    }
    this.terms.clear();
  }
}
