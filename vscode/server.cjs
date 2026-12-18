// @ts-check
// Ciclo de vida del servidor de ATALAYA visto desde la extensión. El servidor no puede correr dentro del host de
// extensiones (otro Node, sin --experimental-strip-types y con node-pty compilado para el Node del sistema), así que
// se lanza aparte con el `node` de la persona. Si ya hay un ATALAYA escuchando, se reutiliza y no se toca al salir.
'use strict';
const { spawn, execFile } = require('node:child_process');
const { isAtalayaHealth, nodeVersionOk } = require('./logic.cjs');

/** @typedef {{ port: number; nodePath: string; demo: boolean; root: string }} ServerConfig */
/** @typedef {{ appendLine(s: string): void; append(s: string): void }} Output */

class ServerError extends Error {
  /** @param {string} message @param {boolean} [settings] si conviene ofrecer el botón de ajustes */
  constructor(message, settings = false) {
    super(message);
    this.settings = settings;
  }
}

/** @type {import('node:child_process').ChildProcessWithoutNullStreams | undefined} */
let child;

/**
 * @param {number} port
 * @returns {Promise<'atalaya' | 'other' | 'none'>}
 */
async function probe(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    const body = await r.json().catch(() => undefined);
    return isAtalayaHealth(body) ? 'atalaya' : 'other';
  } catch (err) {
    // Sin respuesta HTTP: o no hay nada en el puerto, o hay algo que no habla HTTP.
    const code = /** @type {{ cause?: { code?: string } }} */ (err).cause?.code;
    return code === 'ECONNREFUSED' || !code ? 'none' : 'other';
  }
}

/**
 * @param {string} nodePath
 * @returns {Promise<string>}
 */
function nodeVersion(nodePath) {
  return new Promise((resolve, reject) =>
    execFile(nodePath, ['--version'], { timeout: 5000, windowsHide: true }, (err, out) => (err ? reject(err) : resolve(String(out).trim()))),
  );
}

/**
 * Devuelve la URL de un ATALAYA listo y si lo lanzó esta extensión.
 * @param {ServerConfig} cfg
 * @param {Output} out
 * @returns {Promise<{ url: string; owned: boolean }>}
 */
async function ensureServer(cfg, out) {
  const url = `http://127.0.0.1:${cfg.port}`;
  if (child && child.exitCode === null) return { url, owned: true };
  const found = await probe(cfg.port);
  if (found === 'atalaya') {
    out.appendLine(`Usando el ATALAYA que ya corre en ${url}.`);
    return { url, owned: false };
  }
  if (found === 'other') throw new ServerError(`El puerto ${cfg.port} está ocupado por otro programa. Cambia «atalaya.port» en los ajustes.`, true);

  let version;
  try {
    version = await nodeVersion(cfg.nodePath);
  } catch {
    throw new ServerError(`No encuentro Node en «${cfg.nodePath}». Instálalo (22.13 o más) o indica su ruta en «atalaya.nodePath».`, true);
  }
  if (!nodeVersionOk(version)) throw new ServerError(`ATALAYA necesita Node 22.13 o más y «${cfg.nodePath}» es ${version}.`, true);

  const args = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'server/index.ts'];
  if (cfg.demo) args.push('--demo');
  out.appendLine(`Lanzando ATALAYA (${version}) en ${url}…`);
  const proc = spawn(cfg.nodePath, args, {
    cwd: cfg.root,
    // Con stdin en tubería y ATALAYA_EXIT_ON_STDIN_CLOSE, si VS Code muere el servidor se apaga con sus agentes.
    env: { ...process.env, ATALAYA_PORT: String(cfg.port), ATALAYA_EXIT_ON_STDIN_CLOSE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child = proc;
  proc.stdout.on('data', (b) => out.append(String(b)));
  proc.stderr.on('data', (b) => out.append(String(b)));
  proc.on('exit', (code) => {
    out.appendLine(`El servidor de ATALAYA terminó (código ${code}).`);
    if (child === proc) child = undefined;
  });

  for (let i = 0; i < 50; i++) {
    if (proc.exitCode !== null) throw new ServerError('El servidor de ATALAYA se cerró al arrancar. Mira el canal de salida «ATALAYA».');
    if ((await probe(cfg.port)) === 'atalaya') return { url, owned: true };
    await new Promise((r) => setTimeout(r, 200));
  }
  await stopServer();
  throw new ServerError('El servidor de ATALAYA no respondió en 10 s. Mira el canal de salida «ATALAYA».');
}

/** Apaga solo el servidor que lanzó esta extensión (y con él sus sesiones [CTRL]). */
async function stopServer() {
  const proc = child;
  if (!proc || proc.exitCode !== null) return;
  // Cerrar stdin deja que el servidor se apague ordenadamente (cierra sus terminales); si no, se fuerza.
  proc.stdin.end();
  const done = await Promise.race([
    new Promise((r) => proc.once('exit', () => r(true))),
    new Promise((r) => setTimeout(() => r(false), 3000)),
  ]);
  if (!done) proc.kill();
}

module.exports = { ensureServer, stopServer, ServerError };
