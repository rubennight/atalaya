// Registro de sesiones ABIERTAS de Claude Code: <config>/sessions/<pid>.json.
// El archivo existe mientras el proceso vive; si el proceso muere sin limpiar, puede sobrar, así que
// además comprobamos que el PID siga vivo.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentStatus } from '../../shared/types.ts';

export interface RegistryEntry {
  pid: number;
  sessionId: string;
  cwd: string;
  startedAt?: number;
  version?: string;
  kind?: string;
  name?: string;
  /** 'busy' | 'idle' | 'waiting' | 'shell' (versiones viejas no lo traen). */
  status?: string;
  waitingFor?: string;
  agent?: string;
  updatedAt?: number;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Valida el JSON de un registro. Si falta pid, sessionId o cwd, devuelve undefined. */
export function parseRegistryEntry(raw: string): RegistryEntry | undefined {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!j || typeof j !== 'object') return undefined;
  const pid = num(j.pid);
  const sessionId = str(j.sessionId);
  const cwd = str(j.cwd);
  if (pid === undefined || !sessionId || !cwd) return undefined;
  const e: RegistryEntry = { pid, sessionId, cwd };
  const opt: Array<[keyof RegistryEntry, unknown]> = [
    ['startedAt', num(j.startedAt)],
    ['version', str(j.version)],
    ['kind', str(j.kind)],
    ['name', str(j.name)],
    ['status', str(j.status)],
    ['waitingFor', str(j.waitingFor)],
    ['agent', str(j.agent)],
    ['updatedAt', num(j.updatedAt)],
  ];
  for (const [k, v] of opt) if (v !== undefined) (e as unknown as Record<string, unknown>)[k] = v;
  return e;
}

/** Estado del registro → estado del personaje. Lo desconocido se trata como "idle". */
export function registryStatus(e: RegistryEntry): AgentStatus {
  switch (e.status) {
    case 'busy':
      return 'working';
    case 'waiting':
      return 'waiting';
    case 'shell':
      return 'shell';
    default:
      return 'idle';
  }
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: existe pero no es nuestro.
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export interface RegistryPoll {
  entries: RegistryEntry[];
  ok: boolean;
  error?: string;
}

export function readRegistry(configDir: string, isAlive: (pid: number) => boolean = pidAlive): RegistryPoll {
  const dir = join(configDir, 'sessions');
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return { entries: [], ok: false, error: code === 'ENOENT' ? 'sin carpeta sessions/ (aún no hay sesiones)' : `sessions/ ilegible (${code ?? 'error'})` };
  }
  const entries: RegistryEntry[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    let raw: string;
    try {
      raw = readFileSync(join(dir, name), 'utf8');
    } catch {
      continue;
    }
    const e = parseRegistryEntry(raw);
    if (e && isAlive(e.pid)) entries.push(e);
  }
  return { entries, ok: true };
}
