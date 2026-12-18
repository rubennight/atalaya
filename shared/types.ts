// Contrato entre el servidor y la interfaz. Solo tipos: este archivo se borra por completo al ejecutarse.

/** Estado de un agente, tal como lo informa el registro de sesiones de Claude Code. */
export type AgentStatus = 'working' | 'idle' | 'waiting' | 'shell';

export interface AgentInfo {
  /** `${cuenta}:${sessionId}` */
  id: string;
  sessionId: string;
  account: string;
  pid: number;
  cwd: string;
  /** LocationInfo.id */
  location: string;
  /** Alias cyberpunk estable (se deriva del sessionId). */
  name: string;
  /** Semilla para dibujar el personaje. */
  seed: number;
  status: AgentStatus;
  waitingFor?: string;
  /** Nombre que Claude Code le dio a la sesión (si lo hay). */
  title?: string;
  /** Agente personalizado (`claude --agent x`). */
  role?: string;
  startedAt?: number;
  updatedAt: number;
  version?: string;
  /** Si ATALAYA controla esta sesión desde un pseudo-terminal propio. */
  ptyId?: string;
  demo?: boolean;
}

/** Un proyecto: una carpeta de proyecto con una o más sesiones abiertas. */
export interface LocationInfo {
  id: string;
  cwd: string;
  name: string;
  seed: number;
  agents: string[];
}

export interface AccountInfo {
  id: string;
  dir: string;
  ok: boolean;
  error?: string;
}

export interface PtyInfo {
  id: string;
  pid: number;
  cwd: string;
  account: string;
  /** Se completa cuando el registro de Claude Code ya muestra la sesión. */
  agentId?: string;
  resumed?: string;
  /** Agente de Claude Code con el que se lanzó (`--agent`). */
  agentName?: string;
  startedAt: number;
  exitedAt?: number;
  exitCode?: number;
  /** Tamaño actual del pseudo-terminal: la interfaz lo necesita para reproducir su pantalla y leer las decisiones. */
  cols: number;
  rows: number;
}

export interface PtyStatus {
  enabled: boolean;
  reason?: string;
  claudeBin?: string;
  terminals: PtyInfo[];
}

export interface Snapshot {
  at: number;
  version: string;
  demo: boolean;
  locations: LocationInfo[];
  agents: AgentInfo[];
  accounts: AccountInfo[];
  pty: PtyStatus;
}

export type DialogueKind = 'user' | 'agent' | 'tool' | 'result' | 'system';

export interface DialogueEntry {
  id: string;
  at: number;
  kind: DialogueKind;
  text: string;
  tool?: string;
  error?: boolean;
  /** Ruta del archivo que toca una herramienta de archivo (Read, Write, Edit…), tal como la da Claude Code. */
  file?: string;
  /** Línea donde empieza (solo `Read` con `offset`). */
  line?: number;
}

export interface HistoryItem {
  sessionId: string;
  account: string;
  cwd: string;
  title: string;
  updatedAt: number;
}

/** Definición de un agente de Claude Code: un `.md` con frontmatter en `agents/` (de usuario o de proyecto). */
export interface AgentDef {
  /** `${scope}:${ruta}` */
  id: string;
  name: string;
  description: string;
  model?: string;
  /** Sin definir = todas las herramientas. */
  tools?: string[];
  scope: 'user' | 'project';
  /** Cuenta dueña (ámbito usuario). */
  account?: string;
  /** Carpeta del proyecto (ámbito proyecto). */
  cwd?: string;
  path: string;
  /** Instrucciones (recortadas para la vista previa). */
  prompt: string;
  promptLength: number;
}

export interface AgentDefInput {
  name: string;
  description: string;
  prompt: string;
  scope: 'user' | 'project';
  account?: string;
  cwd?: string;
  model?: string;
  tools?: string[];
}

// ---------------------------------------------------------------- CEREBRO: la memoria de Claude Code

/** Tipo de una nota: los cuatro de la memoria de Claude Code, más los CLAUDE.md, el índice MEMORY.md y lo que no se reconoce. */
export type NoteType = 'user' | 'feedback' | 'project' | 'reference' | 'instructions' | 'index' | 'unknown';

export interface BrainNote {
  /** `${cuenta}|${carpeta}|${archivo}`: el servidor lo busca en su propia lectura, nunca lo convierte en ruta. */
  id: string;
  name: string;
  description: string;
  type: NoteType;
  /** id del BrainGroup. */
  group: string;
  /** Ruta absoluta: solo para emparejarla con los archivos que tocan los agentes (la API es local). */
  path: string;
  /** ids de las notas a las que apunta ([[x]] o, en un índice, sus enlaces), ya resueltos. */
  links: string[];
  /** true si MEMORY.md la lista, o si su carpeta no tiene MEMORY.md. */
  indexed: boolean;
  lines: number;
  updatedAt: number;
}

/** Una carpeta de memoria (un proyecto) o la memoria global de una cuenta. */
export interface BrainGroup {
  id: string;
  label: string;
  cwd?: string;
  account: string;
}

export type ProblemKind = 'broken-link' | 'not-indexed' | 'index-missing-file' | 'index-too-long' | 'no-description' | 'no-type';

export interface BrainProblem {
  kind: ProblemKind;
  group: string;
  noteId?: string;
  text: string;
  textZh: string;
}

export interface BrainMemory {
  groups: BrainGroup[];
  notes: BrainNote[];
  problems: BrainProblem[];
}

export interface BrainNoteText {
  id: string;
  path: string;
  text: string;
}

export type TouchAction = 'read' | 'edit' | 'write';

/** Un archivo que un agente leyó o modificó, sacado de su transcript. */
export interface Touch {
  agentId: string;
  action: TouchAction;
  path: string;
  at: number;
}
