// Archivos adjuntos del campo de mensaje. El navegador nunca revela la ruta original de un archivo que eliges (por
// seguridad), así que se sube una copia a una carpeta temporal y el mensaje lleva esa ruta (`@ruta`), que Claude Code sí
// puede leer. Las copias se borran solas pasado un día.
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

export const MAX_UPLOAD = 25 * 1024 * 1024;
export const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

export class UploadError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const uploadsDir = (): string => join(tmpdir(), 'atalaya-uploads');

/**
 * Nombre de archivo seguro: sin carpetas, sin espacios ni caracteres raros (la ruta va a la línea de un prompt) y sin
 * punto inicial. Conserva la extensión, que es lo que Claude Code usa para reconocer una imagen.
 */
export function safeName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const clean = base
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._]+/, '')
    .slice(-80);
  return clean || 'archivo';
}

/** Borra las copias más viejas que el plazo. Los errores (archivo ya borrado, en uso) se ignoran: es limpieza. */
export function cleanOldUploads(dir = uploadsDir(), now = Date.now()): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    try {
      const f = join(dir, n);
      if (now - statSync(f).mtimeMs > UPLOAD_TTL_MS) unlinkSync(f);
    } catch {
      // nada que limpiar
    }
  }
}

export function saveUpload(name: string, data: Buffer, dir = uploadsDir()): { path: string; name: string; size: number } {
  if (!data.length) throw new UploadError(400, 'el archivo está vacío');
  if (data.length > MAX_UPLOAD) throw new UploadError(413, `el archivo supera el máximo de ${MAX_UPLOAD / 1024 / 1024} MB`);
  mkdirSync(dir, { recursive: true });
  cleanOldUploads(dir);
  const clean = safeName(name);
  // El prefijo aleatorio evita que dos archivos con el mismo nombre se pisen y que alguien adivine rutas existentes.
  const path = join(dir, `${randomBytes(4).toString('hex')}-${clean}`);
  writeFileSync(path, data, { flag: 'wx' });
  return { path, name: clean, size: data.length };
}
