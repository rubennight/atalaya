// Textos en chino simplificado de la interfaz. Toda la UI es bilingüe: el español manda y el chino va debajo (o al lado).
// Aquí viven las traducciones de las cadenas fijas, indexadas por el texto español exacto; las frases con datos
// (nombres, rutas, números) se escriben como pareja es/zh en el sitio donde se generan.

/** Etiquetas de los comandos (nombre en mayúsculas → hanzi). */
export const LABEL_ZH: Record<string, string> = {
  'CAMBIAR PROYECTO': '切换项目', 'ESCRIBIR AL AGENTE': '对话', 'ABRIR TERMINAL': '终端', AGENTES: '智能体', 'NUEVA SESIÓN': '新建会话',
  AJUSTES: '设置', 'ACCIONES DEL AGENTE': '操作', VOLVER: '返回', 'MÁS': '更多', APROBAR: '批准', RECHAZAR: '拒绝', TERMINAL: '终端',
  ASUMIR: '接管', APAGAR: '关闭', CARPETA: '文件夹', RETOMAR: '恢复', CREAR: '创建', INVOCAR: '召唤', ABRIR: '打开', SONIDO: '声音',
  AUTO: '自动', CHINO: '中文', 'ESPAÑOL': '西班牙语', IDIOMA: '语言', TEMA: '主题', REGISTRO: '日志', ESTADO: '状态', 'SÍ': '是', NO: '否', CANCELAR: '取消', USUARIO: '用户', PROYECTO: '项目',
  HEREDAR: '继承', SONNET: '均衡', OPUS: '最强', HAIKU: '快速', TODAS: '全部', LECTURA: '只读', 'CÓDIGO': '代码', WEB: '网络', FORJAR: '锻造', CEREBRO: '脑',
  '(vacío)': '（空）', '(nada)': '（无）',
};

/** Explicaciones fijas de los comandos (texto español exacto → chino). */
export const HINT_ZH: Record<string, string> = {
  'Cambia a otro proyecto (carpeta) que tenga sesiones abiertas para ver sus agentes.': '切换到另一个有会话的项目（文件夹），查看其中的智能体。',
  'Mándale una instrucción o respuesta al agente seleccionado.': '向所选智能体发送指令或回复。',
  'Ventana con el Claude Code real de este agente, para trabajar directamente.': '打开该智能体真实的 Claude Code 终端窗口，直接操作。',
  'Los agentes que tienes definidos (revisor, especialista…): ver su ficha, invocarlos o crear uno.': '查看你已定义的智能体（审查员、专家等）：查看档案、召唤或新建。',
  'Abre Claude Code en una carpeta, o retoma una conversación anterior.': '在某个文件夹打开 Claude Code，或继续之前的对话。',
  'Sonido, tema claro/oscuro, avance automático y registro.': '声音、浅色/深色主题、自动播放和日志。',
  'Regresar al menú anterior.': '返回上一级菜单。',
  'La memoria de Claude Code en 3D: notas, proyectos y lo que tocan los agentes.': 'Claude Code 的记忆（3D）：笔记、项目以及智能体正在使用的内容。',
  'No hay sesiones abiertas': '没有打开的会话',
  'Envía Enter: acepta la opción marcada por defecto': '发送回车：接受默认选项。',
  'Envía Esc: rechaza o cancela': '发送 Esc：拒绝或取消。',
  'Abrir su terminal real': '打开它的真实终端。',
  'Cerrar la sesión externa y retomarla aquí': '关闭外部会话，并在此处接管。',
  'Sesión nueva de Claude Code en una carpeta': '在文件夹中新建 Claude Code 会话。',
  'Volver a una conversación anterior (claude --resume)': '回到之前的对话（claude --resume）。',
  'Forjar un agente nuevo (nombre, rol, herramientas)': '新建智能体（名称、角色、工具）。',
  'Abandonar la forja': '放弃创建。',
  'Disponible en todos tus proyectos (~/.claude/agents)': '在你的所有项目中可用（~/.claude/agents）。',
  'Primero ve a un proyecto (CAMBIAR PROYECTO)': '请先进入一个项目（「切换项目」）。',
  'Usa el modelo de la sesión': '使用会话当前的模型。',
  'Equilibrado': '性能与成本均衡。',
  'El más capaz': '能力最强。',
  'Rápido y barato': '速度快、成本低。',
  'Hereda todas las herramientas': '继承全部工具。',
  'Read, Grep, Glob: solo mira': 'Read、Grep、Glob：只能查看。',
  'Lee, edita, escribe y usa la terminal': '读取、编辑、写入并使用终端。',
  'Lee y busca en la web': '读取并搜索网页。',
  'Escribe el archivo del agente': '写入智能体文件。',
  'Abre Claude Code en la carpeta escrita': '在所填写的文件夹中打开 Claude Code。',
  'No hay conversaciones recientes': '没有最近的对话。',
  'Sonidos de teclado mecánico, sintetizados': '合成的机械键盘音效。',
  'El diálogo avanza solo': '对话自动推进。',
  'Toda la conversación del agente (tecla L)': '智能体的完整对话（按 L 键）。',
  'Resumen técnico': '技术概要。',
  'Confirmar': '确认。',
  'Cancelar': '取消。',
  'Anotaciones en chino bajo los textos': '在文本下方显示中文注释。',
  'Textos en español; si lo apagas queda el chino': '西班牙语文本；关闭后只显示中文。',
};

export const STATUS_ES = { working: 'TRABAJANDO', idle: 'EN ESPERA', waiting: 'TE NECESITA', shell: 'ESPERA SHELL' } as const;
export const STATUS_ZH = { working: '工作中', idle: '待命', waiting: '需要你', shell: '等待命令行' } as const;

/** Tiempo transcurrido en chino (pareja de `ago` en game.ts). */
export function agoZh(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return '刚刚';
  if (s < 5400) return `${Math.round(s / 60)} 分钟前`;
  if (s < 129600) return `${Math.round(s / 3600)} 小时前`;
  return `${Math.round(s / 86400)} 天前`;
}

/** Cabeceras del campo de texto (RUTA ›…): título bilingüe. */
export const WHO_ZH: Record<string, string> = {
  'RUTA ›': 'RUTA 路径 ›', 'NOMBRE ›': 'NOMBRE 名称 ›', 'CUÁNDO ›': 'CUÁNDO 用途 ›', 'ROL ›': 'ROL 指令 ›', 'TÚ ›': 'TÚ 你 ›',
  SISTEMA: 'SISTEMA 系统', FORJA: 'FORJA 锻造', AGENTES: 'AGENTES 智能体', TEMA: 'TEMA 主题', TÚ: 'TÚ 你',
};

/** Marcadores de posición de los campos (es → "es · zh"). */
export const PLACEHOLDER_ZH: Record<string, string> = {
  'minúsculas, números y guiones: revisor-codigo': '小写字母、数字和连字符，例如 revisor-codigo',
  '¿cuándo debe usarse este agente? (una frase)': '这个智能体应在何时使用？（一句话）',
  'sus instrucciones (usa \\n para saltos de línea)': '它的指令（用 \\n 表示换行）',
};

/** Avisos de validación de la forja. */
export const PROBLEM_ZH: Record<string, string> = {
  'solo minúsculas, números y guiones (2–41), empieza con letra': '只能用小写字母、数字和连字符（2–41 个），且以字母开头',
  'máximo 400 caracteres': '最多 400 个字符',
  'máximo 2000 caracteres': '最多 2000 个字符',
  'escribe una descripción': '请填写描述',
  'escribe sus instrucciones': '请填写它的指令',
  'escribe la ruta de una carpeta': '请填写文件夹路径',
};

/**
 * Interruptores de idioma (menú IDIOMA de la barra superior y ajustes CHINO / ESPAÑOL); nunca están los dos apagados.
 * `on` — anotaciones en chino: apagado, desaparece todo el chino salvo el hanzi del nombre de ATALAYA y de los agentes
 * (no son anotaciones). `es` — textos en español: apagado, todo lo que tiene traducción se ve solo en chino.
 * Lo marcado en el HTML (`.z`, `[lang=zh]`, `.es`) lo oculta el CSS; lo que se compone en cadenas pasa por `T()` / `both()`.
 */
export const zhMode = { on: true, es: true };

const HAN = '\\p{Script=Han}\\u3000-\\u303f\\uff00-\\uffef';
const FIRST_HAN = new RegExp(`[${HAN}]`, 'u');
const HAN_RUN = new RegExp(`[${HAN}][${HAN}\\s]*`, 'u');
const SEPARATORS = [' · ', ' — ', ' | ', ' / '];

function stripLine(line: string): string {
  const i = line.search(FIRST_HAN);
  if (i < 0) return line;
  const before = line.slice(0, i);
  // «texto · 中文»: si el chino va tras un separador (con a lo sumo un número en medio, como «2 个»), se corta desde ahí.
  const sep = Math.max(...SEPARATORS.map((s) => before.lastIndexOf(s)));
  if (sep >= 0 && before.length - sep <= 15) return before.slice(0, sep).trimEnd();
  // «TEMA 主题 ·»: sin separador, se quita solo el tramo chino y se conserva lo que lo rodea.
  const run = HAN_RUN.exec(line.slice(i))![0];
  const rest = line.slice(i + run.length).trimStart();
  return `${before.trimEnd()} ${rest}`.trim();
}

/** Quita las anotaciones en chino de un texto bilingüe («es · zh», «ES 中文» o una segunda línea en chino). */
export function removeZh(s: string): string {
  return s.split('\n').map(stripLine).filter((l) => l !== '').join('\n');
}

/** Una línea bilingüe reducida a su parte china; `null` si la línea no tiene chino. */
function onlyZhLine(line: string): string | null {
  const i = line.search(FIRST_HAN);
  if (i < 0) return null;
  const before = line.slice(0, i);
  // «texto · 中文» (con a lo sumo un número delante del chino, como «2 个»): se queda lo que sigue al separador.
  let sep = -1;
  let len = 0;
  for (const s of SEPARATORS) {
    const at = before.lastIndexOf(s);
    if (at > sep) [sep, len] = [at, s.length];
  }
  if (sep >= 0 && before.length - sep <= 15) return line.slice(sep + len).trim();
  // «TEMA 主题 ·»: la palabra española va pegada delante; se quita y se conserva el chino y lo que le sigue.
  return line.slice(i).trim();
}

/**
 * Quita el español de un texto bilingüe y deja el chino («es · zh», «ES 中文» o una segunda línea en chino). Lo que no
 * tiene traducción se queda en español: mejor eso que un hueco.
 */
export function removeEs(s: string): string {
  const zh = s.split('\n').map(onlyZhLine);
  if (zh.every((l) => l === null)) return s;
  return zh.filter((l): l is string => !!l).join('\n');
}

/** Texto bilingüe según los interruptores: completo, sin chino o sin español. */
export const T = (s: string): string => (!zhMode.es ? removeEs(s) : zhMode.on ? s : removeZh(s));

/** Pareja es/zh en un solo texto: el chino va en una segunda línea; solo una de las dos si la otra está apagada. */
export const both = (es: string, zh: string): string => (!zhMode.es ? zh : zhMode.on ? `${es}\n${zh}` : es);

/**
 * Trozo en español que va junto a una anotación en chino, marcado con `.es` para que el CSS lo oculte cuando el español
 * está apagado. Úsalo solo si al lado hay chino: si no, al apagarlo quedaría un hueco.
 */
export function esSpan(text: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = 'es';
  s.textContent = text;
  return s;
}
