// Servidor HTTP sin dependencias: API JSON + SSE, y los archivos de la interfaz.
// La interfaz está escrita en TypeScript y NO se compila: al pedirse un `.ts`, se le borran los tipos al vuelo
// (node:module → stripTypeScriptTypes) y se entrega como JavaScript. Así `npm start` basta, sin bundler.
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import type { Config } from './config.ts';
import type { World } from './world.ts';
import type { PtyManager } from './pty.ts';
import { PtyError } from './pty.ts';
import type { Demo } from './demo.ts';
import { demoBrain, demoTouches } from './demo.ts';
import type { TouchFeed } from './claude/touches.ts';
import { readNote, scanMemory } from './claude/memory.ts';
import type { BrainMemory, Touch } from '../shared/types.ts';
import { KillError, killSession } from './kill.ts';
import { findTranscript, listRecentSessions } from './claude/history.ts';
import { AgentDefError, createAgentDef, listAgentDefs } from './claude/agents.ts';
import { listCustomCommands } from './claude/commands.ts';
import { MAX_UPLOAD, UploadError, saveUpload } from './uploads.ts';
import { streamDialogue } from './dialogue.ts';
import { openSse } from './sse.ts';
import { errMsg, log } from './log.ts';
import { VERSION } from './world.ts';

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface AppDeps {
  config: Config;
  world: World;
  ptys: PtyManager;
  demo?: Demo;
  /** Archivos que tocan los agentes (CEREBRO). */
  touches: TouchFeed;
}

// ------------------------------------------------------------------ protección de la frontera

/** Contra DNS-rebinding: solo nombres locales, IPs literales o los que el usuario permitió. */
export function hostAllowed(hostHeader: string | undefined, allowed: string[] = []): boolean {
  if (!hostHeader) return false;
  const h = hostHeader.trim().toLowerCase();
  const name = h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : h.replace(/:\d+$/, '');
  if (name === 'localhost' || name.endsWith('.localhost')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name) || /^\[[0-9a-f:.]+\]$/.test(name)) return true;
  return allowed.includes(name) || allowed.includes(h);
}

export function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
  return a === '::1' || a.startsWith('127.');
}

/** Pasa una IPv4 (también `::ffff:a.b.c.d`) a entero; undefined si no es IPv4. */
function ipv4ToInt(addr: string): number | undefined {
  const a = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (!m) return undefined;
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n > 255)) return undefined;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/**
 * ¿La dirección cae en alguna de las redes (`a.b.c.d` o `a.b.c.d/n`) que el usuario declaró de confianza?
 * Existe solo para Docker: allí el navegador del anfitrión no llega por loopback sino desde la puerta de enlace de la red
 * del contenedor. Una entrada mal escrita no concede nada (mejor un 403 que abrir la puerta por error).
 */
export function inTrustedNets(addr: string | undefined, nets: string[] = []): boolean {
  if (!addr || !nets.length) return false;
  const ip = ipv4ToInt(addr);
  if (ip === undefined) return false;
  return nets.some((net) => {
    const [base, bitsRaw] = net.split('/');
    const b = ipv4ToInt(base?.trim() ?? '');
    const bits = bitsRaw === undefined ? 32 : Number(bitsRaw);
    if (b === undefined || !Number.isInteger(bits) || bits < 8 || bits > 32) return false;
    const mask = bits === 32 ? 0xffffffff : (~(0xffffffff >>> bits)) >>> 0;
    return ((ip & mask) >>> 0) === ((b & mask) >>> 0);
  });
}

/** Origin/Sec-Fetch-Site: rechaza pedidos disparados por otros sitios (CSRF). */
export function sameOrigin(req: IncomingMessage): boolean {
  const host = String(req.headers.host ?? '').toLowerCase();
  const origin = req.headers.origin;
  if (typeof origin === 'string') {
    try {
      if (new URL(origin).host.toLowerCase() !== host) return false;
    } catch {
      return false;
    }
  }
  const site = req.headers['sec-fetch-site'];
  return site !== 'cross-site' && site !== 'same-site';
}

// ------------------------------------------------------------------ utilidades de respuesta

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  res.end(text);
}

async function readJson(req: IncomingMessage, max = 256 * 1024): Promise<Record<string, unknown>> {
  const type = String(req.headers['content-type'] ?? '');
  if (!/^application\/json\b/i.test(type)) throw new HttpError(415, 'se espera application/json');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new HttpError(413, 'cuerpo demasiado grande');
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // cae al error de abajo
  }
  throw new HttpError(400, 'JSON inválido');
}

/** Cuerpo binario (subidas). Se corta en cuanto supera `max`, sin acumularlo en memoria. */
async function readRaw(req: IncomingMessage, max: number): Promise<Buffer> {
  if (!/^application\/octet-stream(?:;|$)/i.test(String(req.headers['content-type'] ?? ''))) throw new HttpError(415, 'se espera application/octet-stream');
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > max) throw new HttpError(413, 'cuerpo demasiado grande');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new HttpError(413, 'cuerpo demasiado grande');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

// ------------------------------------------------------------------ archivos estáticos

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json',
};

// Las tipografías de la interfaz (las mismas que usa chinesemarxism.org) salen de node_modules; nada más se sirve de ahí.
const FONT_PACKAGES = new Set(['archivo', 'ibm-plex-mono', 'ibm-plex-sans-condensed', 'ibm-plex-serif', 'noto-serif-sc']);

// frame-ancestors: solo un webview de VS Code (esquema vscode-webview:) puede incrustar la consola; ninguna web.
export const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; script-src 'self'; frame-ancestors vscode-webview:; base-uri 'none'";

/** Une `base` y `rel` sin permitir salir de `base`. */
export function safeJoin(base: string, rel: string): string | undefined {
  if (rel.includes('\0')) return undefined;
  const full = normalize(join(base, rel));
  return full === base || full.startsWith(base + sep) ? full : undefined;
}

const tsCache = new Map<string, { mtime: number; code: string }>();

function serveFile(res: ServerResponse, file: string, opts: { html?: boolean; cache?: string } = {}): void {
  let st;
  try {
    st = statSync(file);
    if (!st.isFile()) throw new Error('no es archivo');
  } catch {
    throw new HttpError(404, 'no encontrado');
  }
  const ext = extname(file).toLowerCase();
  const headers: Record<string, string> = {
    'Cache-Control': opts.cache ?? 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  if (ext === '.ts') {
    let hit = tsCache.get(file);
    if (!hit || hit.mtime !== st.mtimeMs) {
      try {
        hit = { mtime: st.mtimeMs, code: stripTypeScriptTypes(readFileSync(file, 'utf8')) };
      } catch (err) {
        log.error(`no pude quitar los tipos de ${file}: ${errMsg(err)}`);
        throw new HttpError(500, `error en ${file}: ${errMsg(err)}`);
      }
      tsCache.set(file, hit);
    }
    res.writeHead(200, { ...headers, 'Content-Type': MIME['.js'] });
    res.end(hit.code);
    return;
  }
  headers['Content-Type'] = MIME[ext] ?? 'application/octet-stream';
  headers['Content-Length'] = String(st.size);
  if (opts.html) headers['Content-Security-Policy'] = CSP;
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
}

/** Resuelve la URL a un archivo del proyecto (o undefined si no es una ruta estática conocida). */
export function resolveStatic(root: string, path: string): { file: string; html?: boolean; cache?: string } | undefined {
  const client = join(root, 'client');
  const nm = join(root, 'node_modules');
  if (path === '/' || path === '/index.html') return { file: join(client, 'index.html'), html: true };
  if (path === '/style.css') return { file: join(client, 'style.css') };
  if (path.startsWith('/src/')) {
    const f = safeJoin(join(client, 'src'), path.slice(5));
    return f ? { file: f } : undefined;
  }
  if (path.startsWith('/assets/')) {
    const f = safeJoin(join(client, 'assets'), path.slice(8));
    return f ? { file: f } : undefined;
  }
  if (path.startsWith('/shared/')) {
    const f = safeJoin(join(root, 'shared'), path.slice(8));
    return f ? { file: f } : undefined;
  }
  const vendor: Record<string, string> = {
    '/vendor/xterm/xterm.js': join(nm, '@xterm', 'xterm', 'lib', 'xterm.js'),
    '/vendor/xterm/xterm.css': join(nm, '@xterm', 'xterm', 'css', 'xterm.css'),
    '/vendor/xterm/addon-fit.js': join(nm, '@xterm', 'addon-fit', 'lib', 'addon-fit.js'),
  };
  if (vendor[path]) return { file: vendor[path], cache: 'max-age=3600' };
  const font = /^\/vendor\/fonts\/([a-z0-9-]+)\/(.+)$/.exec(path);
  if (font && FONT_PACKAGES.has(font[1])) {
    const f = safeJoin(join(nm, '@fontsource', font[1]), font[2]);
    return f ? { file: f, cache: 'max-age=86400' } : undefined;
  }
  return undefined;
}

// ------------------------------------------------------------------ la aplicación

export function createApp(deps: AppDeps): (req: IncomingMessage, res: ServerResponse) => void {
  const { config, world, ptys, demo, touches } = deps;

  /** Carpetas que ATALAYA conoce: las abiertas y las de las conversaciones recientes (para nombrar la memoria). */
  const knownCwds = () => [...world.snapshot().locations.map((l) => l.cwd), ...listRecentSessions(config.accounts, { limit: 40 }).map((h) => h.cwd)];
  // Recorrer la memoria toca el disco: se guarda unos segundos para que los clics seguidos no la relean.
  let brainCache: { at: number; memory: BrainMemory } | undefined;
  const brain = (): BrainMemory => {
    if (demo) return demoBrain();
    if (!brainCache || Date.now() - brainCache.at > 5000) brainCache = { at: Date.now(), memory: scanMemory(config.accounts, knownCwds()) };
    return brainCache.memory;
  };
  // Si un agente acaba de escribir en la memoria, la caché ya no vale: la ventana pide la memoria justo después.
  const isMemoryPath = (p: string) => /[\\/]memory[\\/][^\\/]+\.md$/i.test(p) || /(^|[\\/])claude\.md$/i.test(p);
  touches.on('touch', (t: Touch) => {
    if (t.action !== 'read' && isMemoryPath(t.path)) brainCache = undefined;
  });

  /** Rutas que muestran conversaciones o controlan terminales: solo desde esta máquina. */
  const requireLocal = (req: IncomingMessage) => {
    const addr = req.socket.remoteAddress;
    if (!isLoopbackAddress(addr) && !inTrustedNets(addr, config.trustedNets)) throw new HttpError(403, 'solo se puede usar desde este mismo equipo');
    if (!sameOrigin(req)) throw new HttpError(403, 'origen no permitido');
  };

  const agentOr404 = (rawId: string) => {
    let id: string;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      throw new HttpError(400, 'id inválido');
    }
    const a = world.agent(id);
    if (!a) throw new HttpError(404, 'agente no encontrado (¿ya cerró?)');
    return a;
  };

  async function takeover(rawId: string) {
    const a = agentOr404(rawId);
    if (a.demo) throw new HttpError(400, 'los agentes de la demo no se pueden controlar');
    if (a.ptyId) return ptys.status().terminals.find((t) => t.id === a.ptyId)!;
    if (!ptys.status().enabled) throw new HttpError(503, ptys.status().reason ?? 'terminal apagado');
    // Una sesión que aún no recibió ningún mensaje no tiene transcript y `--resume` fallaría: en ese caso se
    // abre una sesión nueva en la misma carpeta.
    const account = config.accounts.find((x) => x.id === a.account);
    const hasConversation = !!account && !!findTranscript(account.dir, a.cwd, a.sessionId);
    await killSession(a.pid);
    // Se espera un instante a que Claude Code suelte la sesión antes de retomarla.
    await new Promise((r) => setTimeout(r, 400));
    return ptys.create({ cwd: a.cwd, account: a.account, resume: hasConversation ? a.sessionId : undefined });
  }

  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (path === '/api/health') {
      return sendJson(res, 200, { app: 'atalaya', ok: true, version: VERSION, demo: !!demo, pty: ptys.status(), accounts: world.snapshot().accounts });
    }
    if (path === '/api/snapshot') return sendJson(res, 200, world.snapshot());
    if (path === '/api/stream') {
      const sse = openSse(req, res);
      sse.send('snapshot', world.snapshot());
      const on = (s: unknown) => sse.send('snapshot', s);
      world.on('change', on);
      req.on('close', () => world.off('change', on));
      return;
    }

    // Todo lo de abajo muestra conversaciones o abre terminales.
    requireLocal(req);
    if (method !== 'GET' && method !== 'POST') throw new HttpError(405, 'método no permitido');

    // CEREBRO: la memoria de Claude Code, el texto de una nota (por id, nunca por ruta) y los archivos que tocan los agentes.
    if (path === '/api/brain' && method === 'GET') return sendJson(res, 200, brain());
    if (path === '/api/brain/note' && method === 'GET') {
      const id = url.searchParams.get('id') ?? '';
      if (demo) {
        const n = demoBrain().notes.find((x) => x.id === id);
        if (!n) throw new HttpError(404, 'nota no encontrada');
        return sendJson(res, 200, { id: n.id, path: n.path, text: `# ${n.name}\n\n${n.description || '(sin descripción)'}\n\nNota de **demostración**: con \`npm start\` verás tu memoria real.` });
      }
      const note = readNote(config.accounts, knownCwds(), id);
      if (!note) throw new HttpError(404, 'nota no encontrada');
      return sendJson(res, 200, note);
    }
    if (path === '/api/brain/stream' && method === 'GET') {
      const sse = openSse(req, res);
      if (demo) {
        const ids = () => world.snapshot().agents.filter((a) => a.demo).map((a) => a.id);
        sse.send('init', { touches: demoTouches(ids(), Date.now()) });
        const timer = setInterval(() => {
          const t = demoTouches(ids(), Date.now()).pop();
          if (t) sse.send('touch', t);
        }, 4000);
        req.on('close', () => clearInterval(timer));
        return;
      }
      sse.send('init', { touches: touches.recent() });
      const on = (t: Touch) => sse.send('touch', t);
      touches.on('touch', on);
      req.on('close', () => touches.off('touch', on));
      return;
    }

    // Adjuntos: guarda una copia y devuelve su ruta para citarla en el mensaje (`@ruta`).
    if (path === '/api/upload' && method === 'POST') {
      const data = await readRaw(req, MAX_UPLOAD);
      return sendJson(res, 201, saveUpload(url.searchParams.get('name') ?? 'archivo', data));
    }

    let m = /^\/api\/agents\/([^/]+)\/commands$/.exec(path);
    if (m && method === 'GET') {
      const a = agentOr404(m[1]);
      const account = config.accounts.find((x) => x.id === a.account);
      return sendJson(res, 200, { items: a.demo || !account ? [] : listCustomCommands(account.dir, a.cwd) });
    }

    m = /^\/api\/agents\/([^/]+)\/dialogue$/.exec(path);
    if (m && method === 'GET') {
      const a = agentOr404(m[1]);
      const account = config.accounts.find((x) => x.id === a.account);
      if (!streamDialogue(req, res, a, account, demo)) throw new HttpError(429, 'demasiadas conversaciones abiertas a la vez');
      return;
    }
    if (path === '/api/history' && method === 'GET') {
      const open = new Set(world.snapshot().agents.map((a) => a.id));
      return sendJson(res, 200, { items: listRecentSessions(config.accounts, { exclude: open }) });
    }
    if (path === '/api/agent-defs' && method === 'GET') {
      const cwds = [...world.snapshot().locations.map((l) => l.cwd), ...listRecentSessions(config.accounts, { limit: 40 }).map((h) => h.cwd)];
      return sendJson(res, 200, { items: listAgentDefs(config.accounts, cwds) });
    }
    if (path === '/api/agent-defs' && method === 'POST') {
      // Instrucciones de hasta 200 000 caracteres (hasta 3 bytes cada uno en chino + escapes JSON): el tope por defecto se quedaría corto.
      const b = await readJson(req, 2 * 1024 * 1024);
      const def = createAgentDef(config.accounts, {
        name: typeof b.name === 'string' ? b.name : '',
        description: typeof b.description === 'string' ? b.description : '',
        prompt: typeof b.prompt === 'string' ? b.prompt : '',
        scope: b.scope === 'project' ? 'project' : b.scope === 'user' ? 'user' : ('' as 'user'),
        account: typeof b.account === 'string' ? b.account : undefined,
        cwd: typeof b.cwd === 'string' ? b.cwd : undefined,
        model: typeof b.model === 'string' && b.model ? b.model : undefined,
        tools: Array.isArray(b.tools) ? b.tools.filter((t): t is string => typeof t === 'string') : undefined,
      });
      return sendJson(res, 201, def);
    }
    if (path === '/api/pty' && method === 'GET') return sendJson(res, 200, ptys.status());
    if (path === '/api/pty' && method === 'POST') {
      const b = await readJson(req);
      const info = ptys.create({
        cwd: typeof b.cwd === 'string' ? b.cwd : '',
        account: typeof b.account === 'string' ? b.account : undefined,
        resume: typeof b.resume === 'string' ? b.resume : undefined,
        agent: typeof b.agent === 'string' ? b.agent : undefined,
        cols: typeof b.cols === 'number' ? b.cols : undefined,
        rows: typeof b.rows === 'number' ? b.rows : undefined,
      });
      world.poll();
      return sendJson(res, 201, info);
    }
    m = /^\/api\/pty\/([A-Za-z0-9]+)\/(stream|input|send|resize|close)$/.exec(path);
    if (m) {
      const [, id, action] = m;
      if (action === 'stream') {
        if (method !== 'GET') throw new HttpError(405, 'método no permitido');
        return ptys.attach(id, req, res);
      }
      if (method !== 'POST') throw new HttpError(405, 'método no permitido');
      const b = await readJson(req);
      if (action === 'input') ptys.input(id, typeof b.data === 'string' ? b.data : '');
      else if (action === 'send') await ptys.deliver(id, typeof b.text === 'string' ? b.text : '', { immediate: b.immediate === true });
      else if (action === 'resize') ptys.resize(id, Number(b.cols), Number(b.rows));
      else ptys.close(id);
      return sendJson(res, 200, { ok: true });
    }
    m = /^\/api\/agents\/([^/]+)\/(takeover|stop)$/.exec(path);
    if (m && method === 'POST') {
      await readJson(req);
      if (m[2] === 'takeover') {
        const info = await takeover(m[1]);
        world.poll();
        return sendJson(res, 200, info);
      }
      const a = agentOr404(m[1]);
      if (a.demo) throw new HttpError(400, 'los agentes de la demo no se pueden controlar');
      if (a.ptyId) ptys.close(a.ptyId);
      else await killSession(a.pid);
      world.poll();
      return sendJson(res, 200, { ok: true });
    }
    void url;
    throw new HttpError(404, 'ruta desconocida');
  }

  return (req, res) => {
    const fail = (err: unknown) => {
      if (res.headersSent) return void res.destroy();
      if (err instanceof HttpError || err instanceof PtyError || err instanceof KillError || err instanceof AgentDefError || err instanceof UploadError) return sendJson(res, err.status, { error: err.message });
      log.error(errMsg(err));
      sendJson(res, 500, { error: 'error interno' });
    };
    try {
      if (!hostAllowed(req.headers.host, config.allowedHosts)) throw new HttpError(403, 'Host no permitido');
      let path: string;
      try {
        path = decodeURIComponent((req.url ?? '/').split('?')[0]);
      } catch {
        throw new HttpError(400, 'URL inválida');
      }
      if (path.startsWith('/api/')) {
        if (req.method === 'POST' && !sameOrigin(req)) throw new HttpError(403, 'origen no permitido');
        void api(req, res, path).catch(fail);
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'método no permitido');
      const target = resolveStatic(config.root, path);
      if (!target) throw new HttpError(404, 'no encontrado');
      serveFile(res, target.file, target);
    } catch (err) {
      fail(err);
    }
  };
}
