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
