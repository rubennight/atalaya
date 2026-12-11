// Los «toques» del CEREBRO: qué archivos leen y modifican los agentes, sacados de sus transcripts. Así el cerebro se
// enciende en vivo sin instalar hooks: Claude Code ya anota cada herramienta en el transcript de la sesión.
import { EventEmitter } from 'node:events';
import type { Touch, TouchAction } from '../../shared/types.ts';
import type { Account } from '../config.ts';
import type { World } from '../world.ts';
import { findTranscript } from './history.ts';
import { Tail } from './tail.ts';
import { clean, maskSecrets } from './transcript.ts';

/** Cuánto recuerda el cerebro: lo tocado hace más de 10 minutos ya no late. */
export const WINDOW_MS = 600_000;
/** Tope de toques guardados, para que una sesión muy activa no crezca sin límite. */
export const MAX = 400;
/** Al empezar a seguir un transcript se miran sus últimos bytes, para traer lo que pasó justo antes de abrir. */
const PRIME_BYTES = 200_000;

const ACTIONS: Record<string, TouchAction> = { Read: 'read', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit', Write: 'write' };

/** Los archivos que toca una línea del transcript. Una línea a medias o que no es del asistente no toca nada. */
export function touchesFromLine(line: string, agentId: string, fallbackAt: number): Touch[] {
  let obj: { type?: unknown; timestamp?: unknown; message?: { content?: unknown } };
  try {
    obj = JSON.parse(line);
  } catch {
    return [];
  }
  if (!obj || obj.type !== 'assistant' || !Array.isArray(obj.message?.content)) return [];
  const parsed = typeof obj.timestamp === 'string' ? Date.parse(obj.timestamp) : NaN;
  const at = Number.isFinite(parsed) ? parsed : fallbackAt;
  const out: Touch[] = [];
  for (const b of obj.message.content as Array<{ type?: unknown; name?: unknown; input?: { file_path?: unknown; notebook_path?: unknown } }>) {
    if (!b || b.type !== 'tool_use' || typeof b.name !== 'string') continue;
    const action = ACTIONS[b.name];
    const raw = b.input?.file_path ?? b.input?.notebook_path;
    if (!action || typeof raw !== 'string' || !raw) continue;
    // La ruta viene de un transcript: pasa por la misma limpieza que el resto de su texto.
    out.push({ agentId, action, path: maskSecrets(clean(raw)), at });
  }
  return out;
}

export interface TouchFeedOptions {
  world: World;
  accounts: Account[];
  now?: () => number;
}

/** Sigue los transcripts de las sesiones abiertas y avisa (`'touch'`) de cada archivo que tocan. */
export class TouchFeed extends EventEmitter {
  private readonly opts: TouchFeedOptions;
  private readonly tails = new Map<string, Tail>();
  private buffer: Touch[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(opts: TouchFeedOptions) {
    super();
    this.opts = opts;
  }

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  start(ms = 1000): void {
    this.poll();
    this.timer = setInterval(() => this.poll(), ms);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Lo tocado en los últimos 10 minutos, del más viejo al más nuevo. */
  recent(): Touch[] {
    const since = this.now() - WINDOW_MS;
    return this.buffer.filter((t) => t.at >= since);
  }

  poll(): void {
    const now = this.now();
    const alive = new Set<string>();
    for (const a of this.opts.world.snapshot().agents) {
      if (a.demo) continue;
      alive.add(a.id);
      let tail = this.tails.get(a.id);
      if (!tail) {
        const account = this.opts.accounts.find((x) => x.id === a.account);
        const path = account ? findTranscript(account.dir, a.cwd, a.sessionId) : undefined;
        if (!path) continue;
        tail = new Tail(path);
        tail.prime(PRIME_BYTES);
        this.tails.set(a.id, tail);
      }
      const r = tail.read();
      if (r.reset) {
        // El archivo se reemplazó: se vuelve a empezar por el final, sin repetir toques viejos.
        this.tails.delete(a.id);
        continue;
      }
      for (const l of r.lines) {
        for (const t of touchesFromLine(l.text, a.id, now)) {
          if (t.at < now - WINDOW_MS) continue;
          this.buffer.push(t);
          this.emit('touch', t);
        }
      }
    }
    for (const id of this.tails.keys()) if (!alive.has(id)) this.tails.delete(id);
    const since = now - WINDOW_MS;
    this.buffer = this.buffer.filter((t) => t.at >= since).slice(-MAX);
  }
}
