// Nombre de un agente en chino (hanzi simplificados). Sustituye al retrato: cada agente se reconoce por sus caracteres.
// Es una función pura y determinista (misma entrada, mismos caracteres), así que sirve igual en cliente y en pruebas.
//
// Orden de preferencia para cada palabra del nombre:
//   1. los alias del juego (ARISA, NOVA…): traducción o transcripción fija;
//   2. el diccionario de palabras de oficio (code, review, seguridad…): su significado real;
//   3. un respaldo: dos caracteres de un fondo de buenos augurios elegidos por hash. NO es una traducción (el
//      nombre no significa nada en chino); `exact` lo marca para que la interfaz no lo presente como si lo fuera.
import { hash32 } from './names.ts';

/** Alias de CALLSIGNS (shared/names.ts): traducciones o transcripciones fonéticas fijas. */
const CALLSIGN_ZH: Record<string, string> = {
  arisa: '亚里沙', kai: '凯', mirai: '未来', ryo: '亮', nova: '新星', zero: '零', sora: '空', luna: '月', hiro: '浩', yuki: '雪',
  akira: '明', kira: '绮', maya: '玛雅', jin: '金', rei: '丽', saki: '纱希', daiki: '大树', neo: '新', echo: '回声', vega: '织女',
  orion: '猎户', lyra: '天琴', mika: '美香', rune: '符文', shade: '影', cipher: '密码', glitch: '故障', pixel: '像素', volt: '伏特', onyx: '玛瑙',
  nyx: '夜', kirin: '麒麟', hana: '花', tomo: '友', asuka: '飞鸟', juno: '朱诺', coda: '尾声', miko: '巫女', taka: '鹰', iris: '虹',
};

/** Palabras de oficio (español e inglés, sin tildes) → su traducción. */
const WORD_ZH: Record<string, string> = {};
const add = (zh: string, words: string): void => {
  for (const w of words.split(' ')) WORD_ZH[w] = zh;
};
add('代码', 'code codigo cod coder codificador programador developer dev');
add('审查', 'review reviewer revisor revisar revision revisiones');
add('测试', 'test tests testing tester prueba pruebas qa');
add('安全', 'security seguridad sec secure seguro');
add('审计', 'audit auditor auditoria');
add('文档', 'doc docs documentacion documentation documento');
add('前端', 'frontend front ui ux');
add('后端', 'backend back');
add('设计', 'design diseno disenador designer');
add('数据', 'data datos dato db database sql');
add('接口', 'api');
add('智能体', 'agent agente');
add('助手', 'helper ayuda ayudante asistente assistant');
add('探索', 'explore explorer explorador exploracion');
add('侦察', 'scout');
add('计划', 'plan planner planificador planning');
add('架构', 'architect arquitecto architecture arquitectura');
add('调试', 'debug debugger depurador depurar');
add('缺陷', 'bug bugs');
add('修复', 'fix fixer');
add('性能', 'perf performance rendimiento optimizer optimizador');
add('重构', 'refactor refactorizar');
add('通用', 'general generic generico');
add('写作', 'writer escritor redactor write escritura blog');
add('研究', 'research researcher investigador investigacion');
add('翻译', 'translator traductor translate traduccion');
add('文件', 'file files archivo archivos');
add('服务器', 'server servidor');
add('客户端', 'client cliente');
add('项目', 'project proyecto proj');
add('网络', 'web red network');
add('应用', 'app apps mobile movil aplicacion');
add('部署', 'deploy despliegue deployer devops release');
add('构建', 'build builder compilador compile');
add('规范', 'lint linter');
add('版本', 'git version');
add('提交', 'commit');
add('合并', 'merge');
add('脚本', 'script scripts');
add('终端', 'shell bash terminal cli');
add('主', 'main principal master maestro');
add('工作', 'worker trabajador job');
add('管理', 'manager gestor admin');
add('监控', 'monitor vigilante watch watcher');
add('守卫', 'guard guardian');
add('分析', 'analyst analista analysis analizador analyzer');
add('沙盒', 'sandbox');
add('演示', 'demo');
add('工具', 'tool tools util utils herramienta herramientas');
add('配置', 'config configuracion ajustes settings');
add('日志', 'log logs registro');
add('缓存', 'cache');
add('认证', 'auth login');
add('支付', 'payment pago pagos billing');
add('邮件', 'email correo mail');
add('聊天', 'chat');
add('搜索', 'search buscador busqueda finder');
add('赛博', 'cyber cyberdeck');
add('机器人', 'bot robot');
add('智能', 'ai ia');
add('模型', 'llm model modelo');
add('提示', 'prompt');
add('技能', 'skill skills habilidad');
add('钩子', 'hook hooks');
add('记忆', 'memory memoria');
add('游戏', 'game juego');
add('音乐', 'music musica');
add('视频', 'video');
add('图像', 'image imagen');
add('样式', 'css');
add('网页', 'html');
add('克劳德', 'claude');
add('专家', 'specialist especialista expert experto');
add('工程师', 'engineer ingeniero');
add('顾问', 'advisor consultor consultant');
add('生成', 'generator generador');
add('整理', 'organizer organizador cleaner limpiador');

/** Palabras de relleno que no aportan al nombre. */
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'the', 'of', 'and', 'my', 'mi', 'para', 'con', 'en', 'a']);

const DIGITS = '〇一二三四五六七八九';

/** Caracteres de buen agüero para el respaldo (montaña, río, dragón, luz, camino…). */
const POOL = Array.from('星月日山川风云雷火水木金土龙虎鹤鹰狼鱼花竹梅松石光影夜晨海天地心道德信义勇智仁安和明远行知真静雅玄青赤白紫墨锋岚霜');

const MAX_CHARS = 4;

export interface Hanzi {
  /** Los caracteres (1 a 4). */
  text: string;
  /** true si todo el nombre salió de alias o del diccionario; false si algún trozo es solo un respaldo. */
  exact: boolean;
}

function words(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w));
}

function fallback(word: string): string {
  const a = hash32(word) % POOL.length;
  let b = hash32(`${word}·`) % POOL.length;
  if (b === a) b = (b + 1) % POOL.length;
  return POOL[a] + POOL[b];
}

function lookup(word: string): { zh: string; exact: boolean } {
  const known = CALLSIGN_ZH[word] ?? WORD_ZH[word] ?? (word.endsWith('s') ? WORD_ZH[word.slice(0, -1)] : undefined);
  if (known) return { zh: known, exact: true };
  if (/^\d+$/.test(word)) return { zh: Array.from(word, (d) => DIGITS[Number(d)]).join(''), exact: true };
  return { zh: fallback(word), exact: false };
}

/** Nombre en hanzi de un agente, proyecto o carpeta. Un nombre sin letras devuelve «无» (nada). */
export function hanzi(name: string): Hanzi {
  const parts = words(name);
  if (!parts.length) return { text: '无', exact: true };
  let text = '';
  let exact = true;
  for (const w of parts) {
    const { zh, exact: ok } = lookup(w);
    // Un nombre entero de más de 4 caracteres deja de ser legible como emblema: se corta en la palabra anterior.
    if (text && Array.from(text + zh).length > MAX_CHARS) break;
    text += zh;
    exact = exact && ok;
  }
  return { text: Array.from(text).slice(0, MAX_CHARS).join(''), exact };
}
