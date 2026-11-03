// El "mundo": junta las sesiones abiertas de todas las cuentas, las agrupa por carpeta (proyecto),
// les pone alias y publica un snapshot cada vez que algo cambia.
import { EventEmitter } from 'node:events';
import type { AccountInfo, AgentInfo, LocationInfo, Snapshot } from '../shared/types.ts';
import { baseName, hash32, pickCallsign } from '../shared/names.ts';
import type { Config } from './config.ts';
import { readRegistry, registryStatus, type RegistryEntry } from './claude/registry.ts';
import type { PtyManager } from './pty.ts';
import type { Demo } from './demo.ts';

export const VERSION = '0.1.0';

/** Clave estable de una carpeta: sin barra final, y sin distinguir mayúsculas en rutas de Windows. */
export function locationKey(cwd: string): string {
  const t = cwd.replace(/[\\/]+$/, '') || cwd;
  return /^[a-zA-Z]:|\\/.test(t) ? t.replace(/\//g, '\\').toLowerCase() : t;
}

export interface WorldOptions {
  config: Config;
  ptys: PtyManager;
  demo?: Demo;
  readRegistry?: typeof readRegistry;
}

export class World extends EventEmitter {
  private readonly opts: WorldOptions;
  private readonly names = new Map<string, string>();
  private timer: NodeJS.Timeout | undefined;
  private last = '';
  private snap: Snapshot;
  private lastEntries: Array<{ account: string; entry: RegistryEntry }> = [];

  constructor(opts: WorldOptions) {
    super();
    this.opts = opts;
    this.snap = this.build();
  }

  start(intervalMs = 1000): void {
    this.poll();
    this.timer = setInterval(() => this.poll(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  snapshot(): Snapshot {
    return this.snap;
  }

  agent(id: string): AgentInfo | undefined {
    return this.snap.agents.find((a) => a.id === id);
  }

  /** Fuerza una relectura (p. ej. tras abrir un terminal) y avisa si algo cambió. */
  poll(): void {
    this.snap = this.build();
    const key = JSON.stringify({ ...this.snap, at: 0 });
    if (key !== this.last) {
      this.last = key;
      this.emit('change', this.snap);
    }
  }

  /** Entradas del registro de la última lectura (para vincular terminales y para "asumir"). */
  entries(): Array<{ account: string; entry: RegistryEntry }> {
    return this.lastEntries;
  }

  private build(): Snapshot {
    const { config, ptys, demo } = this.opts;
    const read = this.opts.readRegistry ?? readRegistry;
    const accounts: AccountInfo[] = [];
    const raw: Array<{ account: string; entry: RegistryEntry }> = [];
    for (const acc of config.accounts) {
      const r = read(acc.dir);
      accounts.push({ id: acc.id, dir: acc.dir, ok: r.ok, error: r.error });
      for (const entry of r.entries) raw.push({ account: acc.id, entry });
    }
    this.lastEntries = raw;
    ptys.reconcile(raw);

    const items: Array<Omit<AgentInfo, 'location' | 'name' | 'seed'>> = raw.map(({ account, entry }) => ({
      id: `${account}:${entry.sessionId}`,
      sessionId: entry.sessionId,
      account,
      pid: entry.pid,
      cwd: entry.cwd,
      status: registryStatus(entry),
      waitingFor: entry.status === 'waiting' ? entry.waitingFor : undefined,
      title: entry.name,
      role: entry.agent,
      startedAt: entry.startedAt,
      updatedAt: entry.updatedAt ?? entry.startedAt ?? 0,
      version: entry.version,
      ptyId: ptys.ptyIdFor(`${account}:${entry.sessionId}`),
    }));
    if (demo) items.push(...demo.agents());
    items.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0) || a.id.localeCompare(b.id));

    // Alias estables: cada sesión conserva el suyo mientras viva.
    const alive = new Set(items.map((i) => i.id));
    for (const id of [...this.names.keys()]) if (!alive.has(id)) this.names.delete(id);
    const agents: AgentInfo[] = [];
    const locs = new Map<string, LocationInfo>();
    for (const it of items) {
      const seed = hash32(it.sessionId);
      let name = this.names.get(it.id);
      if (!name) {
        name = pickCallsign(seed, new Set(this.names.values()));
        this.names.set(it.id, name);
      }
      const key = locationKey(it.cwd);
      let loc = locs.get(key);
      if (!loc) {
        const id = `l${hash32(key).toString(36)}`;
        loc = { id, cwd: it.cwd, name: baseName(it.cwd), seed: hash32(key), agents: [] };
        locs.set(key, loc);
      }
      loc.agents.push(it.id);
      agents.push({ ...it, location: loc.id, name, seed });
    }
    return {
      at: Date.now(),
      version: VERSION,
      demo: !!demo,
      locations: [...locs.values()].sort((a, b) => a.name.localeCompare(b.name)),
      agents,
      accounts,
      pty: ptys.status(),
    };
  }
}
