// La memoria de Claude Code para el CEREBRO: lee las notas de `projects/*/memory/`, su índice `MEMORY.md` y los
// `CLAUDE.md`, resuelve sus enlaces y anota los problemas que impiden que Claude las aproveche (el «médico»).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { BrainGroup, BrainMemory, BrainNote, BrainNoteText, BrainProblem, NoteType, ProblemKind } from '../../shared/types.ts';
import { parseAgentFile } from '../../shared/agentfile.ts';
import { baseName } from '../../shared/names.ts';
import type { Account } from '../config.ts';
import { encodeCwd } from './history.ts';
import { clean, maskSecrets } from './transcript.ts';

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

// ---------------------------------------------------------------- recorrido del disco

function readText(path: string): { text: string; mtime: number } | undefined {
  try {
    const st = statSync(path);
    if (!st.isFile()) return undefined;
    return { text: readFileSync(path, 'utf8'), mtime: st.mtimeMs };
  } catch {
    return undefined;
  }
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

const lineCount = (t: string): number => (t ? t.replace(/\r?\n$/, '').split(/\r?\n/).length : 0);

/** Lo que el recorrido junta antes de resolver enlaces: la nota y lo que hace falta para el médico. */
interface Draft {
  note: BrainNote;
  file: string;
  wiki: string[];
  index?: string[];
  raw: string;
}

/**
 * Lee la memoria de todas las cuentas: un grupo por carpeta de `projects/*` con `memory/`, otro con el `CLAUDE.md`
 * de cada cuenta y el `CLAUDE.md` de cada carpeta conocida. Lo que no se puede leer se salta: el cerebro muestra lo
 * que hay, no falla por un archivo.
 */
export function scanMemory(accounts: Account[], knownCwds: string[]): BrainMemory {
  return scan(accounts, knownCwds).memory;
}

function scan(accounts: Account[], knownCwds: string[]): { memory: BrainMemory; raws: Map<string, string> } {
  const groups: BrainGroup[] = [];
  const drafts: Draft[] = [];
  const byEncoded = new Map<string, string>();
  for (const c of knownCwds) if (c && !byEncoded.has(encodeCwd(c))) byEncoded.set(encodeCwd(c), c);

  const addNote = (group: BrainGroup, dirKey: string, path: string, file: string, forced?: NoteType) => {
    const r = readText(path);
    if (!r) return;
    const p = parseNote(r.text, file);
    const isIndex = file.toUpperCase() === 'MEMORY.MD';
    const type: NoteType = forced ?? (isIndex ? 'index' : p.type);
    drafts.push({
      note: { id: `${group.account}|${dirKey}|${file}`, name: forced || isIndex ? file.replace(/\.md$/i, '') : maskSecrets(clean(p.name)), description: maskSecrets(clean(p.description)), type, group: group.id, path, links: [], indexed: true, lines: lineCount(r.text), updatedAt: r.mtime },
      file,
      wiki: isIndex ? [] : wikiLinks(p.body),
      index: isIndex ? indexEntries(r.text) : undefined,
      raw: r.text,
    });
  };

  for (const acc of accounts) {
    // Memoria global de la cuenta: su CLAUDE.md.
    const globalMd = join(acc.dir, 'CLAUDE.md');
    if (readText(globalMd)) {
      const g: BrainGroup = { id: `${acc.id}|~`, label: accounts.length > 1 ? `GLOBAL · ${acc.id}` : 'GLOBAL', account: acc.id };
      groups.push(g);
      addNote(g, '~', globalMd, 'CLAUDE.md', 'instructions');
    }
    const root = join(acc.dir, 'projects');
    for (const folder of list(root).sort()) {
      const mem = join(root, folder, 'memory');
      const files = list(mem).filter((f) => /\.md$/i.test(f)).sort();
      if (!files.length) continue;
      const cwd = byEncoded.get(folder);
      // El nombre codificado no se puede decodificar (todo lo no alfanumérico es «-»): sin cwd conocido se usa su última parte.
      const label = (cwd ? baseName(cwd) : folder.split('-').filter(Boolean).pop() ?? folder).toUpperCase();
      const g: BrainGroup = { id: `${acc.id}|${folder}`, label, cwd, account: acc.id };
      groups.push(g);
      for (const f of files) addNote(g, folder, join(mem, f), f);
    }
  }

  // El CLAUDE.md de cada proyecto conocido va con su memoria; si el proyecto no tiene, con un grupo propio.
  for (const cwd of new Set(knownCwds)) {
    const path = join(cwd, 'CLAUDE.md');
    if (!readText(path)) continue;
    const enc = encodeCwd(cwd);
    let g = groups.find((x) => x.cwd === cwd);
    if (!g) {
      g = { id: `${accounts[0]?.id ?? 'default'}|cwd:${enc}`, label: baseName(cwd).toUpperCase(), cwd, account: accounts[0]?.id ?? 'default' };
      groups.push(g);
    }
    addNote(g, `cwd:${enc}`, path, 'CLAUDE.md', 'instructions');
  }

  const problems: BrainProblem[] = [];
  const problem = (kind: ProblemKind, d: Draft, text: string, textZh: string) => problems.push({ kind, group: d.note.group, noteId: d.note.id, text: maskSecrets(clean(text)), textZh: maskSecrets(clean(textZh)) });
  // (los avisos citan nombres de archivo y [[enlaces]] tal como vienen en el disco: también salen enmascarados)

  for (const g of groups) {
    const mine = drafts.filter((d) => d.note.group === g.id);
    const memo = mine.filter((d) => d.note.type !== 'instructions');
    const find = (target: string) => memo.find((d) => d.note.type !== 'index' && (d.note.name === target || d.file.replace(/\.md$/i, '') === target));
    const index = memo.find((d) => d.index);
    const listed = new Set(index?.index ?? []);
    for (const d of memo) {
      if (d.index) {
        for (const f of d.index) {
          const hit = memo.find((x) => x.file === f && !x.index);
          if (hit) d.note.links.push(hit.note.id);
          else problem('index-missing-file', d, `MEMORY.md enlaza a ${f}, que no existe`, `MEMORY.md 链接到不存在的 ${f}`);
        }
        const n = d.note.lines;
        if (n > INDEX_MAX_LINES) problem('index-too-long', d, `MEMORY.md tiene ${n} líneas (Claude solo lee ${INDEX_MAX_LINES})`, `MEMORY.md 有 ${n} 行（Claude 只读取 ${INDEX_MAX_LINES} 行）`);
        continue;
      }
      for (const w of d.wiki) {
        const hit = find(w);
        if (hit && hit !== d) {
          if (!d.note.links.includes(hit.note.id)) d.note.links.push(hit.note.id);
        } else if (!hit) problem('broken-link', d, `[[${w}]] no existe`, `[[${w}]] 不存在`);
      }
      if (index && !listed.has(d.file)) {
        d.note.indexed = false;
        problem('not-indexed', d, `${d.note.name} no está en MEMORY.md`, `${d.note.name} 不在 MEMORY.md 中`);
      }
      if (d.note.type === 'unknown') problem('no-type', d, `${d.note.name} sin tipo`, `${d.note.name} 缺少类型`);
      else if (!d.note.description) problem('no-description', d, `${d.note.name} sin description`, `${d.note.name} 缺少 description`);
    }
  }

  const raws = new Map(drafts.map((d) => [d.note.id, d.raw]));
  return { memory: { groups, notes: drafts.map((d) => d.note), problems }, raws };
}

/**
 * El texto de una nota por su id. Se vuelve a recorrer el disco y se busca el id entre lo encontrado: el id nunca se
 * convierte en ruta, así que uno inventado (o con `..`) no puede abrir nada fuera de la memoria.
 */
export function readNote(accounts: Account[], knownCwds: string[], id: string): BrainNoteText | undefined {
  const { memory, raws } = scan(accounts, knownCwds);
  const n = memory.notes.find((x) => x.id === id);
  const raw = n ? raws.get(n.id) : undefined;
  if (!n || raw === undefined) return undefined;
  return { id: n.id, path: n.path, text: maskSecrets(clean(raw)) };
}
