// Lectura incremental de archivos JSONL que solo crecen: devuelve únicamente las líneas completas nuevas,
// guarda la línea parcial para el siguiente ciclo y detecta truncado/reemplazo del archivo.
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';

export interface TailLine {
  text: string;
  /** Posición en bytes del inicio de la línea (sirve de identificador estable). */
  at: number;
}

export interface TailRead {
  lines: TailLine[];
  /** El archivo se truncó o reemplazó: se releyó desde el principio. */
  reset: boolean;
  missing: boolean;
}

const NL = 0x0a;
const CHUNK = 4 * 1024 * 1024;
const MAX_LINE = 16 * 1024 * 1024;

export class Tail {
  readonly path: string;
  /** Bytes consumidos hasta el final de la última línea completa. */
  private offset = 0;
  /** Posición del archivo desde donde leer a continuación. */
  private readPos = 0;
  /** Bytes de una línea todavía incompleta. */
  private rest: Buffer = Buffer.alloc(0);
  /** Al empezar a mitad de archivo, la primera línea llega cortada: se descarta. */
  private skipFirst = false;

  constructor(path: string) {
    this.path = path;
  }

  /** Empieza `maxBytes` antes del final (o desde el principio si el archivo es más corto). */
  prime(maxBytes: number): void {
    let size = 0;
    try {
      size = statSync(this.path).size;
    } catch {
      size = 0;
    }
    this.readPos = Math.max(0, size - maxBytes);
    this.offset = this.readPos;
    this.rest = Buffer.alloc(0);
    this.skipFirst = this.readPos > 0;
  }

  read(): TailRead {
    let fd: number;
    try {
      fd = openSync(this.path, 'r');
    } catch {
      return { lines: [], reset: false, missing: true };
    }
    try {
      const size = fstatSync(fd).size;
      let reset = false;
      if (size < this.readPos) {
        this.offset = 0;
        this.readPos = 0;
        this.rest = Buffer.alloc(0);
        this.skipFirst = false;
        reset = true;
      }
      if (size === this.readPos) return { lines: [], reset, missing: false };
      const want = Math.min(size - this.readPos, CHUNK);
      const chunk = Buffer.alloc(want);
      const got = readSync(fd, chunk, 0, want, this.readPos);
      this.readPos += got;
      let buf = this.rest.length ? Buffer.concat([this.rest, chunk.subarray(0, got)]) : chunk.subarray(0, got);
      const lines: TailLine[] = [];
      let start = 0;
      if (this.skipFirst) {
        const nl = buf.indexOf(NL);
        if (nl === -1) {
          // todavía no llegó el fin de la línea cortada: seguimos descartando
          this.offset += buf.length;
          this.rest = Buffer.alloc(0);
          return { lines, reset, missing: false };
        }
        this.skipFirst = false;
        start = nl + 1;
        this.offset += start;
      }
      for (;;) {
        const nl = buf.indexOf(NL, start);
        if (nl === -1) break;
        const text = buf.subarray(start, nl).toString('utf8').replace(/\r$/, '');
        if (text) lines.push({ text, at: this.offset });
        this.offset += nl + 1 - start;
        start = nl + 1;
      }
      buf = buf.subarray(start);
      this.rest = buf.length > MAX_LINE ? Buffer.alloc(0) : Buffer.from(buf);
      return { lines, reset, missing: false };
    } finally {
      closeSync(fd);
    }
  }
}
