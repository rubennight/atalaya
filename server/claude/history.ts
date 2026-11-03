// Historial: conversaciones recientes de Claude Code (los .jsonl de <config>/projects/*), para poder retomarlas.
import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Account } from '../config.ts';
import type { HistoryItem } from '../../shared/types.ts';
import { parseTranscriptLine } from './transcript.ts';

const HEAD_BYTES = 128 * 1024;

function readHead(path: string, bytes: number): string {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return '';
  }
  try {
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n).toString('utf8');
  } catch {
    return '';
  } finally {
    closeSync(fd);
  }
}

/** Saca `cwd` y el primer prompt de las primeras líneas de un transcript. */
export function summarizeHead(head: string): { cwd?: string; title?: string } {
  let cwd: string | undefined;
  let title: string | undefined;
  const lines = head.split('\n');
  // Si el texto se cortó por el límite de lectura, la última línea está incompleta y se ignora.
  const complete = head.length >= HEAD_BYTES ? lines.length - 1 : lines.length;
  for (let i = 0; i < complete; i++) {
    const line = lines[i];
    if (!line) continue;
    try {
      const j = JSON.parse(line) as Record<string, unknown>;
      if (!cwd && typeof j.cwd === 'string' && j.cwd) cwd = j.cwd;
    } catch {
      continue;
    }
    if (!title) {
      const e = parseTranscriptLine(line, i).find((x) => x.kind === 'user');
      if (e) title = e.text.replace(/\s+/g, ' ').slice(0, 90);
    }
    if (cwd && title) break;
  }
  return { cwd, title };
}

export function listRecentSessions(accounts: Account[], opts: { days?: number; limit?: number; now?: number; exclude?: Set<string> } = {}): HistoryItem[] {
  const now = opts.now ?? Date.now();
  const cutoff = now - (opts.days ?? 14) * 86_400_000;
  const found: Array<{ account: string; path: string; sessionId: string; mtime: number }> = [];
  for (const acc of accounts) {
    const root = join(acc.dir, 'projects');
    let projects: string[];
    try {
      projects = readdirSync(root);
    } catch {
      continue;
    }
    for (const p of projects) {
      let files: string[];
      try {
        files = readdirSync(join(root, p));
      } catch {
        continue;
      }
      for (const f of files) {
        if (!f.endsWith('.jsonl')) continue;
        const path = join(root, p, f);
        try {
          const st = statSync(path);
          if (st.isFile() && st.mtimeMs >= cutoff) found.push({ account: acc.id, path, sessionId: f.slice(0, -6), mtime: st.mtimeMs });
        } catch {
          // desapareció entre el listado y el stat
        }
      }
    }
  }
  found.sort((a, b) => b.mtime - a.mtime);
  const out: HistoryItem[] = [];
  for (const f of found) {
    if (out.length >= (opts.limit ?? 40)) break;
    if (opts.exclude?.has(`${f.account}:${f.sessionId}`)) continue;
    const { cwd, title } = summarizeHead(readHead(f.path, HEAD_BYTES));
    if (!cwd) continue;
    out.push({ sessionId: f.sessionId, account: f.account, cwd, title: title ?? '(sin título)', updatedAt: f.mtime });
  }
  return out;
}

/** Ruta del transcript de una sesión: primero por el nombre codificado del cwd; si no, buscando en todos los proyectos. */
export function findTranscript(configDir: string, cwd: string, sessionId: string): string | undefined {
  const root = join(configDir, 'projects');
  const direct = join(root, encodeCwd(cwd), `${sessionId}.jsonl`);
  try {
    if (statSync(direct).isFile()) return direct;
  } catch {
    // probamos con el barrido
  }
  try {
    for (const p of readdirSync(root)) {
      const f = join(root, p, `${sessionId}.jsonl`);
      try {
        if (statSync(f).isFile()) return f;
      } catch {
        // siguiente carpeta
      }
    }
  } catch {
    // sin projects/
  }
  return undefined;
}

/** Claude Code nombra la carpeta del proyecto reemplazando todo lo que no es alfanumérico por "-". */
export function encodeCwd(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}
