// El archivo de un agente de Claude Code (`agents/<nombre>.md`): cabecera YAML mínima + instrucciones en Markdown.
// Es código puro y compartido: lo usa el servidor para leer y escribir, y el formulario de CREAR AGENTE para validar,
// previsualizar e importar un `.md` ya preparado. Un solo sitio garantiza que lo que ves en la vista previa es lo que se escribe.

export const NAME_RE = /^[a-z][a-z0-9-]{1,40}$/;
export const TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'MultiEdit', 'Write', 'Bash', 'WebSearch', 'WebFetch', 'Task', 'NotebookEdit', 'TodoWrite'];
export const MODELS = ['sonnet', 'opus', 'haiku'];
// Cotas de cordura, no de formato: Claude Code no impone un tope a las instrucciones. Existen solo para que un archivo que
// no es un agente (un volcado enorme) no se escriba por accidente; coinciden con el tamaño máximo de archivo del formulario.
// La descripción se inyecta en el contexto de cada sesión, por eso su cota es mucho menor que la de las instrucciones.
export const DESCRIPTION_MAX = 2000;
export const PROMPT_MAX = 200_000;
/** Campos de la cabecera que ATALAYA entiende y vuelve a escribir. */
const KNOWN_KEYS = ['name', 'description', 'tools', 'model'];

export interface AgentDraft {
  name: string;
  description: string;
  prompt: string;
  model?: string;
  /** Sin definir = todas las herramientas. */
  tools?: string[];
}

/** Aviso para la persona, en español y en chino. */
export interface Note {
  es: string;
  zh: string;
}

/** «Revisor de Código» → «revisor-de-codigo»: lo que hace falta para que sea un nombre válido sin pedirle nada a nadie. */
export function slugify(text: string): string {
  const s = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s.replace(/^[^a-z]+/, '').slice(0, 41).replace(/-+$/, '');
}

const unquote = (v: string): string => {
  const t = v.trim();
  if (t.length >= 2 && t[0] === '"' && t[t.length - 1] === '"') return t.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  if (t.length >= 2 && t[0] === "'" && t[t.length - 1] === "'") return t.slice(1, -1).replace(/''/g, "'");
  return t;
};

export interface ParsedAgentFile {
  name: string;
  description: string;
  model?: string;
  tools?: string[];
  prompt: string;
  /** Claves de la cabecera que ATALAYA no conserva (color, skills, permissionMode…). */
  extraKeys: string[];
}

/**
 * Cabecera mínima (clave: valor). Admite continuaciones indentadas, bloques plegados (`>` / `|`), comillas y listas
 * (`tools: [Read, Grep]` o una por línea con `- `). Devuelve undefined si no hay cabecera o no se puede sacar un nombre.
 */
export function parseAgentFile(raw: string, fallbackName?: string): ParsedAgentFile | undefined {
  const text = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/.exec(text);
  if (!m) return undefined;
  const fields = new Map<string, string>();
  const lists = new Map<string, string[]>();
  let last: string | undefined;
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z][\w-]*):\s?(.*)$/.exec(line);
    if (kv && !/^\s/.test(line)) {
      last = kv[1];
      // `>` y `|` solo indican cómo se pliega el bloque que sigue: no forman parte del valor.
      fields.set(last, /^[>|][+-]?$/.test(kv[2].trim()) ? '' : kv[2]);
    } else if (last && /^\s+\S/.test(line)) {
      const item = /^\s+-\s+(.*)$/.exec(line);
      if (item && (fields.get(last) ?? '') === '') lists.set(last, [...(lists.get(last) ?? []), unquote(item[1])]);
      else fields.set(last, `${fields.get(last) ?? ''} ${line.trim()}`.trim());
    }
  }
  for (const [k, v] of lists) fields.set(k, v.join(', '));
  const get = (k: string): string | undefined => {
    for (const [key, v] of fields) if (key.toLowerCase() === k) return v;
    return undefined;
  };
  const name = unquote(get('name') ?? fallbackName ?? '');
  if (!name) return undefined;
  const toolsRaw = (get('tools') ?? '').trim().replace(/^\[([\s\S]*)\]$/, '$1').trim();
  const model = unquote(get('model') ?? '');
  return {
    name,
    description: unquote(get('description') ?? ''),
    model: model || undefined,
    tools: toolsRaw ? toolsRaw.split(',').map((s) => unquote(s)).filter(Boolean) : undefined,
    prompt: m[2].trim(),
    extraKeys: [...fields.keys()].filter((k) => !KNOWN_KEYS.includes(k.toLowerCase())),
  };
}

/** Normaliza lo que escribió la persona (o trae un archivo): espacios, saltos de línea y vacíos. */
export function cleanDraft(d: AgentDraft): AgentDraft {
  return {
    name: String(d.name ?? '').trim(),
    description: String(d.description ?? '').replace(/\s+/g, ' ').trim(),
    prompt: String(d.prompt ?? '').replace(/\r\n/g, '\n').trim(),
    model: d.model || undefined,
    tools: d.tools?.length ? d.tools : undefined,
  };
}

export type DraftField = 'name' | 'description' | 'prompt' | 'model' | 'tools';

/** Qué le falta o le sobra a un agente para poder escribirse. Los mismos mensajes sirven al formulario y al servidor. */
export function agentProblems(d: AgentDraft): Partial<Record<DraftField, string>> {
  const out: Partial<Record<DraftField, string>> = {};
  if (!NAME_RE.test(d.name)) out.name = 'el nombre va en minúsculas, números y guiones (2–41 caracteres, empieza con letra)';
  if (!d.description) out.description = 'falta la descripción (cuándo debe usarse este agente)';
  else if (d.description.length > DESCRIPTION_MAX) out.description = `la descripción pasa de ${DESCRIPTION_MAX} caracteres`;
  if (!d.prompt) out.prompt = 'faltan las instrucciones del agente';
  else if (d.prompt.length > PROMPT_MAX) out.prompt = `las instrucciones pasan de ${PROMPT_MAX} caracteres`;
  if (d.model && !MODELS.includes(d.model)) out.model = 'modelo desconocido';
  if (d.tools && !d.tools.every((t) => TOOLS.includes(t))) out.tools = 'herramienta desconocida';
  return out;
}

const needsQuotes = (s: string): boolean => /[:#\n"'[\]{}>|&*!%@`]/.test(s) || /^\s|\s$/.test(s) || s === '';
const yamlLine = (s: string): string => (needsQuotes(s) ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"` : s);

/** El texto exacto del archivo que se escribe en disco. */
export function renderAgentFile(d: AgentDraft): string {
  const front = [`name: ${d.name}`, `description: ${yamlLine(d.description)}`];
  if (d.tools?.length) front.push(`tools: ${d.tools.join(', ')}`);
  if (d.model) front.push(`model: ${d.model}`);
  return `---\n${front.join('\n')}\n---\n\n${d.prompt}\n`;
}

export interface ImportedAgent {
  draft: AgentDraft;
  notes: Note[];
  /** El archivo traía cabecera `--- … ---` (si no, todo el texto se toma como instrucciones). */
  hadHeader: boolean;
}

/** Herramientas de solo lectura: lo que se deja si el archivo pide herramientas que ATALAYA no conoce (nunca «todas»). */
const SAFE_TOOLS = ['Read', 'Grep', 'Glob'];

/**
 * Convierte un `.md` ya preparado en un borrador listo para el formulario, sin inventar nada: lo que falta queda vacío
 * (y el formulario lo pide) y todo lo que se ajusta o se descarta se explica en `notes`.
 */
export function importAgentMarkdown(raw: string, filename: string): ImportedAgent {
  const base = filename.replace(/^.*[\\/]/, '').replace(/\.(md|markdown|txt)$/i, '');
  const fromFile = slugify(base);
  const parsed = parseAgentFile(raw, fromFile || undefined);
  const notes: Note[] = [];

  if (!parsed) {
    notes.push({
      es: 'El archivo no tiene cabecera (--- … ---): lo usé entero como instrucciones. Completa el nombre y para qué sirve.',
      zh: '文件没有头部信息（--- … ---）：已整体作为指令使用。请补充名称和用途。',
    });
    return { draft: cleanDraft({ name: fromFile, description: '', prompt: raw.replace(/^﻿/, '') }), notes, hadHeader: false };
  }

  let name = parsed.name;
  if (!NAME_RE.test(name)) {
    const slug = slugify(name);
    const next = NAME_RE.test(slug) ? slug : NAME_RE.test(fromFile) ? fromFile : '';
    if (next) notes.push({ es: `El nombre «${name}» no es válido tal cual: lo guardaré como «${next}».`, zh: `名称「${name}」不符合要求，将保存为「${next}」。` });
    name = next;
  }

  let tools = parsed.tools;
  if (tools) {
    const known = tools.filter((t) => TOOLS.includes(t));
    const unknown = tools.filter((t) => !TOOLS.includes(t));
    if (unknown.length) {
      notes.push({ es: `ATALAYA no conoce estas herramientas y las dejé fuera: ${unknown.join(', ')}.`, zh: `ATALAYA 不认识这些工具，已略过：${unknown.join(', ')}。` });
    }
    if (!known.length) {
      // Quitar todas equivaldría a «todas las herramientas»: se queda con solo lectura y se avisa, nunca se amplía el permiso.
      tools = SAFE_TOOLS;
      notes.push({ es: 'Ninguna de sus herramientas es conocida: dejé solo lectura (Read, Grep, Glob). Ajústalo abajo si hace falta.', zh: '其工具均无法识别：已仅保留只读（Read、Grep、Glob）。如有需要请在下方调整。' });
    } else tools = known;
  }

  let model = parsed.model;
  if (model && !MODELS.includes(model)) {
    if (model.toLowerCase() !== 'inherit') notes.push({ es: `El modelo «${model}» no es de la lista (sonnet, opus, haiku): hereda el de la sesión.`, zh: `模型「${model}」不在列表（sonnet、opus、haiku）中：将继承会话的模型。` });
    model = undefined;
  }

  if (parsed.extraKeys.length) {
    notes.push({ es: `Estos campos de la cabecera no se conservan al crear el agente: ${parsed.extraKeys.join(', ')}.`, zh: `创建智能体时不会保留头部中的这些字段：${parsed.extraKeys.join(', ')}。` });
  }

  return { draft: cleanDraft({ name, description: parsed.description, prompt: parsed.prompt, model, tools }), notes, hadHeader: true };
}
