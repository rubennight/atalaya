// El juego: une el snapshot del servidor, el diálogo, la lista de comandos y la cabecera del agente seleccionado.
import type { AgentDef, AgentInfo, DialogueEntry, HistoryItem, LocationInfo, PtyInfo, Snapshot } from '../../shared/types.ts';
import { baseName } from '../../shared/names.ts';
import { hanzi } from '../../shared/hanzi.ts';
import { Sfx } from './audio.ts';
import { loadSettings, saveSettings, type Settings } from './settings.ts';
import { ApiError, Store, api, openDialogue, uploadFile, type LinkState } from './net.ts';
import { renderSheet, type SheetData } from './ui/sheet.ts';
import { Backlog, DialogueBox, pagesOf, type Line } from './ui/dialogue.ts';
import { SlashMenu } from './ui/slash.ts';
import { openForge, type ForgeWindow } from './ui/forge.ts';
import { openBrain, type BrainWindow } from './ui/brain.ts';
import { crossfade, setShown, staggerIn, swapIn } from './ui/motion.ts';
import { BUILTIN_COMMANDS, type SlashCommand } from '../../shared/slash.ts';
import { Menu, type MenuItem } from './ui/menu.ts';
import { currentThemeId, nextThemeId, onThemeChange, resolveTheme, setTheme, themeName, themeNameZh } from './ui/themes.ts';
import { openTerminal, type TerminalWindow } from './ui/terminal.ts';
import { openDecision, type Choice, type DecisionContent, type DecisionWindow } from './ui/decide.ts';
import { watchScreen, type ScreenWatch } from './ui/screen.ts';
import type { ScreenPrompt } from './ui/prompt.ts';
import { projectTabs } from './ui/projects.ts';
import { HINT_ZH, LABEL_ZH, PLACEHOLDER_ZH, PROBLEM_ZH, STATUS_ZH, T, WHO_ZH, agoZh, both, esSpan, zhMode } from './ui/zh.ts';

type Mode = 'root' | 'move' | 'talk' | 'agent' | 'terms' | 'launch' | 'new' | 'resume' | 'roster' | 'sheet' | 'system';

/** A dónde vuelve Esc / VOLVER desde cada menú. */
const PARENT: Record<Mode, Mode> = {
  root: 'root', move: 'root', talk: 'root', agent: 'root', terms: 'root', launch: 'root', system: 'root',
  new: 'launch', resume: 'launch', roster: 'root', sheet: 'roster',
};

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`falta #${id} en index.html`);
  return el as T;
};

const STATUS_TEXT: Record<AgentInfo['status'], string> = {
  working: 'TRABAJANDO',
  idle: 'EN ESPERA',
  waiting: 'TE NECESITA',
  shell: 'ESPERA SHELL',
};

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return 'hace un momento';
  if (s < 5400) return `hace ${Math.round(s / 60)} min`;
  if (s < 129600) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86400)} d`;
}

const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Cómo se llama un agente en pantalla: el nombre de su conversación y, si aún no tiene, su alias aleatorio. */
const nameOf = (a: AgentInfo): string => a.title?.trim() || a.name;
const enc = encodeURIComponent;

export function startGame(): void {
  const store = new Store();
  const sfx = new Sfx();
  let settings: Settings = loadSettings();
  sfx.enabled = settings.sound;
  zhMode.on = settings.zh;
  zhMode.es = settings.es;

  // ---------------------------------------------------------------- piezas
  const sheetEl = $('sheet');
  const hintEl = $('hint');
  const tagEl = $('sceneTag');
  const toastEl = $('toast');
  const heroName = $('heroName');
  const heroZh = $('heroZh');
  const statusEl = $('status');
  const statusSub = $('statusSub');
  const themeLabel = $('themeName');
  const input = $<HTMLInputElement>('say');
  const chat = $<HTMLTextAreaElement>('chat');
  const chatForm = $('chatForm');
  const chatLabel = $('chatLabel');
  const district = $('district');
  const pTabs = $('pTabs');
  let tabsKey = '';
  const dAgents = $('dAgents');
  const dSubs = $('dSubs');
  const dAgentsTitle = $('dAgentsTitle');
  const dSubsTitle = $('dSubsTitle');
  const paths = $<HTMLDataListElement>('paths');
  const backlog = new Backlog($('backlog'));

  let selLoc: string | null = null;
  let selAgent: string | null = null;
  let mode: Mode = 'root';
  let term: TerminalWindow | undefined;
  let closeDialogue: (() => void) | undefined;
  let connected: string | null = null;
  let historyItems: HistoryItem[] = [];
  let resumePage = 0;
  let movePage = 0;
  /** Ventana de decisión abierta: para un agente (su id) o para una confirmación de ATALAYA ('confirm'). */
  let decision: DecisionWindow | undefined;
  let decisionFor: string | undefined;
  /** Agentes cuya decisión pendiente se cerró sin responder: no se vuelve a abrir sola hasta que cambie su estado. */
  const dismissedWait = new Set<string>();
  /** Lector de la pantalla del agente que espera (para mostrar las opciones exactas de Claude Code). */
  let screen: { ptyId: string; watch: ScreenWatch } | undefined;
  let screenPrompt: ScreenPrompt | undefined;
  let screenReady = false;
  let screenTimer: number | undefined;
  /** Última respuesta enviada: evita reabrir la ventana con la pantalla de antes mientras Claude Code la redibuja. */
  let lastAnswer: { id: string; sig: string; at: number } | undefined;
  /** Panel flotante de ACCIONES. */
  let actionsOpen = false;
  /** A qué menú se entró durante la última fila ejecutada (para decidir si el panel se cierra). */
  let navigated: Mode | null = null;
  let defs: AgentDef[] = [];
  let rosterPage = 0;
  let sheetDef: AgentDef | undefined;
  let sheetData: SheetData | null = null;
  let forgeWin: ForgeWindow | undefined;
  let brainWin: BrainWindow | undefined;
  let inputHandler: { submit: (v: string) => void; cancel: () => void } | undefined;
  let firstSnapshot = true;
  const lastStatus = new Map<string, AgentInfo['status']>();
  let lastLink: LinkState = 'connecting';

  const snap = (): Snapshot | null => store.snapshot;
  const curLoc = (): LocationInfo | undefined => snap()?.locations.find((l) => l.id === selLoc);
  const agentsHere = (): AgentInfo[] => (snap()?.agents ?? []).filter((a) => a.location === selLoc);
  const curAgent = (): AgentInfo | undefined => snap()?.agents.find((a) => a.id === selAgent);

  const box = new DialogueBox(
    { root: $('dialogue'), who: document.querySelector('#dialogue .who') as HTMLElement, said: document.querySelector('#dialogue .said') as HTMLElement, more: document.querySelector('#dialogue .more') as HTMLElement },
    {
      onLine: () => undefined,
      onTick: () => sfx.tick((curAgent()?.seed ?? 0) % 5),
      onSpeaking: () => undefined,
    },
  );
  box.auto = settings.auto;

  /** Aviso del sistema en el diálogo: español y, debajo, chino. */
  const narr = (es: string, zh?: string, error = false): void => {
    const line: Line = { who: WHO_ZH.SISTEMA as string, kind: error ? 'system' : 'narr', text: zh ? both(es, zh) : es, error };
    backlog.add([line]);
    box.push([line]);
  };
  const fail = (e: unknown): void => {
    sfx.error();
    narr(e instanceof Error ? e.message : 'algo salió mal', e instanceof Error ? undefined : '出了点问题', true);
  };
  const setHint = (es: string, zh?: string): void => {
    hintEl.textContent = zh && zhMode.on ? `${es} · ${zh}` : es;
  };

  // ---------------------------------------------------------------- diálogo de un agente
  const toLine = (e: DialogueEntry, name: string): Line => {
    switch (e.kind) {
      case 'user':
        return { who: 'TÚ', kind: 'user', text: e.text };
      case 'agent':
        return { who: name, kind: 'agent', text: e.text };
      case 'tool': {
        const tool = e.tool ?? 'TOOL';
        const text = e.text.startsWith(`${tool}:`) ? e.text.slice(tool.length + 1).trim() : e.text;
        return { who: `▶ ${tool.toUpperCase()}`, kind: 'tool', text, ...(e.file ? { file: e.file, line: e.line } : {}) };
      }
      case 'result':
        return { who: '↳', kind: 'result', text: e.text, error: e.error };
      default:
        return { who: 'SISTEMA', kind: 'system', text: e.text, error: e.error };
    }
  };

  function connect(agentId: string | null): void {
    if (connected === agentId) return;
    closeDialogue?.();
    closeDialogue = undefined;
    connected = agentId;
    backlog.set([]);
    const a = agentId ? snap()?.agents.find((x) => x.id === agentId) : undefined;
    if (!agentId || !a) {
      box.clear();
      return;
    }
    const name = nameOf(a);
    closeDialogue = openDialogue(agentId, {
      init: (entries) => {
        const lines = entries.map((e) => toLine(e, name));
        backlog.set(lines);
        const recent = lines.slice(-40);
        // Se muestra el final de la conversación como en una terminal: la última línea va "en directo" y las anteriores,
        // ya escritas, quedan encima como historial (prompts, herramientas y resultados incluidos).
        const show = recent[recent.length - 1];
        box.setHistory(recent.slice(0, -1));
        if (show) {
          // La última intervención se lee por páginas: la primera aparece de golpe y el resto avanza sola.
          const pages = pagesOf(show);
          box.setInstant({ ...show, text: pages[0] ?? '' });
          if (pages.length > 1) box.push(pages.slice(1).map((text) => ({ ...show, text })));
        } else box.setInstant({ who: WHO_ZH.SISTEMA as string, kind: 'narr', text: both(`${name} aún no ha dicho nada. Usa el botón de terminal (bajo el clip, junto al campo de mensaje) para empezar a trabajar con este agente.`, `${name} 还没有说话。使用消息框旁回形针下方的终端按钮开始与该智能体合作。`) });
      },
      append: (entries) => {
        const lines = entries.map((e) => toLine(e, name));
        backlog.add(lines);
        box.push(lines);
      },
    });
  }

  // ---------------------------------------------------------------- selección
  function pickLocation(s: Snapshot): LocationInfo | undefined {
    const agentOf = (l: LocationInfo, st: AgentInfo['status']) => s.agents.some((a) => a.location === l.id && a.status === st);
    return s.locations.find((l) => agentOf(l, 'waiting')) ?? s.locations.find((l) => agentOf(l, 'working')) ?? s.locations[0];
  }

  function selectLocation(id: string | null, announce = true): void {
    selLoc = id;
    const loc = curLoc();
    const here = agentsHere();
    selectAgent(here.find((a) => a.status === 'waiting')?.id ?? here[0]?.id ?? null);
    loadDefs();
    if (announce) {
      if (loc) narr(`Proyecto «${loc.name}»: ${here.length === 1 ? 'hay un agente.' : `hay ${here.length} agentes.`}`, `项目「${loc.name}」：共有 ${here.length} 个智能体。`);
      else narr('Todavía no hay proyectos: no detecto sesiones de Claude Code abiertas. Usa NUEVA SESIÓN para abrir una, o RETOMAR dentro de ella para volver a una conversación.', '暂无项目：未检测到打开的 Claude Code 会话。使用「新建会话」打开一个，或在其中选择「恢复」继续之前的对话。');
    }
    refresh();
  }

  function selectAgent(id: string | null): void {
    selAgent = id;
    connect(id);
    refresh();
  }

  // ---------------------------------------------------------------- terminal y control
  function openTermFor(ptyId: string, label: string): void {
    term?.close();
    setActions(false);
    term = openTerminal({
      ptyId,
      title: T(`TERMINAL 终端 · ${label}`),
      onClose: () => {
        term = undefined;
        sfx.back();
        // Con la terminal abierta la decisión se contesta allí; al volver, si sigue pendiente, reaparece la ventana.
        syncDecision();
      },
      onError: (m) => narr(m, undefined, true),
    });
  }

  const ptyOk = (): boolean => {
    const p = snap()?.pty;
    if (p?.enabled) return true;
    narr(`No puedo abrir terminales: ${p?.reason ?? 'servidor sin conexión'}`, '无法打开终端。', true);
    sfx.error();
    return false;
  };

  /** Confirmación de ATALAYA (ASUMIR, APAGAR…): se abre en la ventana de decisión, encima de cualquier otra. */
  function ask(text: string, yes: () => void, title = '¿Procedo?'): void {
    decision?.close();
    setActions(false);
    const done = (run?: () => void) => (): void => {
      decision = undefined;
      decisionFor = undefined;
      run?.();
      syncDecision();
    };
    decisionFor = 'confirm';
    decision = openDecision(
      {
        kicker: 'ATALAYA · CONFIRMAR 确认',
        title,
        note: text,
        choices: [
          { label: 'SÍ', labelZh: '确认', key: '1', tone: 'primary', run: done(yes) },
          { label: 'NO', labelZh: '取消', key: '2', run: done(() => sfx.back()) },
        ],
      },
      done(() => sfx.back()),
    );
  }

  // ---------------------------------------------------------------- decisiones de los agentes
  const promptSig = (p: ScreenPrompt | undefined): string => (p ? `${p.question}\n${p.options.map((o) => o.label).join('\n')}` : '');

  /** Envía la elección a Claude Code y deja constancia en el diálogo. */
  function answer(a: AgentInfo, keys: string, what: string): void {
    lastAnswer = { id: a.id, sig: promptSig(screenPrompt), at: Date.now() };
    sfx.ok();
    if (a.demo) return narr(`(demo) Habrías elegido «${what}». Los agentes de la demo no reciben teclas.`, `（演示）你选择了「${what}」。演示中的智能体不会接收按键。`);
    if (!a.ptyId) return;
    void sendToPty(a.ptyId, keys);
    narr(`Respuesta enviada a ${nameOf(a)}: ${what}`, `已向 ${nameOf(a)} 发送回复：${what}`);
    // Pasado un momento se vuelve a mirar: puede que Claude Code haga otra pregunta seguida.
    window.setTimeout(syncDecision, 1600);
  }

  /** Contenido de la ventana para un agente que espera: la pregunta y las opciones tal como las dibuja Claude Code. */
  function waitContent(a: AgentInfo): DecisionContent {
    const p = a.ptyId ? screenPrompt : undefined;
    const kicker = `${nameOf(a)} · DECISIÓN 决定`;
    const title = a.waitingFor ? a.waitingFor.charAt(0).toUpperCase() + a.waitingFor.slice(1) : `${nameOf(a)} te necesita`;
    const terminal: Choice = { label: 'RESPONDER EN LA TERMINAL', labelZh: '在终端中回复', detail: 'Abre su Claude Code real para contestar a mano (por ejemplo, para escribir otra respuesta).', run: () => openTermFor(a.ptyId!, nameOf(a)) };
    const later: Choice = { label: 'DECIDIR DESPUÉS', labelZh: '稍后决定', detail: 'Cierra esta ventana; la decisión queda pendiente en ACCIONES.', run: () => dismissWait(a) };
    if (a.demo) {
      return {
        kicker,
        title,
        text: 'Bash command\n\n  mvn clean install\n\nDo you want to proceed?',
        note: 'Agente de la demo: puedes probar la ventana, pero no recibe teclas. · 演示智能体：可以试用此窗口，但它不会接收按键。',
        choices: [
          { label: 'Yes', key: '1', tone: 'primary', run: () => answer(a, '1', 'Yes') },
          { label: "Yes, and don't ask again for mvn", key: '2', run: () => answer(a, '2', "Yes, and don't ask again") },
          { label: 'No, and tell Claude what to do differently', key: '3', tone: 'danger', run: () => answer(a, '3', 'No') },
          later,
        ],
      };
    }
    if (!a.ptyId) {
      return {
        kicker,
        title,
        note: both(
          `${nameOf(a)} corre en otro terminal: desde aquí solo puedo responderle si la ASUMO (cierro esa sesión y la retomo aquí con la conversación intacta). También puedes contestar en su terminal.`,
          `${nameOf(a)} 正在另一个终端中运行：只有接管后（关闭那边的会话并在此恢复，对话保留）我才能在这里回复。你也可以在它的终端中回复。`,
        ),
        choices: [
          { label: 'ASUMIR Y RESPONDER', labelZh: '接管并回复', key: '1', tone: 'primary', detail: 'Te pediré confirmación antes de cerrar nada.', run: () => askTakeover(a, 'responderle', '回复它') },
          { label: 'LO CONTESTO EN SU TERMINAL', labelZh: '我在它的终端中回复', key: '2', run: () => dismissWait(a) },
        ],
      };
    }
    if (p) {
      return {
        kicker,
        title,
        text: p.question || undefined,
        choices: [
          ...p.options.map((o): Choice => ({
            label: o.label,
            detail: o.detail,
            key: o.n <= 9 ? String(o.n) : undefined,
            tone: o.selected ? 'primary' : /^no\b/i.test(o.label) ? 'danger' : undefined,
            // Claude Code elige la opción al pulsar su número (sin Enter): una sola tecla, sin depender del cursor.
            run: () => answer(a, String(o.n), o.label),
          })),
          terminal,
          later,
        ],
      };
    }
    return {
      kicker,
      title,
      note: 'No pude leer las opciones en su pantalla. APROBAR acepta la opción marcada por defecto (Enter) y RECHAZAR la cancela (Esc). · 无法读取屏幕上的选项。「批准」接受默认选项（回车），「拒绝」取消（Esc）。',
      choices: [
        { label: 'APROBAR', labelZh: '批准', key: '1', tone: 'primary', detail: 'Envía Enter: acepta la opción marcada.', run: () => answer(a, '\r', 'APROBAR') },
        { label: 'RECHAZAR', labelZh: '拒绝', key: '2', tone: 'danger', detail: 'Envía Esc: rechaza o cancela.', run: () => answer(a, '\x1b', 'RECHAZAR') },
        terminal,
        later,
      ],
    };
  }

  function dismissWait(a: AgentInfo): void {
    dismissedWait.add(a.id);
    sfx.back();
    setHint(`${nameOf(a)} sigue esperando: la decisión está en ACCIONES.`, `${nameOf(a)} 仍在等待：决定在「操作」中。`);
    refresh();
  }

  /** Vuelve a mostrar la decisión pendiente del agente (desde ACCIONES o el aviso). */
  function reopenWait(a: AgentInfo): void {
    dismissedWait.delete(a.id);
    lastAnswer = undefined;
    setActions(false);
    syncDecision();
  }

  /** Lee la pantalla del agente que espera; lo deja de leer en cuanto ya no hay nada que decidir. */
  function syncScreen(a: AgentInfo | undefined): void {
    const pty = a && a.status === 'waiting' && a.ptyId ? snap()?.pty.terminals.find((t) => t.id === a.ptyId && t.exitedAt === undefined) : undefined;
    if (screen && screen.ptyId !== pty?.id) {
      screen.watch.close();
      screen = undefined;
      screenPrompt = undefined;
      screenReady = false;
      window.clearTimeout(screenTimer);
    }
    if (!pty) return;
    if (screen) return screen.watch.resize(pty.cols, pty.rows);
    const watch = watchScreen(pty.id, pty.cols, pty.rows, (p) => {
      screenPrompt = p;
      screenReady = true;
      syncDecision();
    });
    if (!watch) {
      screenReady = true;
      return;
    }
    screen = { ptyId: pty.id, watch };
    // Si la pantalla tarda en llegar, la ventana se abre igual (con APROBAR/RECHAZAR) y se completa al leerla.
    screenTimer = window.setTimeout(() => {
      screenReady = true;
      syncDecision();
    }, 900);
  }

  /** Abre, actualiza o cierra la ventana de decisión según el estado del agente seleccionado. Es idempotente. */
  function syncDecision(): void {
    const a = curAgent();
    syncScreen(a);
    if (decisionFor === 'confirm') return;
    const pending = !!a && a.status === 'waiting' && !dismissedWait.has(a.id) && !term && !forgeWin && !brainWin;
    if (!pending || (a.ptyId && !screenReady)) {
      if (decision && !pending) {
        decision.close();
        decision = undefined;
        decisionFor = undefined;
      }
      return;
    }
    // Justo después de responder, la pantalla puede seguir mostrando la pregunta ya contestada: no se reabre con ella.
    if (lastAnswer?.id === a.id && (Date.now() - lastAnswer.at < 1500 || lastAnswer.sig === promptSig(screenPrompt))) {
      if (Date.now() - lastAnswer.at < 1500) window.setTimeout(syncDecision, 1600 - (Date.now() - lastAnswer.at));
      return;
    }
    const content = waitContent(a);
    if (decision?.isOpen && decisionFor === a.id) return decision.update(content);
    decision?.close();
    setActions(false);
    decisionFor = a.id;
    // Toda elección suelta la ventana antes de actuar (puede abrir otra: la confirmación de ASUMIR o la terminal).
    const wrap = (c: DecisionContent): DecisionContent => ({
      ...c,
      choices: c.choices.map((ch) => ({
        ...ch,
        run: () => {
          decision = undefined;
          decisionFor = undefined;
          ch.run();
        },
      })),
    });
    const win = openDecision(wrap(content), () => {
      decision = undefined;
      decisionFor = undefined;
      dismissWait(a);
    });
    decision = { update: (c) => win.update(wrap(c)), close: () => win.close(), get isOpen() { return win.isOpen; } };
  }

  /** Pide confirmación para asumir la sesión. Con `send`, tras asumirla entrega ese mensaje en vez de abrir la terminal. */
  function askTakeover(a: AgentInfo, why: string, whyZh: string, send?: string): void {
    if (a.demo) return narr('Este agente es de la demo: es una ilusión, no se puede controlar. (¡Pero el estilo es real!)', '此智能体来自演示：只是幻象，无法控制。（但风格是真的！）');
    if (!ptyOk()) return;
    ask(both(`${nameOf(a)} corre en otro terminal. Para ${why} debo ASUMIR el control: cerraré esa sesión y la retomaré aquí con --resume. La conversación se conserva. ¿Procedo?`, `${nameOf(a)} 正在另一个终端中运行。要${whyZh}，我必须接管：将关闭该会话，并用 --resume 在此恢复。对话会保留。是否继续？`), async () => {
      try {
        const info = await api.post<PtyInfo>(`/api/agents/${enc(a.id)}/takeover`);
        sfx.ok();
        if (send) {
          // No se abre la terminal: el servidor espera a que Claude Code dibuje su prompt (el estado "idle" del registro
          // llega ~3 s antes de eso) y solo entonces escribe el mensaje. La petición queda abierta hasta entregarlo.
          chat.value = '';
          growChat();
          narr(`Sesión de ${nameOf(a)} retomada aquí. Enviaré tu mensaje en cuanto Claude Code esté listo (unos segundos).`, `${nameOf(a)} 的会话已在此恢复。Claude Code 就绪后（几秒内）我会发送你的消息。`);
          try {
            await api.post(`/api/pty/${enc(info.id)}/send`, { text: send });
            sfx.ok();
            narr(`Mensaje enviado a ${nameOf(a)}.`, `消息已发送给 ${nameOf(a)}。`);
          } catch (e) {
            // Nada se pierde: el texto vuelve al campo (si no escribiste otra cosa mientras tanto).
            if (!chat.value) {
              chat.value = send;
              growChat();
            }
            const why = e instanceof Error ? e.message : String(e);
            narr(`No pude entregar el mensaje a ${nameOf(a)}: ${why}. Lo dejé en el campo para que lo reenvíes.`, `无法把消息发送给 ${nameOf(a)}：${why}。我已把它放回输入框，请重新发送。`, true);
            sfx.error();
          }
        } else openTermFor(info.id, nameOf(a));
      } catch (e) {
        fail(e);
      }
    });
  }

  function openTerm(): void {
    const a = curAgent();
    if (a?.ptyId) return openTermFor(a.ptyId, nameOf(a));
    // Terminales que ATALAYA ya abrió (por ejemplo, una sesión nueva que aún espera confirmar la carpeta).
    if (snap()?.pty.terminals.length) {
      enter('terms');
      return setActions(true);
    }
    if (!a) return narr('No hay ningún agente aquí. Usa NUEVA SESIÓN para abrir una.', '这里没有智能体。使用「新建会话」打开一个。');
    askTakeover(a, 'abrir su terminal', '打开它的终端');
  }

  async function sendToPty(ptyId: string, text: string, submit = false): Promise<void> {
    try {
      // Un mensaje se entrega por /send: el servidor lo limpia, mete las varias líneas como un solo pegado (si no, cada
      // salto de línea sería un Enter) y pone el Enter aparte. Las teclas sueltas (Enter, Esc) van tal cual por /input.
      if (submit) await api.post(`/api/pty/${enc(ptyId)}/send`, { text, immediate: true });
      else await api.post(`/api/pty/${enc(ptyId)}/input`, { data: text });
    } catch (e) {
      fail(e);
    }
  }

  async function sendKeys(a: AgentInfo, text: string, submit = false): Promise<void> {
    if (!a.ptyId) return askTakeover(a, 'responderle', '回复它');
    return sendToPty(a.ptyId, text, submit);
  }

  function showInput(who: string, placeholder: string, value: string, h: { submit: (v: string) => void; cancel: () => void }): void {
    inputHandler = h;
    box.hold = true;
    box.hint(WHO_ZH[who] ?? who, '');
    input.hidden = false;
    input.placeholder = T(PLACEHOLDER_ZH[placeholder] ? `${placeholder} · ${PLACEHOLDER_ZH[placeholder]}` : placeholder);
    input.value = value;
    refreshChat();
    input.focus();
  }

  function hideInput(): void {
    inputHandler = undefined;
    input.oninput = null;
    box.release();
    input.hidden = true;
    input.value = '';
    input.blur();
    refreshChat();
  }

  /** El campo fijo de chat solo existe si hay un agente real a quien escribirle y no hay otro campo abierto sobre la caja. */
  function refreshChat(): void {
    const a = curAgent();
    const off = !a || !!a.demo || !input.hidden;
    setShown(chatForm, !off);
    if (off) {
      if (document.activeElement === chat) chat.blur();
      return;
    }
    chatLabel.textContent = T(`ESCRÍBELE A ${nameOf(a!)} · 向 ${nameOf(a!)} 发送消息`);
    chat.placeholder = T('mensaje · 消息');
  }

  /** Ajusta la altura del campo al texto (hasta el máximo del CSS, 5 líneas); más allá hace scroll. */
  function growChat(): void {
    chat.style.height = 'auto';
    chat.style.height = `${chat.scrollHeight}px`;
  }

  function sendChat(): void {
    const a = curAgent();
    const text = chat.value.trim();
    if (!a || !text) return;
    if (!a.ptyId) {
      // Sin PTY propio no hay por dónde escribir: se conserva el texto, se pide ASUMIR y, al aceptar, se envía solo.
      chat.blur();
      return askTakeover(a, 'responderle', '回复它', text);
    }
    chat.value = '';
    growChat();
    slash.close();
    sfx.ok();
    void sendKeys(a, text, true);
  }

  function startTalk(a: AgentInfo): void {
    if (a.demo) return narr('(demo) Los agentes de la demo no escuchan. Abre una sesión real con NUEVA SESIÓN.', '（演示）演示中的智能体不会回应。请用「新建会话」打开真实会话。');
    if (!a.ptyId) return askTakeover(a, 'hablarle desde aquí', '在此与它对话');
    showInput('TÚ ›', `mensaje para ${nameOf(a)} — Enter envía, Esc cancela · 发给 ${nameOf(a)}，回车发送，Esc 取消`, '', {
      submit: (v) => {
        hideInput();
        if (v.trim()) void sendKeys(a, v.trim(), true);
        sfx.ok();
        box.setInstant({ who: WHO_ZH.SISTEMA as string, kind: 'narr', text: v.trim() ? both(`Mensaje enviado a ${nameOf(a)}.`, `消息已发送给 ${nameOf(a)}。`) : both('Mensaje vacío: no envié nada.', '消息为空：未发送任何内容。') });
      },
      cancel: () => {
        hideInput();
        box.clear();
      },
    });
  }

  // ---------------------------------------------------------------- menús
  /** Fila del menú. El chino de la etiqueta y de la explicación sale de los diccionarios de ui/zh.ts, salvo que `extra` lo dé. */
  const item = (label: string, tag: string, hint: string, run: () => void, extra: Partial<MenuItem> = {}): MenuItem => ({ label, tag, hint, labelZh: LABEL_ZH[label], hintZh: HINT_ZH[hint], run, ...extra });
  const back = (to: Mode = 'root'): MenuItem => item('VOLVER', '返回', 'Regresar al menú anterior.', () => enter(to), { keep: true });

  function items(): MenuItem[] {
    const s = snap();
    const a = curAgent();
    switch (mode) {
      case 'root':
        return [
          item('CAMBIAR PROYECTO', '移动', 'Cambia a otro proyecto (carpeta) que tenga sesiones abiertas para ver sus agentes.', () => enter('move')),
          item('ESCRIBIR AL AGENTE', '对话', 'Mándale una instrucción o respuesta al agente seleccionado.', () => {
            const here = agentsHere();
            if (!here.length) return narr('Aquí no hay nadie con quien hablar. NUEVA SESIÓN abre una; CAMBIAR PROYECTO te lleva a otro proyecto.', '这里没有可对话的对象。「新建会话」可打开一个；「切换项目」可前往其他项目。');
            if (here.length > 1) enter('talk');
            else startTalk(here[0]);
          }),
          // La terminal del agente se abre con el botón bajo el clip del campo de mensaje. Sin agente a quien escribirle (ese
          // campo no se ve), las terminales que ATALAYA ya abrió siguen a mano desde aquí.
          ...((!a || a.demo) && s?.pty.terminals.length ? [item('TERMINALES', '终端', 'Terminales que ATALAYA ya abrió (por ejemplo, una sesión nueva que aún arranca).', () => enter('terms'), { hintZh: 'ATALAYA 已打开的终端（例如仍在启动的新会话）。' })] : []),
          item('AGENTES', '智能体', 'Los agentes que tienes definidos (revisor, especialista…): ver su ficha, invocarlos o crear uno.', () => enter('roster')),
          item('CEREBRO', '脑', 'La memoria de Claude Code en 3D: notas, proyectos y lo que tocan los agentes.', () => openBrainWin()),
          item('NUEVA SESIÓN', '新建', 'Abre Claude Code en una carpeta, o retoma una conversación anterior.', () => enter('launch')),
          item('AJUSTES', '设置', 'Sonido, tema claro/oscuro, avance automático y registro.', () => enter('system')),
          ...(a ? [item('ACCIONES DEL AGENTE', a.status === 'waiting' ? '!' : '操作', a.status === 'waiting' ? `${nameOf(a)} espera tu decisión: ver la pregunta y elegir.` : `Terminal, asumir o apagar a ${nameOf(a)}.`, () => (a.status === 'waiting' ? reopenWait(a) : enter('agent')), { alert: a.status === 'waiting', hintZh: a.status === 'waiting' ? `${nameOf(a)} 正在等待你的决定：查看问题并选择。` : `终端、接管或关闭 ${nameOf(a)}。` })] : []),
        ];
      case 'move': {
        const locs = s?.locations ?? [];
        const per = 6;
        const pages = Math.max(1, Math.ceil(locs.length / per));
        movePage = Math.min(movePage, pages - 1);
        const list = locs.slice(movePage * per, movePage * per + per).map((l) => {
          const hasWait = s!.agents.some((x) => x.location === l.id && x.status === 'waiting');
          return item(short(l.name, 24), hasWait ? '!' : String(l.agents.length), l.cwd, () => {
            selectLocation(l.id);
            enter('root');
          }, { alert: hasWait });
        });
        if (!list.length) list.push(item('(vacío)', '', 'No hay sesiones abiertas', () => enter('root'), { disabled: true }));
        if (pages > 1) {
          list.push(item('MÁS', '▼', `Página ${movePage + 1}/${pages}`, () => {
            movePage = (movePage + 1) % pages;
            setMenu();
          }, { keep: true }));
        }
        list.push(back());
        return list;
      }
      case 'talk':
        return [
          ...agentsHere().slice(0, 6).map((x) =>
            item(short(nameOf(x), 24), x.status === 'waiting' ? '!' : x.status === 'working' ? '…' : '', `${x.title ? `${x.name} · ` : ''}${x.cwd} — ${STATUS_TEXT[x.status]}`, () => {
              selectAgent(x.id);
              enter('root');
              startTalk(x);
            }, { alert: x.status === 'waiting', hintZh: STATUS_ZH[x.status] }),
          ),
          back(),
        ];
      case 'agent': {
        if (!a) return [back()];
        const out: MenuItem[] = [];
        if (a.status === 'waiting') {
          out.push(item('DECIDIR', '决定', 'Ver la pregunta del agente y elegir una de sus opciones.', () => {
            enter('root');
            reopenWait(a);
          }, { alert: true, labelZh: '决定', hintZh: '查看智能体的问题并选择一个选项。' }));
        }
        out.push(a.ptyId ? item('TERMINAL', '终端', 'Abrir su terminal real', openTerm) : item('ASUMIR', '接管', 'Cerrar la sesión externa y retomarla aquí', () => askTakeover(a, 'controlarlo', '控制它')));
        out.push(item('APAGAR', '关闭', `Cerrar la sesión de ${nameOf(a)}`, () => {
          if (a.demo) return narr('Es un agente de demostración: no hay nada que apagar.', '这是演示智能体：无需关闭。');
          ask(both(`¿Apago la sesión de ${nameOf(a)}? El proceso de Claude Code se cerrará (la conversación queda guardada y se puede RETOMAR).`, `要关闭 ${nameOf(a)} 的会话吗？Claude Code 进程将结束（对话已保存，之后可以恢复）。`), async () => {
            try {
              await api.post(`/api/agents/${enc(a.id)}/stop`);
              narr(`${nameOf(a)} se desconecta.`, `${nameOf(a)} 已断开。`);
            } catch (e) {
              fail(e);
            }
          });
        }, { hintZh: `关闭 ${nameOf(a)} 的会话。` }));
        out.push(back());
        return out;
      }
      case 'terms': {
        const terms = [...(s?.pty.terminals ?? [])].reverse().slice(0, 5);
        const list = terms.map((t) => {
          const ag = s!.agents.find((x) => x.id === t.agentId);
          const label = ag ? short(nameOf(ag), 24) : short(baseName(t.cwd), 24);
          return item(label, t.exitedAt !== undefined ? 'fin' : '终端', `${t.cwd}${t.resumed ? ' (retomada)' : ''}${ag ? '' : ' — arrancando'}`, () => {
            enter('root');
            openTermFor(t.id, ag ? nameOf(ag) : baseName(t.cwd));
          });
        });
        if (a && !a.ptyId && !a.demo) list.push(item('ASUMIR', '接管', `Controlar a ${nameOf(a)} desde aquí`, () => askTakeover(a, 'abrir su terminal', '打开它的终端'), { hintZh: `在此控制 ${nameOf(a)}。` }));
        list.push(back());
        return list;
      }
      case 'launch':
        return [
          item('CARPETA', '打开', 'Sesión nueva de Claude Code en una carpeta', () => enter('new')),
          item('RETOMAR', '恢复', 'Volver a una conversación anterior (claude --resume)', () => enter('resume')),
          back(),
        ];
      case 'roster': {
        const per = 5;
        const pages = Math.max(1, Math.ceil(defs.length / per));
        rosterPage = Math.min(rosterPage, pages - 1);
        const list = defs.slice(rosterPage * per, rosterPage * per + per).map((d) =>
          item(short(d.name, 24), d.scope === 'user' ? 'U' : 'P', `${d.description || 'sin descripción'} (${d.scope === 'user' ? 'de usuario' : d.cwd ?? 'de proyecto'})`, () => {
            sheetDef = d;
            enter('sheet');
          }, { onFocus: () => (sheetData = toSheet(d)) }),
        );
        const blank = (): void => {
          sheetData = { name: '', description: '', promptLength: 0 };
        };
        list.push(item('CREAR', '创建', 'Un formulario con todo a la vista: nombre, para qué sirve, instrucciones y herramientas', () => openForgeForm(), { onFocus: blank, hintZh: '一个表单一次看全：名称、用途、指令和工具。' }));
        list.push(item('IMPORTAR', '导入', 'Ya tengo el archivo .md del agente: lo subo y solo completo lo que falte', () => forgeFile.click(), { onFocus: blank, hintZh: '已有智能体的 .md 文件：上传后只需补全缺少的部分。' }));
        if (pages > 1) list.push(item('MÁS', '▼', `Página ${rosterPage + 1}/${pages}`, () => {
          rosterPage = (rosterPage + 1) % pages;
          setMenu();
        }, { keep: true }));
        list.push(back());
        return list;
      }
      case 'sheet': {
        const d = sheetDef;
        if (!d) return [back('roster')];
        return [
          item('INVOCAR', '召唤', `Abrir una sesión con «${d.name}» en la carpeta que elijas`, () => {
            showInput('RUTA ›', `carpeta donde invocar a ${d.name} — Enter abre · 召唤 ${d.name} 的文件夹，回车打开`, d.cwd ?? curLoc()?.cwd ?? '', {
              submit: (v) => void launchAgent(d, v.trim()),
              cancel: () => {
                hideInput();
                describe(d);
              },
            });
          }, { hintZh: `在你选择的文件夹中用「${d.name}」开启会话。` }),
          back('roster'),
        ];
      }
      case 'new': {
        const known = (s?.locations ?? []).slice(0, 4).map((l) => item(short(l.name, 24), '→', l.cwd, () => {
          input.value = l.cwd;
          input.focus();
        }, { keep: true }));
        return [...known, item('ABRIR', '打开', 'Abre Claude Code en la carpeta escrita', () => inputHandler?.submit(input.value)), back('launch')];
      }
      case 'resume': {
        const per = 6;
        const pages = Math.max(1, Math.ceil(historyItems.length / per));
        resumePage = Math.min(resumePage, pages - 1);
        const list = historyItems.slice(resumePage * per, resumePage * per + per).map((h) =>
          item(short(baseName(h.cwd), 24), '续', `${short(h.title, 60)} · ${h.cwd} · ${ago(h.updatedAt)}`, async () => {
            if (!ptyOk()) return;
            try {
              const info = await api.post<PtyInfo>('/api/pty', { cwd: h.cwd, account: h.account, resume: h.sessionId, cols: 120, rows: 32 });
              enter('root');
              sfx.ok();
              openTermFor(info.id, baseName(h.cwd));
            } catch (e) {
              fail(e);
            }
          }),
        );
        if (!list.length) list.push(item('(nada)', '', 'No hay conversaciones recientes', () => enter('root'), { disabled: true }));
        if (pages > 1) {
          list.push(item('MÁS', '▼', `Página ${resumePage + 1}/${pages}`, () => {
            resumePage = (resumePage + 1) % pages;
            setMenu();
          }, { keep: true }));
        }
        list.push(back('launch'));
        return list;
      }
      case 'system': {
        const onoff = (b: boolean) => (b ? '■' : '□');
        return [
          item('SONIDO', onoff(settings.sound), 'Sonidos de teclado mecánico, sintetizados', () => toggle('sound')),
          item('AUTO', onoff(settings.auto), 'El diálogo avanza solo', () => toggle('auto')),
          item('CHINO', onoff(settings.zh), 'Anotaciones en chino bajo los textos', () => toggle('zh')),
          item('ESPAÑOL', onoff(settings.es), 'Textos en español; si lo apagas queda el chino', () => toggle('es')),
          item('TEMA', '主题', `Tema: ${themeName(currentThemeId())} (clic para el siguiente)`, cycleTheme, { hintZh: `主题：${themeNameZh(currentThemeId())}（点击切换到下一个）` }),
          item('REGISTRO', '日志', 'Toda la conversación del agente (tecla L)', () => {
            enter('root');
            backlog.toggle(true);
          }),
          item('ESTADO', 'i', 'Resumen técnico', showStatus),
          back(),
        ];
      }
    }
  }

  const menu = new Menu($('menu'), {
    onMove: () => sfx.move(),
    onOk: () => {
      sfx.ok();
      navigated = null;
    },
    // El panel se cierra tras una acción; sigue abierto si la fila entró en otro menú o es de las que se repiten
    // (VOLVER, MÁS, los interruptores de AJUSTES).
    onDone: (it) => {
      if (it.keep || (navigated && navigated !== 'root') || (!navigated && mode === 'system')) return;
      setActions(false);
    },
    onHover: (it) => {
      // La explicación de cada comando ya se ve en su fila; aquí solo se limpia algún aviso anterior.
      setHint('');
      it?.onFocus?.();
    },
  });

  /** Título y una frase que explica en qué menú estás y qué se espera de ti. */
  const MODE_INFO: Record<Mode, { title: string; zh: string; lead: string; leadZh: string }> = {
    root: { title: 'ACCIONES', zh: '指令', lead: 'Elige qué quieres hacer. Usa las flechas y Enter, o pulsa el número de la fila.', leadZh: '选择你要做的事：用方向键和回车，或直接按行号。' },
    move: { title: 'CAMBIAR PROYECTO', zh: '切换项目', lead: 'Cada proyecto (carpeta) tiene sus propios agentes. El número es cuántos hay; «!» = alguien te necesita.', leadZh: '每个项目（文件夹）都有自己的智能体。数字是智能体数量；「!」表示有人需要你。' },
    talk: { title: '¿CON QUIÉN?', zh: '对话', lead: 'Hay varios agentes en este proyecto. Elige a quién quieres escribirle.', leadZh: '此项目中有多个智能体，请选择你要对话的对象。' },
    agent: { title: 'ACCIONES DEL AGENTE', zh: '操作', lead: 'Qué hacer con el agente seleccionado.', leadZh: '对所选智能体可执行的操作。' },
    terms: { title: 'TERMINALES ABIERTAS', zh: '终端', lead: 'Terminales que ATALAYA ya abrió. Elige una para verla.', leadZh: 'ATALAYA 已打开的终端。选择一个查看。' },
    launch: { title: 'NUEVA SESIÓN', zh: '新建会话', lead: 'Empieza a trabajar con Claude Code: en una carpeta nueva o continuando una conversación.', leadZh: '开始使用 Claude Code：在新文件夹中，或继续之前的对话。' },
    new: { title: 'CARPETA', zh: '文件夹', lead: 'Escribe la ruta del proyecto en el campo de arriba (o elige una conocida) y pulsa ABRIR.', leadZh: '在上方输入项目路径（或选择已知项目），然后点击「打开」。' },
    resume: { title: 'RETOMAR', zh: '恢复', lead: 'Tus conversaciones recientes con Claude Code. Elige una para continuarla.', leadZh: '你最近与 Claude Code 的对话。选择一个继续。' },
    roster: { title: 'AGENTES', zh: '智能体', lead: 'Agentes definidos en tu equipo. U = de usuario (todos tus proyectos), P = de un proyecto. Elige uno para ver su ficha, crea uno nuevo o importa un .md que ya tengas.', leadZh: '你已定义的智能体。U = 用户级（所有项目），P = 项目级。选择一个查看档案、新建一个，或导入已有的 .md。' },
    sheet: { title: 'FICHA', zh: '档案', lead: 'Este es el agente que elegiste.', leadZh: '这是你选择的智能体。' },
    system: { title: 'AJUSTES', zh: '设置', lead: 'Preferencias de la interfaz y estado del sistema.', leadZh: '界面偏好与系统状态。' },
  };
  const menuTitle = $('menuTitle');
  const menuLead = $('menuLead');
  function paintMenuHead(): void {
    const info = MODE_INFO[mode];
    const zh = document.createElement('span');
    zh.lang = 'zh';
    zh.textContent = info.zh;
    menuTitle.replaceChildren(esSpan(info.title), ' ', zh);
    const z = document.createElement('span');
    z.className = 'z';
    z.lang = 'zh';
    z.textContent = info.leadZh;
    menuLead.replaceChildren(esSpan(info.lead), z);
  }

  function setMenu(cursor = 0): void {
    paintMenuHead();
    menu.set(items(), cursor);
  }

  /** Cambia de menú. */
  function enter(next: Mode): void {
    hideInput();
    mode = next;
    navigated = next;
    if (next !== 'roster' && next !== 'sheet') sheetData = null;
    if (next === 'roster') {
      rosterPage = 0;
      sheetData = null;
      void api
        .get<{ items: AgentDef[] }>('/api/agent-defs')
        .then((r) => {
          defs = r.items;
          if (mode === 'roster') setMenu();
        })
        .catch(fail);
      box.setInstant({ who: WHO_ZH.AGENTES as string, kind: 'narr', text: both('Estos son los agentes de Claude Code que ya existen (U = de usuario, P = de proyecto). Elige uno para ver su ficha, crea uno nuevo con CREAR o importa un .md con IMPORTAR.', '这些是已存在的 Claude Code 智能体（U = 用户级，P = 项目级）。选择一个查看档案，或用「创建」新建、用「导入」导入 .md。') });
    }
    if (next === 'sheet' && sheetDef) {
      sheetData = toSheet(sheetDef);
      describe(sheetDef);
    }
    if (next === 'move') movePage = 0;
    if (next === 'resume') {
      resumePage = 0;
      historyItems = [];
      setHint('buscando conversaciones recientes…', '正在查找最近的对话…');
      void api
        .get<{ items: HistoryItem[] }>('/api/history')
        .then((r) => {
          historyItems = r.items;
          if (mode === 'resume') setMenu();
        })
        .catch(fail);
    }
    if (next === 'new') {
      void api
        .get<{ items: HistoryItem[] }>('/api/history')
        .then((r) => {
          const set = new Set<string>([...(snap()?.locations ?? []).map((l) => l.cwd), ...r.items.map((h) => h.cwd)]);
          paths.textContent = '';
          for (const p of set) paths.append(new Option(p));
        })
        .catch(() => undefined);
      input.setAttribute('list', 'paths');
      showInput('RUTA ›', 'carpeta del proyecto, p. ej. C:\\Users\\tu\\proyecto — Enter abre · 项目文件夹，回车打开', curLoc()?.cwd ?? '', {
        submit: (v) => void createSession(v.trim()),
        cancel: () => {
          enter('launch');
          box.clear();
        },
      });
    } else {
      input.removeAttribute('list');
    }
    if (next === 'system') showStatus();
    setMenu();
  }

  // ---------------------------------------------------------------- roster y forja de agentes
  const toSheet = (d: AgentDef): SheetData => ({ name: d.name, description: d.description, model: d.model, tools: d.tools, scope: d.scope, cwd: d.cwd, promptLength: d.promptLength });

  /** Muestra la ficha en el diálogo, paginada. */
  function describe(d: AgentDef): void {
    // El prompt de un subagente suele ser Markdown: se muestra con su formato, en una sola pieza.
    const text = `${d.description || T('Sin descripción. / 无描述。')}\n\n${d.prompt}`.slice(0, 6000);
    box.setInstant({ who: d.name.toUpperCase(), kind: 'agent', text });
  }

  async function launchAgent(d: AgentDef, cwd: string): Promise<void> {
    if (!cwd) return setHint('⚠ escribe la ruta de una carpeta', PROBLEM_ZH['escribe la ruta de una carpeta']);
    if (!ptyOk()) return;
    try {
      const info = await api.post<PtyInfo>('/api/pty', { cwd, agent: d.name, account: d.account, cols: 120, rows: 32 });
      hideInput();
      sfx.ok();
      box.clear();
      narr(`${d.name} se conecta en ${cwd}. Aparecerá en el proyecto en unos segundos.`, `${d.name} 正在 ${cwd} 中连接，几秒后将出现在项目中。`);
      openTermFor(info.id, d.name);
    } catch (e) {
      fail(e);
    }
  }

  /** Ventana CEREBRO: la memoria de Claude Code en 3D. */
  function openBrainWin(): void {
    if (brainWin || forgeWin || term || decision?.isOpen) return;
    setActions(false);
    sfx.ok();
    brainWin = openBrain({
      snapshot: () => store.snapshot,
      onClose: () => {
        brainWin = undefined;
        syncDecision();
      },
    });
  }

  /** Formulario de CREAR AGENTE (ventana modal). `file`: un .md ya elegido para importar. */
  function openForgeForm(file?: File): void {
    if (forgeWin) return;
    const loc = curLoc();
    setActions(false);
    forgeWin = openForge({
      project: loc ? { name: loc.name, cwd: loc.cwd } : undefined,
      existing: defs,
      file,
      create: (input) => api.post<AgentDef>('/api/agent-defs', input),
      onClose: () => {
        forgeWin = undefined;
        syncDecision();
      },
      onDone: (def) => {
        defs = [...defs.filter((d) => d.id !== def.id), def];
        paintDistrict();
        sfx.ok();
        sheetDef = def;
        enter('sheet');
        setActions(true);
        narr(`Agente «${def.name}» creado en ${def.path}`, `智能体「${def.name}」已创建于 ${def.path}`);
      },
    });
  }

  async function createSession(cwd: string): Promise<void> {
    if (!cwd) return narr('Escribe la ruta de una carpeta.', '请输入文件夹路径。', true);
    if (!ptyOk()) return;
    try {
      const info = await api.post<PtyInfo>('/api/pty', { cwd, cols: 120, rows: 32 });
      hideInput();
      mode = 'root';
      setMenu();
      sfx.ok();
      box.clear();
      narr(`Sesión nueva en ${cwd}. Aparecerá en el proyecto en unos segundos.`, `已在 ${cwd} 新建会话，几秒后将出现在项目中。`);
      openTermFor(info.id, baseName(cwd));
    } catch (e) {
      fail(e);
    }
  }

  function toggle(key: keyof Settings): void {
    settings = { ...settings, [key]: !settings[key] };
    // Nunca los dos idiomas apagados: apagar uno cuando el otro ya lo estaba enciende el otro (cambia de idioma).
    if (key === 'zh' && !settings.zh && !settings.es) settings.es = true;
    if (key === 'es' && !settings.es && !settings.zh) settings.zh = true;
    saveSettings(settings);
    sfx.enabled = settings.sound;
    box.auto = settings.auto;
    if (key === 'zh' || key === 'es') applyZh();
    if (key === 'subs') {
      applyPanels();
      sfx.ok();
    }
    menu.refresh(items());
  }

  /**
   * Columna de SUBAGENTES (junto a los agentes activos). El CSS anima la apertura y el cierre a partir de `data-subs` en
   * <html> (el mismo que fija theme-boot.ts al cargar); `inert` saca del foco y de los lectores de pantalla lo cerrado.
   */
  function applyPanels(): void {
    document.documentElement.dataset.subs = settings.subs ? 'on' : 'off';
    $('dSubsCol').inert = !settings.subs;
    const b = $('navSubs');
    b.textContent = `SUBAGENTES · ${settings.subs ? 'SÍ' : 'NO'}`;
    b.setAttribute('aria-pressed', String(settings.subs));
  }

  /** Panel flotante de ACCIONES: se despliega sobre la página desde el botón de abajo a la derecha. */
  const fab = $('fab');
  const menuPanel = $('menuPanel');
  function setActions(open: boolean): void {
    if (actionsOpen === open) return;
    actionsOpen = open;
    fab.setAttribute('aria-expanded', String(open));
    setShown(menuPanel, open, 'drop');
    if (open) {
      setMenu(menu.cursor);
      // El foco entra en la fila marcada: así las flechas, Enter y Tab siguen el panel sin tocar el ratón.
      requestAnimationFrame(() => menuPanel.querySelector<HTMLElement>('.slot.on')?.focus({ preventScroll: true }));
    } else if (menuPanel.contains(document.activeElement)) fab.focus({ preventScroll: true });
  }

  /**
   * Aplica los interruptores de idioma (chino y español). El CSS oculta lo marcado (`data-zh`, `data-es`); lo compuesto en
   * cadenas se repinta aquí. El hanzi del nombre de ATALAYA y de los agentes no se toca. Los mensajes ya escritos en el
   * diálogo se quedan como están.
   */
  function applyZh(announce = true): void {
    zhMode.on = settings.zh;
    zhMode.es = settings.es;
    const apply = (): void => {
      document.documentElement.dataset.zh = settings.zh ? 'on' : 'off';
      document.documentElement.dataset.es = settings.es ? 'on' : 'off';
      // El menú IDIOMA se escribe siempre en los dos idiomas (`.hz`): si no, quien apagó uno no sabría volver.
      const langRow = (id: string, es: string, zh: string, on: boolean): void => {
        const b = $(id);
        const z = dEl('span', 'hz', zh);
        z.lang = 'zh';
        b.replaceChildren(`${es} `, z, ` · ${on ? 'SÍ 是' : 'NO 否'}`);
        b.setAttribute('aria-checked', String(on));
      };
      langRow('navZh', 'CHINO', '中文', settings.zh);
      langRow('navEs', 'ESPAÑOL', '西班牙语', settings.es);
      // Tooltips estáticos del HTML: se guarda el texto completo la primera vez y se muestra con o sin chino.
      for (const el of document.querySelectorAll<HTMLElement>('[title]:not(#heroZh)')) {
        el.dataset.tz ??= el.title;
        el.title = T(el.dataset.tz);
      }
      paintThemeName();
      districtKey = '';
      refresh();
    };
    // Con la persona delante el cambio se funde; al arrancar se aplica sin más.
    if (announce) crossfade(apply);
    else apply();
    if (!announce) return;
    sfx.ok();
    narr(
      !settings.es ? 'Interfaz solo en chino.' : settings.zh ? 'Español con anotaciones en chino.' : 'Interfaz solo en español.',
      !settings.es ? '界面仅显示中文。' : settings.zh ? '西班牙语并附中文注释。' : undefined,
    );
  }

  /** Pasa al siguiente tema (Auto → Claro → Oscuro) y lo anuncia; lo usan el botón de la cabecera y el menú SISTEMA. */
  function cycleTheme(): void {
    // El id se calcula antes: el cambio real ocurre dentro del fundido cruzado, un fotograma más tarde.
    const id = nextThemeId();
    crossfade(() => {
      setTheme(id);
      menu.refresh(items());
    });
    const t = resolveTheme(id);
    box.setInstant({ who: WHO_ZH.TEMA as string, kind: 'narr', text: both(`${themeName(id)}: ${t.note}.`, `${themeNameZh(id)}：${t.noteZh}。`) });
  }

  function showStatus(): void {
    const s = snap();
    if (!s) return narr('Sin conexión con el servidor.', '与服务器断开连接。', true);
    const accounts = s.accounts.map((a) => `${a.id}${a.ok ? '' : ' (sin sesiones)'}`).join(', ') || 'ninguna';
    const accountsZh = s.accounts.map((a) => `${a.id}${a.ok ? '' : '（无会话）'}`).join('、') || '无';
    box.setInstant({
      who: WHO_ZH.SISTEMA as string,
      kind: 'narr',
      text: both(
        `ATALAYA v${s.version}${s.demo ? ' [DEMO]' : ''}. Cuentas: ${accounts}. Terminales: ${s.pty.enabled ? 'listos' : `apagados — ${s.pty.reason ?? '?'}`}.`,
        `ATALAYA v${s.version}${s.demo ? '［演示］' : ''}。账户：${accountsZh}。终端：${s.pty.enabled ? '就绪' : `已关闭 — ${s.pty.reason ?? '?'}`}。`,
      ),
    });
  }

  // ---------------------------------------------------------------- proyecto actual: agentes y subagentes
  const normPath = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  let districtKey = '';
  /** Proyecto del que se pintaron las filas por última vez: solo un cambio de proyecto dispara la entrada escalonada. */
  let districtLoc: string | null = null;

  /** Carga las definiciones de agentes (archivos .md) para mostrar los subagentes del proyecto. */
  function loadDefs(): void {
    void api
      .get<{ items: AgentDef[] }>('/api/agent-defs')
      .then((r) => {
        defs = r.items;
        paintDistrict();
      })
      .catch(() => undefined);
  }

  const dEl = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  /** Nota de una línea en español con su chino debajo. */
  const dNote = (es: string, zh: string): HTMLElement => {
    const li = dEl('li', 'dnote');
    li.append(esSpan(es));
    const z = dEl('span', 'z', zh);
    z.lang = 'zh';
    li.append(z);
    return li;
  };
  const sectionTitle = (el: HTMLElement, text: string, zh: string): void => {
    const z = dEl('span', undefined, zh);
    z.lang = 'zh';
    el.replaceChildren(esSpan(text), ' ', z);
  };

  /** Fila común: hanzi a la izquierda; nombre, qué hace y datos a la derecha. */
  function dRow(name: string, kicker: string | undefined, what: string, meta: string, on: boolean, click: () => void, metaZh = '', zhOf = name): HTMLElement {
    const li = dEl('li');
    const b = dEl('button', `drow${on ? ' on' : ''}`);
    b.type = 'button';
    const dz = dEl('span', 'dz hz', hanzi(zhOf).text);
    dz.lang = 'zh';
    const body = dEl('span', 'db');
    const dn = dEl('span', 'dn', name);
    if (kicker) dn.append(dEl('small', undefined, kicker));
    const dm = dEl('span', 'dm', metaZh ? undefined : meta);
    if (metaZh) {
      dm.append(esSpan(meta));
      const z = dEl('span', 'z', metaZh);
      z.lang = 'zh';
      dm.append(z);
    }
    body.append(dn, dEl('span', 'dd', what), dm);
    b.append(dz, body);
    b.addEventListener('click', click);
    li.append(b);
    return li;
  }

  /** Pestañas de proyectos: nombre y número de agentes de cada uno. Solo se reconstruyen si cambia algo. */
  function paintTabs(): void {
    const s = snap();
    const tabs = s ? projectTabs(s.locations, s.agents) : [];
    setShown(pTabs, tabs.length > 0);
    const key = JSON.stringify([selLoc, tabs, zhMode.on]);
    if (key === tabsKey) return;
    tabsKey = key;
    pTabs.replaceChildren(...tabs.map((t) => {
      const b = dEl('button', `ptab${t.id === selLoc ? ' on' : ''}${t.waiting ? ' wait' : ''}`);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(t.id === selLoc));
      b.tabIndex = t.id === selLoc ? 0 : -1;
      b.dataset.id = t.id;
      const state = [`${t.count} agente${t.count === 1 ? '' : 's'}`, t.working ? `${t.working} trabajando` : '', t.waiting ? `${t.waiting} te necesita${t.waiting === 1 ? '' : 'n'}` : ''].filter(Boolean).join(' · ');
      b.title = T(`${t.cwd} — ${state} · ${t.count} 个智能体`);
      b.append(dEl('span', 'pn', t.label), dEl('span', 'pc', String(t.count)));
      if (t.waiting) b.append(dEl('span', 'pw', '!'));
      b.addEventListener('click', () => {
        if (t.id === selLoc) return;
        selectLocation(t.id, false);
        sfx.move();
      });
      return b;
    }));
  }

  // Flechas entre pestañas (patrón de tablist): mueven el foco y cambian de proyecto.
  pTabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    e.stopPropagation();
    const all = [...pTabs.querySelectorAll<HTMLButtonElement>('.ptab')];
    const i = all.findIndex((b) => b === document.activeElement);
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
    const id = all[j]?.dataset.id;
    if (!id) return;
    selectLocation(id, false);
    sfx.move();
    pTabs.querySelector<HTMLButtonElement>(`.ptab[data-id="${CSS.escape(id)}"]`)?.focus();
  });

  /** Agentes que corren en el proyecto y subagentes definidos para él (más los de usuario). Solo se reconstruye si cambia algo. */
  function paintDistrict(): void {
    const loc = curLoc();
    setShown(district, !!loc);
    $('navSubs').hidden = !loc;
    if (!loc) {
      districtLoc = null;
      return;
    }
    const here = agentsHere();
    const cwd = normPath(loc.cwd);
    const project = defs.filter((d) => d.scope === 'project' && d.cwd && normPath(d.cwd) === cwd);
    const user = defs.filter((d) => d.scope === 'user');
    const key = JSON.stringify([loc.id, selAgent, here.map((a) => [a.id, a.status, a.title, a.waitingFor, a.role, !!a.ptyId, ago(a.updatedAt)]), project.map((d) => [d.id, d.description]), user.map((d) => d.id), sheetDef?.id]);
    if (key === districtKey) return;
    districtKey = key;

    sectionTitle(dAgentsTitle, `AGENTES ACTIVOS · ${here.length}`, '运行中的智能体');
    const rows: HTMLElement[] = here.map((a) => {
      // Con título, el alias pasa a ser el antetítulo y debajo va la carpeta; sin título, el alias es el nombre.
      const what = T(a.status === 'waiting' && a.waitingFor ? `Espera tu respuesta: ${a.waitingFor} · 等待你的回复` : a.title ? a.cwd : 'Conversación sin nombre todavía · 尚未命名的对话');
      const meta = [STATUS_TEXT[a.status], ago(a.updatedAt), a.ptyId ? 'controlado desde aquí' : 'terminal externo', a.role ? `rol: ${a.role}` : ''].filter(Boolean).join(' · ');
      const metaZh = [STATUS_ZH[a.status], agoZh(a.updatedAt), a.ptyId ? '由此处控制' : '外部终端', a.role ? `角色：${a.role}` : ''].filter(Boolean).join(' · ');
      return dRow(nameOf(a), a.title ? a.name : undefined, what, meta, a.id === selAgent, () => {
        selectAgent(a.id);
        sfx.move();
        $('dialogue').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, metaZh, a.name);
    });
    if (!rows.length) rows.push(dNote('Nadie está trabajando aquí ahora. Abre una sesión con NUEVA SESIÓN.', '这里目前没有智能体在工作。请用「新建会话」开启一个。'));
    dAgents.replaceChildren(...rows);

    sectionTitle(dSubsTitle, `SUBAGENTES · ${project.length + user.length}`, '子智能体');
    const subRow = (d: AgentDef): HTMLElement => {
      const meta = [d.model ?? 'modelo heredado', d.tools?.length ? `${d.tools.length} herramientas` : 'todas las herramientas'].join(' · ');
      const metaZh = [d.model ?? '继承模型', d.tools?.length ? `${d.tools.length} 个工具` : '全部工具'].join(' · ');
      return dRow(d.name, T(d.scope === 'user' ? 'USUARIO 用户' : 'PROYECTO 项目'), d.description || T('Sin descripción. · 无描述。'), meta, sheetDef?.id === d.id, () => {
        sheetDef = d;
        enter('sheet');
        setActions(true);
        sfx.ok();
        sheetEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, metaZh);
    };
    const subs: HTMLElement[] = project.map(subRow);
    if (!project.length) subs.push(dNote('Este proyecto no define subagentes propios (carpeta .claude/agents). Puedes crear uno en AGENTES → CREAR.', '此项目没有自己的子智能体（.claude/agents 文件夹）。可在「智能体 → 创建」中新建。'));
    if (user.length) {
      subs.push(dEl('li', 'dsplit', T('De usuario · disponibles en todos tus proyectos · 用户级 · 所有项目可用')));
      subs.push(...user.slice(0, 5).map(subRow));
      if (user.length > 5) {
        const more = dEl('li', 'dnote');
        const btn = dEl('button', 'lnk', T(`Ver los ${user.length - 5} restantes en AGENTES → · 在「智能体」中查看其余 ${user.length - 5} 个`));
        btn.type = 'button';
        btn.addEventListener('click', () => {
          enter('roster');
          setActions(true);
        });
        more.append(btn);
        subs.push(more);
      }
    }
    dSubs.replaceChildren(...subs);
    // Las filas entran escalonadas al llegar a un proyecto; los repintados por cambios de estado no las animan.
    if (districtLoc !== loc.id) {
      districtLoc = loc.id;
      staggerIn([...dAgents.children, ...dSubs.children], 34, 12);
    }
  }

  // ---------------------------------------------------------------- cabecera: agente, hanzi y estado
  function refresh(): void {
    const s = snap();
    const loc = curLoc();
    const a = curAgent();
    const n = agentsHere().length;
    // Donde otras interfaces pondrían un retrato, el agente se identifica por su nombre en hanzi.
    // El hanzi sale del alias (estable): renombrar la conversación no le cambia la identidad al agente.
    const zh = a ? hanzi(a.name) : { text: '瞭望', exact: true };
    // El nombre y el hanzi reaparecen con un deslizamiento suave solo cuando cambian (otro agente, otro proyecto).
    const newName = a ? short(nameOf(a), 60) : 'ATALAYA';
    if (heroName.textContent !== newName) {
      heroName.textContent = newName;
      swapIn(heroName);
    }
    if (heroZh.textContent !== zh.text) {
      heroZh.textContent = zh.text;
      swapIn(heroZh);
    }
    heroZh.dataset.len = String(Math.min(4, Array.from(zh.text).length));
    heroZh.title = T(a && !zh.exact ? 'Caracteres elegidos por el nombre: no es una traducción · 按名称选取的汉字，并非翻译' : 'Nombre en chino · 中文名称');
    const place = document.createElement('span');
    place.textContent = T(loc ? `${loc.name} · ${n} agente${n === 1 ? '' : 's'} · ${n} 个智能体` : 'sin señal · 无信号');
    tagEl.replaceChildren(place);
    refreshChat();
    paintTabs();
    paintDistrict();
    // línea de estado bajo la cabecera
    if (!s || lastLink === 'offline') {
      statusEl.className = 'led off';
      statusEl.textContent = T('■ SIN ENLACE · 无连接');
      statusSub.textContent = T('reconectando… · 正在重连…');
    } else if (a) {
      statusEl.className = `led ${a.status}`;
      statusEl.textContent = T(`● ${STATUS_TEXT[a.status]} · ${STATUS_ZH[a.status]}`);
      statusSub.textContent = a.status === 'waiting' && a.waitingFor ? a.waitingFor : `${a.ptyId ? '[CTRL] ' : ''}${a.title ?? baseName(a.cwd)}`;
    } else {
      statusEl.className = 'led';
      statusEl.textContent = T('○ SIN AGENTE · 无智能体');
      statusSub.textContent = T(s.demo ? 'modo demo · 演示模式' : 'sin proyectos · 暂无项目');
    }
    if (mode === 'root' || mode === 'move' || mode === 'talk' || mode === 'agent' || mode === 'terms') menu.refresh(items());
    fab.classList.toggle('alert', agentsHere().some((x) => x.status === 'waiting'));
    brainWin?.refresh();
    syncDecision();
  }

  // ---------------------------------------------------------------- alertas
  let titleBlink: number | undefined;
  function alertWaiting(a: AgentInfo): void {
    sfx.alert();
    const loc = snap()?.locations.find((l) => l.id === a.location);
    setShown(toastEl, true, 'toast');
    toastEl.textContent = T(`▲ ${nameOf(a)} (${loc?.name ?? '?'}) te necesita · 需要你`);
    toastEl.onclick = () => {
      setShown(toastEl, false, 'toast');
      if (selLoc !== a.location) selectLocation(a.location, false);
      selectAgent(a.id);
      reopenWait(a);
    };
    window.setTimeout(() => {
      setShown(toastEl, false, 'toast');
    }, 9000);
    if (a.id === selAgent) narr(`▲ ${nameOf(a)} necesita tu atención${a.waitingFor ? `: ${a.waitingFor}` : '.'}`, `${nameOf(a)} 需要你的关注${a.waitingFor ? `：${a.waitingFor}` : '。'}`);
    if (document.hidden && titleBlink === undefined) {
      let on = false;
      titleBlink = window.setInterval(() => {
        on = !on;
        document.title = on ? '(!) ATALAYA' : 'ATALAYA';
      }, 900);
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && titleBlink !== undefined) {
      window.clearInterval(titleBlink);
      titleBlink = undefined;
      document.title = 'ATALAYA';
    }
  });

  // ---------------------------------------------------------------- snapshot
  store.on((s, link) => {
    lastLink = link;
    if (!s) return refresh();
    const alreadyRunning = !firstSnapshot;
    for (const a of s.agents) {
      if (alreadyRunning && a.status === 'waiting' && lastStatus.get(a.id) !== 'waiting') alertWaiting(a);
      if (a.status !== 'waiting') dismissedWait.delete(a.id);
      lastStatus.set(a.id, a.status);
    }
    const alive = new Set(s.agents.map((a) => a.id));
    for (const id of [...lastStatus.keys()]) if (!alive.has(id)) lastStatus.delete(id);

    if (firstSnapshot) {
      firstSnapshot = false;
      const target = pickLocation(s);
      narr(
        s.agents.length
          ? `Enlace establecido. Detecto ${s.agents.length} agente${s.agents.length === 1 ? '' : 's'} en ${s.locations.length} proyecto${s.locations.length === 1 ? '' : 's'}.`
          : 'Enlace establecido. No detecto sesiones abiertas de Claude Code.',
        s.agents.length ? `连接已建立。在 ${s.locations.length} 个项目中检测到 ${s.agents.length} 个智能体。` : '连接已建立。未检测到打开的 Claude Code 会话。',
      );
      selectLocation(target?.id ?? null, false);
      return;
    }
    if (!selLoc || !s.locations.some((l) => l.id === selLoc)) {
      const next = pickLocation(s);
      selectLocation(next?.id ?? null, true);
      return;
    }
    const loc = curLoc()!;
    if (!selAgent || !agentsHere().some((a) => a.id === selAgent)) selectAgent(agentsHere()[0]?.id ?? null);
    refresh();
  });

  // ---------------------------------------------------------------- entradas del usuario
  $('dialogue').addEventListener('click', () => box.advance());
  $('backlog').addEventListener('click', () => backlog.toggle(false));

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') inputHandler?.submit(input.value);
    else if (e.key === 'Escape') inputHandler?.cancel();
  });

  $('chatGo').addEventListener('click', sendChat);
  // ---------------------------------------------------------------- menú "/" y adjuntos del campo de mensaje
  const commandsByAgent = new Map<string, SlashCommand[]>();
  const slash = new SlashMenu($('slash'), chat, () => {
    const custom = commandsByAgent.get(selAgent ?? '') ?? [];
    const taken = new Set(custom.map((c) => c.name));
    return [...custom, ...BUILTIN_COMMANDS.filter((c) => !taken.has(c.name))];
  });
  /** Comandos propios del agente (carpetas commands/ y skills/ de su cuenta y proyecto); se piden una vez por agente. */
  function loadCommands(a: AgentInfo): void {
    if (commandsByAgent.has(a.id)) return;
    commandsByAgent.set(a.id, []);
    api
      .get<{ items: SlashCommand[] }>(`/api/agents/${enc(a.id)}/commands`)
      .then((r) => {
        commandsByAgent.set(a.id, r.items);
        slash.update();
      })
      .catch(() => undefined);
  }
  chat.addEventListener('input', () => {
    growChat();
    const a = curAgent();
    if (a && chat.value.startsWith('/')) loadCommands(a);
    slash.update();
  });
  chat.addEventListener('blur', () => slash.close());

  /** Inserta texto donde está el cursor del campo, separado por un espacio del que ya hubiera. */
  function insertAtCursor(text: string): void {
    const s = chat.selectionStart ?? chat.value.length;
    const e = chat.selectionEnd ?? s;
    const before = chat.value.slice(0, s);
    const lead = before && !/\s$/.test(before) ? ' ' : '';
    chat.value = `${before}${lead}${text}${chat.value.slice(e)}`;
    const pos = before.length + lead.length + text.length;
    chat.setSelectionRange(pos, pos);
    chat.dispatchEvent(new Event('input'));
  }

  /**
   * Adjunta archivos: el navegador no revela la ruta original de un archivo elegido, así que se sube una copia a una
   * carpeta temporal del equipo y el mensaje cita esa ruta con `@` (Claude Code lee imágenes y archivos por ruta).
   */
  async function attachFiles(files: File[]): Promise<void> {
    if (!files.length) return;
    const btn = $<HTMLButtonElement>('chatAttach');
    btn.disabled = true;
    chatForm.classList.add('busy');
    const refs: string[] = [];
    for (const f of files) {
      try {
        const r = await uploadFile(f);
        refs.push(r.path.includes(' ') ? `@"${r.path}"` : `@${r.path}`);
      } catch (err) {
        narr(`No pude adjuntar «${f.name || 'archivo'}»: ${err instanceof Error ? err.message : String(err)}`, `无法添加「${f.name || '文件'}」。`, true);
        sfx.error();
      }
    }
    btn.disabled = false;
    chatForm.classList.remove('busy');
    if (refs.length) {
      insertAtCursor(`${refs.join(' ')} `);
      sfx.ok();
    }
    chat.focus();
  }
  const chatFile = $<HTMLInputElement>('chatFile');
  $('chatAttach').addEventListener('click', () => chatFile.click());
  $('chatTerm').addEventListener('click', () => {
    sfx.ok();
    openTerm();
  });
  chatFile.addEventListener('change', () => {
    void attachFiles([...(chatFile.files ?? [])]);
    chatFile.value = '';
  });
  // Pegar una captura (Ctrl+V con una imagen en el portapapeles) o arrastrar archivos sobre el campo también los adjunta.
  chat.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    void attachFiles(files);
  });
  const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');
  chatForm.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    chatForm.classList.add('drop');
  });
  chatForm.addEventListener('dragleave', () => chatForm.classList.remove('drop'));
  chatForm.addEventListener('drop', (e) => {
    chatForm.classList.remove('drop');
    if (!hasFiles(e)) return;
    e.preventDefault();
    void attachFiles([...(e.dataTransfer?.files ?? [])]);
  });
  // IMPORTAR: el selector de archivos abre el formulario ya rellenado con lo que traiga el .md.
  const forgeFile = $<HTMLInputElement>('forgeFile');
  forgeFile.addEventListener('change', () => {
    const f = forgeFile.files?.[0];
    forgeFile.value = '';
    if (f) openForgeForm(f);
  });
  // En AGENTES también vale soltar un .md sobre la página (el campo de mensaje tiene su propio manejo de archivos).
  document.addEventListener('dragover', (e) => {
    if (mode === 'roster' && !forgeWin && e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (mode !== 'roster' || forgeWin || !e.dataTransfer?.types.includes('Files')) return;
    const f = [...e.dataTransfer.files].find((x) => /\.(md|markdown)$/i.test(x.name));
    if (!f) return;
    e.preventDefault();
    openForgeForm(f);
  });
  $('navLog').addEventListener('click', () => backlog.toggle());
  $('navBrain').addEventListener('click', () => openBrainWin());
  $('navTheme').addEventListener('click', cycleTheme);
  $('navZh').addEventListener('click', () => toggle('zh'));
  $('navEs').addEventListener('click', () => toggle('es'));
  // IDIOMA se despliega al pasar el ratón (CSS); el clic lo deja abierto para pantallas táctiles y teclado.
  const navLang = $('navLang');
  const navLangBtn = $('navLangBtn');
  const setLangOpen = (open: boolean): void => {
    navLang.classList.toggle('open', open);
    navLangBtn.setAttribute('aria-expanded', String(open));
  };
  navLangBtn.addEventListener('click', () => setLangOpen(!navLang.classList.contains('open')));
  document.addEventListener('click', (e) => {
    if (!navLang.contains(e.target as Node)) setLangOpen(false);
  });
  navLang.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    setLangOpen(false);
    navLangBtn.focus();
  });

  // Alt+Q en cualquier parte abre la terminal del agente seleccionado (como el botón bajo el clip). Se escucha en
  // captura y se registra antes que el de la terminal: con la terminal abierta no hace nada y es ella quien se cierra.
  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || (e.key.toLowerCase() !== 'q' && e.code !== 'KeyQ')) return;
    if (term || forgeWin || brainWin || decision?.isOpen) return;
    e.preventDefault();
    sfx.ok();
    openTerm();
  }, true);
  fab.addEventListener('click', () => {
    sfx.move();
    setActions(!actionsOpen);
  });
  $('menuClose').addEventListener('click', () => {
    sfx.back();
    setActions(false);
  });
  // Un clic fuera del panel lo cierra (salvo en otra ventana: terminal, formulario o decisión, que van encima).
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as HTMLElement | null;
    if (!actionsOpen || !t || menuPanel.contains(t) || fab.contains(t) || t.closest('.tmodal')) return;
    setActions(false);
  }, true);
  $('navSubs').addEventListener('click', () => toggle('subs'));
  applyPanels();
  const paintThemeName = (): void => {
    themeLabel.textContent = T(`${themeName(currentThemeId())} · ${themeNameZh(currentThemeId())}`);
  };
  onThemeChange(paintThemeName);
  paintThemeName();
  // Estado inicial del interruptor (botón, tooltips y cadenas) sin anuncios.
  applyZh(false);

  chat.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (slash.handleKey(e)) return;
    // Enter envía; Shift+Enter inserta una línea nueva. `isComposing` evita enviar al confirmar un candidato del IME
    // (pinyin, etc.), que también usa Enter.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendChat();
    }
    else if (e.key === 'Escape') chat.blur();
  });

  document.addEventListener('keydown', (e) => {
    if (term || forgeWin || brainWin || decision?.isOpen || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    // Con una fila o un botón enfocado, Enter y Espacio ya los atiende el propio botón: si también los tratáramos aquí,
    // la acción se ejecutaría dos veces.
    if (tag === 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) return;
    switch (e.key) {
      // Con el panel ACCIONES cerrado, sus teclas no hacen nada a ciegas: P (o el botón flotante) lo abre.
      case 'ArrowUp':
        if (!actionsOpen) return;
        menu.move(-1);
        break;
      case 'ArrowDown':
        if (!actionsOpen) return;
        menu.move(1);
        break;
      case 'Enter':
        if (!actionsOpen) return;
        menu.activate();
        break;
      case 'p':
      case 'P':
        sfx.move();
        setActions(!actionsOpen);
        break;
      case 'Escape':
        if (backlog.visible) backlog.toggle(false);
        else if (actionsOpen && mode === 'root') {
          sfx.back();
          setActions(false);
        } else if (mode !== 'root') {
          sfx.back();
          enter(PARENT[mode]);
          box.clear();
        }
        break;
      case ' ':
        box.advance();
        break;
      case 'l':
      case 'L':
        backlog.toggle();
        break;
      case 'b':
      case 'B':
        openBrainWin();
        break;
      // Tab se deja al navegador (así se llega a todos los botones con teclado); A salta al siguiente agente.
      case 'a':
      case 'A': {
        const here = agentsHere();
        if (here.length > 1) {
          const i = here.findIndex((a) => a.id === selAgent);
          selectAgent(here[(i + 1) % here.length].id);
          sfx.move();
        }
        break;
      }
      case '/':
        if (chatForm.hidden) return;
        chat.focus();
        // Con el campo vacío la barra se escribe aquí y abre el menú de comandos; con texto, solo se enfoca.
        if (!chat.value) {
          chat.value = '/';
          chat.dispatchEvent(new Event('input'));
        }
        break;
      default:
        if (/^[1-9]$/.test(e.key) && actionsOpen) menu.activate(Number(e.key) - 1);
        else return;
    }
    e.preventDefault();
  });

  // ---------------------------------------------------------------- arranque
  box.clear();
  setMenu();
  // La ficha solo se reconstruye si sus datos cambian (renderSheet compara), así que sondear es barato.
  window.setInterval(() => renderSheet(sheetEl, sheetData), 120);
  store.connect();
}
