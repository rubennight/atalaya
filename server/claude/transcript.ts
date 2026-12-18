// Convierte las líneas JSONL del transcript de Claude Code en "diálogo": lo que dijo el usuario, lo que
// respondió el agente, las herramientas que usó y sus resultados. Se enmascaran secretos y se recortan textos.
import type { DialogueEntry, DialogueKind } from '../../shared/types.ts';

type Rec = Record<string, unknown>;

const rec = (v: unknown): Rec | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

export const LIMITS = { text: 6000, tool: 220, result: 700, system: 400 };

const REMINDER = /<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/g;
// Secuencias ANSI (colores, cursor, títulos OSC) y demás caracteres de control, salvo \t y \n.
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-_]/g;
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

const SECRETS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[clave privada oculta]'],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, 'sk-ant-••••'],
  [/\bsk-[A-Za-z0-9]{20,}/g, 'sk-••••'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, 'gh_••••'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, 'github_pat_••••'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AKIA••••'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, 'xox-••••'],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{16,}/gi, '$1 ••••'],
  [/\b(password|passwd|pwd|secret|token|api[_-]?key)(\s*[=:]\s*)(?!\s)[^\s'"]{4,}/gi, '$1$2••••'],
];

export function maskSecrets(s: string): string {
  let out = s;
  for (const [re, rep] of SECRETS) out = out.replace(re, rep);
  return out;
}

/** Quita recordatorios de sistema, colores ANSI y lo que un \r de barra de progreso sobrescribió. */
export function clean(s: string): string {
  let out = s.replace(REMINDER, '');
  if (out.includes('\x1b')) out = out.replace(ANSI, '');
  if (out.includes('\r')) {
    out = out
      .replace(/\r+\n/g, '\n')
      .split('\n')
      .map((l) => {
        const i = l.replace(/\r+$/, '').lastIndexOf('\r');
        return i >= 0 ? l.slice(i + 1) : l.replace(/\r+$/, '');
      })
      .join('\n');
  }
  return out.replace(CONTROL, '');
}

export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  // No cortar un emoji (par sustituto) a la mitad.
  let end = max;
  const code = s.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--;
  return `${s.slice(0, end)}…`;
}

const safe = (raw: string, max: number): string => clip(maskSecrets(clean(raw)).trim(), max);

function toMs(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return t;
  }
  return 0;
}

/** Texto de un prompt del usuario → entrada (o nada, si es ruido interno). */
function userText(raw: string): { kind: DialogueKind; text: string } | undefined {
  const t = clean(raw).trim();
  if (!t) return undefined;
  const cmd = /<command-name>([^<]*)<\/command-name>/.exec(t);
  if (cmd) {
    const args = /<command-args>([^<]*)<\/command-args>/.exec(t)?.[1]?.trim();
    return { kind: 'system', text: safe(`${cmd[1].trim()}${args ? ` ${args}` : ''}`, LIMITS.system) };
  }
  const out = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(t);
  if (out) {
    const o = out[1].trim();
    return o ? { kind: 'system', text: safe(o, LIMITS.system) } : undefined;
  }
  if (t.startsWith('<task-notification')) {
    const summary = /<summary>([\s\S]*?)<\/summary>/.exec(t)?.[1]?.trim();
    return { kind: 'system', text: safe(`⚙ ${summary ?? 'tarea en segundo plano'}`, LIMITS.system) };
  }
  if (t.startsWith('[Request interrupted')) return { kind: 'system', text: 'interrumpido por el usuario' };
  if (/^<(local-command|command-|bash-)/.test(t)) return undefined;
  return { kind: 'user', text: safe(t, LIMITS.text) };
}

/** Resumen de una llamada a herramienta: "Bash: npm test". */
export function summarizeTool(name: string, input: unknown): string {
  const i = rec(input) ?? {};
  const first = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = str(i[k]);
      if (v) return v;
    }
    return undefined;
  };
  let detail: string | undefined;
  switch (name) {
    case 'Bash':
      detail = first('command');
      break;
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      detail = first('file_path', 'notebook_path');
      break;
    case 'Grep':
    case 'Glob':
      detail = first('pattern');
      break;
    case 'WebFetch':
      detail = first('url');
      break;
    case 'WebSearch':
      detail = first('query');
      break;
    case 'Task':
    case 'Agent':
      detail = first('description', 'prompt');
      break;
    case 'TodoWrite':
      detail = 'actualiza la lista de tareas';
      break;
    default:
      for (const v of Object.values(i)) {
        const s = str(v);
        if (s) {
          detail = s;
          break;
        }
      }
  }
  const line = (detail ?? '').split('\n')[0];
  return safe(line ? `${name}: ${line}` : name, LIMITS.tool);
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => (rec(b) && rec(b)!.type === 'text' ? String(rec(b)!.text ?? '') : ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

/**
 * Interpreta una línea del JSONL. `key` identifica la línea (su posición en bytes): los ids de las entradas
 * salen de ahí, así que releer el mismo archivo da los mismos ids. Líneas inválidas o irrelevantes → [].
 */
const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Ruta (y línea, si la hay) de una herramienta de archivo: la extensión de VS Code la abre en el editor. */
function fileOf(name: string, input: unknown): Pick<DialogueEntry, 'file' | 'line'> {
  if (!FILE_TOOLS.has(name)) return {};
  const i = rec(input) ?? {};
  const raw = str(i.file_path) ?? str(i.notebook_path);
  const file = raw ? maskSecrets(clean(raw)).trim() : '';
  if (!file) return {};
  const off = i.offset;
  return name === 'Read' && typeof off === 'number' && Number.isInteger(off) && off > 0 ? { file, line: off } : { file };
}

export function parseTranscriptLine(line: string, key: string | number): DialogueEntry[] {
  let j: Rec | undefined;
  try {
    j = rec(JSON.parse(line));
  } catch {
    return [];
  }
  if (!j) return [];
  const at = toMs(j.timestamp);
  const out: DialogueEntry[] = [];
  const push = (kind: DialogueKind, text: string, extra: Partial<DialogueEntry> = {}) => {
    if (!text) return;
    out.push({ id: `${key}.${out.length}`, at, kind, text, ...extra });
  };
  const type = j.type;
  const msg = rec(j.message);

  if (type === 'user') {
    if (j.isMeta === true) return [];
    const content = msg?.content;
    if (typeof content === 'string') {
      const u = userText(content);
      if (u) push(u.kind, u.text);
    } else if (Array.isArray(content)) {
      for (const b of content) {
        const block = rec(b);
        if (!block) continue;
        if (block.type === 'text') {
          const u = userText(String(block.text ?? ''));
          if (u) push(u.kind, u.text);
        } else if (block.type === 'image') {
          push('user', '[imagen]');
        } else if (block.type === 'tool_result') {
          const text = safe(resultText(block.content), LIMITS.result);
          if (text) push('result', text, block.is_error === true ? { error: true } : {});
        }
      }
    }
  } else if (type === 'assistant') {
    if (j.isApiErrorMessage === true) {
      const content = Array.isArray(msg?.content) ? msg!.content : [];
      const t = content.map((b) => String(rec(b)?.text ?? '')).join(' ');
      push('system', safe(t || 'error de la API', LIMITS.system), { error: true });
      return out;
    }
    const content = msg?.content;
    if (typeof content === 'string') {
      push('agent', safe(content, LIMITS.text));
    } else if (Array.isArray(content)) {
      for (const b of content) {
        const block = rec(b);
        if (!block) continue;
        if (block.type === 'text') {
          const text = safe(String(block.text ?? ''), LIMITS.text);
          if (text) push('agent', text);
        } else if (block.type === 'tool_use') {
          const name = str(block.name) ?? 'tool';
          push('tool', summarizeTool(name, block.input), { tool: name, ...fileOf(name, block.input) });
        }
        // 'thinking' se omite: casi siempre llega vacío (solo la firma).
      }
    }
  } else if (type === 'attachment') {
    const a = rec(j.attachment);
    if (a?.type === 'queued_command' && typeof a.prompt === 'string') {
      const u = userText(a.prompt);
      if (u) push(u.kind, u.text);
    }
  } else if (type === 'system' && j.subtype === 'api_error') {
    push('system', 'error de la API, reintentando…', { error: true });
  }
  return out;
}
