// @ts-check
// Lógica pura de la extensión de VS Code (sin `require('vscode')`, para poder probarla con node:test). Decide qué
// servidor es ATALAYA, qué Node sirve y qué mensajes del iframe se aceptan y qué rutas se abren sin preguntar.
'use strict';
const path = require('node:path');

/** Versión mínima de Node para el servidor (usa --experimental-strip-types). */
const MIN_NODE = [22, 13];
const TYPES = ['atalaya.open', 'atalaya.diff'];

/**
 * ¿La respuesta de /api/health es de ATALAYA? Las versiones nuevas dicen `app: 'atalaya'`; las anteriores no, pero
 * su forma (ok + version + pty) es inconfundible y conviene reutilizarlas en vez de chocar por el puerto.
 * @param {unknown} body
 * @returns {boolean}
 */
function isAtalayaHealth(body) {
  if (!body || typeof body !== 'object') return false;
  const b = /** @type {Record<string, unknown>} */ (body);
  if (b.app === 'atalaya') return true;
  return b.ok === true && typeof b.version === 'string' && 'pty' in b;
}

/**
 * @param {string} v salida de `node --version`, p. ej. "v22.13.0"
 * @returns {boolean}
 */
function nodeVersionOk(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v).trim());
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

/**
 * @typedef {{ type: 'atalaya.open' | 'atalaya.diff'; path: string; line?: number }} BridgeMessage
 */

/**
 * Filtra un mensaje que llega del iframe. Solo de nuestro origen exacto, con un tipo conocido y una ruta en texto.
 * Una línea rara no invalida el mensaje: se descarta solo la línea.
 * @param {unknown} data
 * @param {string} origin
 * @param {string} expected
 * @returns {BridgeMessage | null}
 */
function acceptMessage(data, origin, expected) {
  if (origin !== expected || !data || typeof data !== 'object') return null;
  const d = /** @type {Record<string, unknown>} */ (data);
  if (typeof d.type !== 'string' || !TYPES.includes(d.type)) return null;
  if (typeof d.path !== 'string' || !d.path.trim() || d.path.includes('\0')) return null;
  const type = /** @type {BridgeMessage['type']} */ (d.type);
  const line = d.line;
  return typeof line === 'number' && Number.isInteger(line) && line > 0 ? { type, path: d.path, line } : { type, path: d.path };
}

/**
 * ¿La ruta cae dentro de alguna carpeta del espacio de trabajo? Se normaliza antes de comparar (sin `..` que escapen),
 * se ignoran mayúsculas en Windows y se exige que tras la carpeta venga un separador (para que `/ws-otro` no cuente
 * como `/ws`). Una ruta relativa no se puede situar: es inválida.
 * @param {string} p
 * @param {string[]} folders
 * @param {boolean} win
 * @returns {'inside' | 'outside' | 'invalid'}
 */
function classifyPath(p, folders, win) {
  const P = win ? path.win32 : path.posix;
  if (typeof p !== 'string' || !p.trim() || !P.isAbsolute(p)) return 'invalid';
  const key = (/** @type {string} */ s) => {
    let n = P.normalize(s);
    if (n.length > 1 && n.endsWith(P.sep) && !/^[a-z]:\\$/i.test(n)) n = n.slice(0, -1);
    return win ? n.toLowerCase() : n;
  };
  const file = key(p);
  for (const f of folders) {
    const dir = key(f);
    if (file === dir || file.startsWith(dir.endsWith(P.sep) ? dir : dir + P.sep)) return 'inside';
  }
  return 'outside';
}

/**
 * Puerto de los ajustes. Va dentro del HTML y de la CSP del webview: cualquier cosa que no sea un entero válido se
 * ignora y se usa el de siempre, para que un valor raro no pueda colar texto en esa página.
 * @param {unknown} v
 * @returns {number}
 */
function portOf(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535 ? v : 4798;
}

module.exports = { isAtalayaHealth, nodeVersionOk, acceptMessage, classifyPath, portOf };
