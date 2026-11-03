// Cerrar procesos de Claude Code abiertos en OTRO terminal (para "asumir" o apagar un agente).
// Antes de matar nada se comprueba que el PID siga siendo un proceso de Claude Code: el registro de sesiones
// puede quedar viejo y el sistema operativo reutiliza los PID.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pidAlive } from './claude/registry.ts';

function run(cmd: string, args: string[], timeout = 8000): Promise<string> {
  return new Promise((ok) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (_err, stdout) => ok(String(stdout ?? '')));
  });
}

/** Nombre del ejecutable de un PID ('' si no se puede saber). */
export async function processName(pid: number, platform: NodeJS.Platform = process.platform): Promise<string> {
  if (platform === 'win32') {
    const out = await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']);
    return /^"([^"]+)"/.exec(out.trim())?.[1] ?? '';
  }
  if (platform === 'linux') {
    try {
      return readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
    } catch {
      // sigue con ps
    }
  }
  return (await run('ps', ['-p', String(pid), '-o', 'comm='])).trim();
}

/** Claude Code corre como `claude`/`claude.exe` (binario nativo) o como `node`/`bun` (instalación por npm). */
export function looksLikeClaude(name: string): boolean {
  return /(^|[\\/])(claude|node|bun|deno)(\.exe)?$/i.test(name.trim());
}

export class KillError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Cierra el proceso de una sesión externa y espera a que desaparezca. */
export async function killSession(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) throw new KillError(400, 'PID inválido');
  if (!pidAlive(pid)) return;
  const name = await processName(pid);
  if (!looksLikeClaude(name)) throw new KillError(409, `el PID ${pid} ya no parece Claude Code (${name || 'desconocido'}); no lo cierro`);
  if (process.platform === 'win32') {
    await run('taskkill', ['/PID', String(pid), '/T', '/F']);
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // ya salió
    }
  }
  const t0 = Date.now();
  let escalated = false;
  while (pidAlive(pid)) {
    if (!escalated && Date.now() - t0 > 4000 && process.platform !== 'win32') {
      escalated = true;
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ya salió
      }
    }
    if (Date.now() - t0 > 10_000) throw new KillError(504, `el proceso ${pid} no se cerró a tiempo`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
