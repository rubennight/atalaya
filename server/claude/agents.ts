// Agentes de Claude Code: archivos `.md` con frontmatter en `<config>/agents/` (de usuario) y en
// `<proyecto>/.claude/agents/` (de proyecto). Se listan para poder lanzarlos con `claude --agent <nombre>` y se
// pueden crear nuevos desde ATALAYA.
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AgentDef, AgentDefInput } from '../../shared/types.ts';
import type { Account } from '../config.ts';
import { agentProblems, cleanDraft, parseAgentFile, renderAgentFile } from '../../shared/agentfile.ts';

// El formato del archivo (parseo, validación y texto escrito) vive en shared/agentfile.ts: lo usa también el formulario.
export { NAME_RE, TOOLS, MODELS, parseAgentFile } from '../../shared/agentfile.ts';
const PROMPT_PREVIEW = 1200;

export class AgentDefError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function readDir(dir: string, scope: 'user' | 'project', owner: { account?: string; cwd?: string }): AgentDef[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: AgentDef[] = [];
  for (const f of names) {
    if (!f.endsWith('.md')) continue;
    const path = join(dir, f);
    try {
      if (!statSync(path).isFile()) continue;
      const p = parseAgentFile(readFileSync(path, 'utf8'), f.slice(0, -3));
      if (!p) continue;
      out.push({
        id: `${scope}:${path}`,
        name: p.name,
        description: p.description,
        model: p.model,
        tools: p.tools,
        scope,
        ...owner,
        path,
        prompt: p.prompt.slice(0, PROMPT_PREVIEW),
        promptLength: p.prompt.length,
      });
    } catch {
      // archivo ilegible: se omite
    }
  }
  return out;
}

/** Agentes de usuario (de cada cuenta) y de proyecto (de cada carpeta conocida). */
export function listAgentDefs(accounts: Account[], cwds: string[]): AgentDef[] {
  const out: AgentDef[] = [];
  for (const a of accounts) out.push(...readDir(join(a.dir, 'agents'), 'user', { account: a.id }));
  const seen = new Set<string>();
  for (const cwd of cwds) {
    const key = process.platform === 'win32' ? resolve(cwd).toLowerCase() : resolve(cwd);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(...readDir(join(cwd, '.claude', 'agents'), 'project', { cwd }));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Valida y escribe un agente nuevo. No pisa archivos existentes. */
export function createAgentDef(accounts: Account[], input: AgentDefInput): AgentDef {
  const draft = cleanDraft(input);
  // Se rechaza con el primer problema, en el orden en que los muestra el formulario.
  const problem = Object.values(agentProblems(draft))[0];
  if (problem) throw new AgentDefError(400, problem);
  const { name, description, prompt } = draft;

  let dir: string;
  let owner: { account?: string; cwd?: string };
  if (input.scope === 'project') {
    let ok = false;
    try {
      ok = !!input.cwd && statSync(input.cwd).isDirectory();
    } catch {
      ok = false;
    }
    if (!ok) throw new AgentDefError(400, 'la carpeta del proyecto no existe');
    dir = join(input.cwd!, '.claude', 'agents');
    owner = { cwd: input.cwd };
  } else if (input.scope === 'user') {
    const acc = accounts.find((a) => a.id === input.account) ?? accounts.find((a) => a.isDefault) ?? accounts[0];
    if (!acc) throw new AgentDefError(400, 'no encuentro ninguna cuenta de Claude Code');
    dir = join(acc.dir, 'agents');
    owner = { account: acc.id };
  } else {
    throw new AgentDefError(400, 'ámbito desconocido');
  }

  const path = join(dir, `${name}.md`);
  mkdirSync(dir, { recursive: true });
  try {
    // `wx`: nunca se pisa un agente que ya existe.
    writeFileSync(path, renderAgentFile(draft), { flag: 'wx', encoding: 'utf8' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new AgentDefError(409, `ya existe un agente llamado «${name}» ahí`);
    throw err;
  }
  return {
    id: `${input.scope}:${path}`,
    name,
    description,
    model: draft.model,
    tools: draft.tools,
    scope: input.scope,
    ...owner,
    path,
    prompt: prompt.slice(0, PROMPT_PREVIEW),
    promptLength: prompt.length,
  };
}
