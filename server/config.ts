// Configuración: de dónde leer las sesiones de Claude Code y en qué puerto servir la interfaz.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Account {
  /** "default" para ~/.claude; para ~/.claude-trabajo sería "trabajo". */
  id: string;
  /** Carpeta de configuración de Claude Code (contiene sessions/ y projects/). */
  dir: string;
  isDefault: boolean;
}

export interface Config {
  host: string;
  port: number;
  demo: boolean;
  allowedHosts: string[];
  /** Redes IPv4 (CIDR) que cuentan como «este equipo». Vacío salvo en Docker (ATALAYA_TRUSTED_NETS). */
  trustedNets: string[];
  accounts: Account[];
  claudeBin?: string;
  /** Raíz del proyecto (donde están client/, shared/ y node_modules/). */
  root: string;
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Una carpeta de configuración de Claude Code tiene sessions/, projects/ o settings.json. */
function looksLikeClaudeDir(dir: string): boolean {
  return ['sessions', 'projects', 'settings.json', '.credentials.json'].some((n) => existsSync(join(dir, n)));
}

function accountId(dir: string, defaultDir: string): string {
  if (resolve(dir) === resolve(defaultDir)) return 'default';
  const b = basename(dir).replace(/^\.?claude[-_.]?/i, '');
  return b || basename(dir);
}

/**
 * Busca las carpetas de configuración de Claude Code:
 *  - ATALAYA_CLAUDE_DIRS (separadas por `;` en Windows, `:` en el resto) manda si existe;
 *  - si no: CLAUDE_CONFIG_DIR, ~/.claude y cualquier ~/.claude-* (varias cuentas).
 */
export function discoverAccounts(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): Account[] {
  const defaultDir = join(home, '.claude');
  const candidates: string[] = [];
  const forced = env.ATALAYA_CLAUDE_DIRS?.trim();
  if (forced) {
    candidates.push(...forced.split(delimiter).map((s) => s.trim()).filter(Boolean));
  } else {
    if (env.CLAUDE_CONFIG_DIR?.trim()) candidates.push(env.CLAUDE_CONFIG_DIR.trim());
    candidates.push(defaultDir);
    try {
      for (const name of readdirSync(home)) {
        // Solo carpetas que de verdad son de Claude Code (otras herramientas usan nombres parecidos).
        if (/^\.claude[-_]/i.test(name) && looksLikeClaudeDir(join(home, name))) candidates.push(join(home, name));
      }
    } catch {
      // sin acceso al home: nos quedamos con lo anterior
    }
  }
  const seen = new Set<string>();
  const out: Account[] = [];
  for (const c of candidates) {
    const dir = resolve(c);
    const key = process.platform === 'win32' ? dir.toLowerCase() : dir;
    if (seen.has(key) || !isDir(dir)) continue;
    seen.add(key);
    out.push({ id: accountId(dir, defaultDir), dir, isDefault: resolve(dir) === resolve(defaultDir) });
  }
  return out;
}

export function loadConfig(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number.parseInt(env.ATALAYA_PORT ?? '', 10);
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  return {
    host: env.ATALAYA_HOST?.trim() || '127.0.0.1',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 4798,
    demo: argv.includes('--demo') || env.ATALAYA_DEMO === '1',
    allowedHosts: (env.ATALAYA_ALLOWED_HOSTS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    trustedNets: (env.ATALAYA_TRUSTED_NETS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    accounts: discoverAccounts(env),
    claudeBin: env.ATALAYA_CLAUDE_BIN?.trim() || undefined,
    root: existsSync(join(root, 'client')) ? root : process.cwd(),
  };
}
