// Dónde está el ejecutable `claude` en este equipo.
import { statSync } from 'node:fs';
import { extname, resolve } from 'node:path';

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Busca un ejecutable en el PATH (en Windows, probando también las extensiones de PATHEXT). */
export function findExecutable(name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  const sep = platform === 'win32' ? ';' : ':';
  const exts = platform === 'win32' && !extname(name) ? ['.exe', ...(env.PATHEXT ?? '.COM;.CMD;.BAT').split(';').filter(Boolean).map((e) => e.toLowerCase())] : [''];
  for (const dir of (env.PATH ?? env.Path ?? '').split(sep).filter(Boolean)) {
    for (const ext of exts) {
      const file = resolve(dir, name + ext);
      if (isFile(file)) return file;
    }
  }
  return undefined;
}

/** ATALAYA_CLAUDE_BIN (ruta o nombre) o el `claude` del PATH. */
export function findClaude(override?: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  if (override) return /[\\/]/.test(override) ? (isFile(resolve(override)) ? resolve(override) : undefined) : findExecutable(override, env, platform);
  return findExecutable('claude', env, platform);
}

/**
 * node-pty en Windows no ejecuta directamente los shims `.cmd`/`.bat` (como el `claude.cmd` de npm):
 * hay que pasar por cmd.exe.
 */
export function launchPlan(bin: string, args: string[], platform: NodeJS.Platform = process.platform): { file: string; args: string[] } {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', bin, ...args] };
  return { file: bin, args };
}
