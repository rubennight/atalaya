// Comunicación con el servidor: snapshot en vivo (SSE), llamadas JSON, diálogo de un agente y terminal.
import type { DialogueEntry, Snapshot, Touch } from '../../shared/types.ts';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? (method === 'POST' ? '{}' : undefined) : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'sin conexión con el servidor de ATALAYA');
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `error ${res.status}`);
  return data as T;
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => call<T>('POST', path, body),
};

/** Sube un archivo (imagen, documento…) y devuelve la ruta de su copia en el equipo, lista para citarla en un mensaje. */
export async function uploadFile(file: File): Promise<{ path: string; name: string; size: number }> {
  let res: Response;
  try {
    res = await fetch(`/api/upload?name=${encodeURIComponent(file.name || 'archivo')}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
  } catch {
    throw new ApiError(0, 'sin conexión con el servidor de ATALAYA');
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; path?: string; name?: string; size?: number };
  if (!res.ok || !data.path) throw new ApiError(res.status, data.error ?? `error ${res.status}`);
  return { path: data.path, name: data.name ?? file.name, size: data.size ?? file.size };
}

export type LinkState = 'connecting' | 'online' | 'offline';

/** Mantiene el último snapshot y avisa a quien escucha. EventSource reconecta solo. */
export class Store {
  snapshot: Snapshot | null = null;
  link: LinkState = 'connecting';
  private readonly listeners = new Set<(s: Snapshot | null, link: LinkState) => void>();
  private source: EventSource | undefined;

  on(cb: (s: Snapshot | null, link: LinkState) => void): void {
    this.listeners.add(cb);
  }

  private emit(): void {
    for (const cb of this.listeners) cb(this.snapshot, this.link);
  }

  connect(): void {
    this.source?.close();
    const es = new EventSource('/api/stream');
    this.source = es;
    es.addEventListener('snapshot', (ev) => {
      try {
        this.snapshot = JSON.parse((ev as MessageEvent<string>).data) as Snapshot;
        this.link = 'online';
        this.emit();
      } catch {
        // snapshot dañado: se espera el siguiente
      }
    });
    es.onerror = () => {
      this.link = es.readyState === EventSource.CLOSED ? 'offline' : 'connecting';
      this.emit();
    };
  }
}

export interface DialogueHandlers {
  init(entries: DialogueEntry[], truncated: boolean): void;
  append(entries: DialogueEntry[]): void;
}

/** Sigue la conversación de un agente. Devuelve la función que la cierra. */
export function openDialogue(agentId: string, h: DialogueHandlers): () => void {
  const es = new EventSource(`/api/agents/${encodeURIComponent(agentId)}/dialogue`);
  es.addEventListener('init', (ev) => {
    const d = JSON.parse((ev as MessageEvent<string>).data) as { entries: DialogueEntry[]; truncated: boolean };
    h.init(d.entries, d.truncated);
  });
  es.addEventListener('append', (ev) => {
    const d = JSON.parse((ev as MessageEvent<string>).data) as { entries: DialogueEntry[] };
    h.append(d.entries);
  });
  return () => es.close();
}

export interface PtyHandlers {
  reset(data: string): void;
  data(data: string): void;
  exit(code: number): void;
}

export function openPty(ptyId: string, h: PtyHandlers): () => void {
  const es = new EventSource(`/api/pty/${encodeURIComponent(ptyId)}/stream`);
  es.addEventListener('reset', (ev) => h.reset(JSON.parse((ev as MessageEvent<string>).data) as string));
  es.addEventListener('data', (ev) => h.data(JSON.parse((ev as MessageEvent<string>).data) as string));
  es.addEventListener('exit', (ev) => h.exit((JSON.parse((ev as MessageEvent<string>).data) as { code: number }).code));
  return () => es.close();
}

export interface BrainStreamHandlers {
  init(touches: Touch[]): void;
  touch(t: Touch): void;
}

/** Sigue los archivos que tocan los agentes (CEREBRO). Devuelve la función que lo cierra. */
export function openBrainStream(h: BrainStreamHandlers): () => void {
  const es = new EventSource('/api/brain/stream');
  es.addEventListener('init', (ev) => {
    try {
      h.init((JSON.parse((ev as MessageEvent<string>).data) as { touches: Touch[] }).touches);
    } catch {
      // dato dañado: se espera el siguiente
    }
  });
  es.addEventListener('touch', (ev) => {
    try {
      h.touch(JSON.parse((ev as MessageEvent<string>).data) as Touch);
    } catch {
      // dato dañado: se ignora
    }
  });
  return () => es.close();
}
