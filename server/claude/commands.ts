// Comandos "/" propios: archivos `.md` en `<config>/commands/` y `<proyecto>/.claude/commands/` (las subcarpetas dan
// nombres `carpeta:comando`) y skills en `skills/<nombre>/SKILL.md`. Solo se leen nombre y descripción para el menú del
// campo de mensaje; el contenido de los archivos nunca sale del servidor.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { join, relative } from 'node:path';
import type { SlashCommand } from '../../shared/slash.ts';

const MAX_COMMANDS = 300;
const MAX_DEPTH = 3;
const NAME_RE = /^[A-Za-z0-9][\w:.-]{0,63}$/;

/** Valor de una clave del frontmatter (`description: …`), incluidas las formas multilínea `>` y `|`. */
export function frontmatterValue(raw: string, key: string): string | undefined {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!m) return undefined;
  const lines = m[1].split(/\r?\n/);
  const i = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (i < 0) return undefined;
  let v = lines[i].slice(key.length + 1).trim();
  if (v === '>' || v === '|' || v === '>-' || v === '|-') {
    const parts: string[] = [];
    for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]); j++) parts.push(lines[j].trim());
    v = parts.join(' ');
  }
  return v.replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').trim() || undefined;
}

/** Primera línea con texto tras el frontmatter (descripción de reserva de un comando sin `description`). */
function firstLine(raw: string): string {
  const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  return (body.split(/\r?\n/).find((l) => l.trim()) ?? '').replace(/^#+\s*/, '').trim();
}

const clip = (s: string): string => (s.length > 180 ? `${s.slice(0, 179)}…` : s);

function read(file: string): string | undefined {
  try {
    if (statSync(file).size > 512 * 1024) return undefined;
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

function walkMarkdown(root: string, dir: string, depth: number, out: string[]): void {
  if (depth > MAX_DEPTH || out.length >= MAX_COMMANDS) return;
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) walkMarkdown(root, full, depth + 1, out);
    else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) out.push(relative(root, full));
  }
}

function fromCommandsDir(dir: string, source: 'user' | 'project'): SlashCommand[] {
  const files: string[] = [];
  walkMarkdown(dir, dir, 0, files);
  const out: SlashCommand[] = [];
  for (const rel of files) {
    const name = rel.replace(/\.md$/i, '').split(/[\\/]/).join(':');
    if (!NAME_RE.test(name)) continue;
    const raw = read(join(dir, rel));
    if (raw === undefined) continue;
    out.push({ name, description: clip(frontmatterValue(raw, 'description') ?? firstLine(raw)), source });
  }
  return out;
}

function fromSkillsDir(dir: string): SlashCommand[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: SlashCommand[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const raw = read(join(dir, e.name, 'SKILL.md'));
    if (raw === undefined) continue;
    const name = frontmatterValue(raw, 'name') ?? e.name;
    if (NAME_RE.test(name)) out.push({ name, description: clip(frontmatterValue(raw, 'description') ?? firstLine(raw)), source: 'skill' });
  }
  return out;
}

/** Comandos y skills del usuario (`accountDir`) y del proyecto (`cwd`). Si un nombre se repite gana el del proyecto. */
export function listCustomCommands(accountDir: string, cwd: string): SlashCommand[] {
  const all = [
    ...fromCommandsDir(join(accountDir, 'commands'), 'user'),
    ...fromSkillsDir(join(accountDir, 'skills')),
    ...fromCommandsDir(join(cwd, '.claude', 'commands'), 'project'),
    ...fromSkillsDir(join(cwd, '.claude', 'skills')),
  ];
  const byName = new Map<string, SlashCommand>();
  for (const c of all) byName.set(c.name, c);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_COMMANDS);
}
