// La memoria de Claude Code para el CEREBRO: lee las notas de `projects/*/memory/`, su índice `MEMORY.md` y los
// `CLAUDE.md`, resuelve sus enlaces y anota los problemas que impiden que Claude las aproveche (el «médico»).
import type { NoteType } from '../../shared/types.ts';
import { parseAgentFile } from '../../shared/agentfile.ts';

/** Claude Code solo lee estas líneas de MEMORY.md al arrancar: lo que quede debajo no lo ve. */
export const INDEX_MAX_LINES = 200;

const TYPES: NoteType[] = ['user', 'feedback', 'project', 'reference'];

const stem = (file: string): string => file.replace(/\.md$/i, '');

/** Cabecera y cuerpo de una nota. Sin cabecera (texto suelto) se usa el nombre del archivo y el tipo queda `unknown`. */
export function parseNote(raw: string, file: string): { name: string; description: string; type: NoteType; body: string } {
  const parsed = parseAgentFile(raw, stem(file));
  if (!parsed) return { name: stem(file), description: '', type: 'unknown', body: raw.replace(/^﻿/, '').trim() };
  // El formato de hoy guarda el tipo en `metadata:` con `type:` indentado, que la cabecera mínima junta como
  // «type: feedback» bajo `metadata`; las notas antiguas lo tienen en primer nivel.
  const head = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(raw.replace(/^﻿/, ''))?.[1] ?? '';
  const m = /^\s*type:\s*["']?([A-Za-z]+)/m.exec(head);
  const t = (m?.[1] ?? '').toLowerCase() as NoteType;
  return { name: parsed.name, description: parsed.description, type: TYPES.includes(t) ? t : 'unknown', body: parsed.prompt };
}

/** Los destinos de los `[[enlaces]]`, sin repetir y en el orden en que aparecen. */
export function wikiLinks(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
    const t = m[1].trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Los archivos .md que lista un MEMORY.md (enlaces Markdown), sin carpeta. */
export function indexEntries(raw: string): string[] {
  const out: string[] = [];
  for (const m of raw.matchAll(/\]\(([^)\s]+\.md)\)/gi)) {
    if (/^[a-z]+:\/\//i.test(m[1])) continue;
    const f = m[1].split(/[\\/]/).pop()!;
    if (!out.includes(f)) out.push(f);
  }
  return out;
}
