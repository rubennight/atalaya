// Ficha de agente (ROSTER y FORJA): HTML plano en lugar del canvas de antes. El nombre en grande, su descripción en
// serif, una tabla de datos con filete y, a la derecha, el nombre en hanzi.
import { hanzi } from '../../../shared/hanzi.ts';
import { T, zhMode } from './zh.ts';
import { setShown } from './motion.ts';

export interface SheetData {
  name: string;
  description: string;
  model?: string;
  tools?: string[];
  scope?: 'user' | 'project';
  cwd?: string;
  promptLength: number;
  /** Texto que se está tecleando en la forja (para mostrar el cursor). */
  editing?: 'name' | 'description' | 'prompt';
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** Pinta la ficha en `root`; con `null` la oculta. Solo reconstruye el DOM si los datos cambiaron. */
export function renderSheet(root: HTMLElement, d: SheetData | null): void {
  if (!d) {
    // Se vacía cuando termina de salir: si se vaciara antes, la animación de salida mostraría una caja en blanco.
    setShown(root, false, 'rise', () => {
      root.replaceChildren();
      root.dataset.key = '';
    });
    return;
  }
  const key = JSON.stringify([d, zhMode.on]);
  if (root.dataset.key === key) return void setShown(root, true);
  root.dataset.key = key;

  const main = el('div', 'sh-main');
  const h2 = el('h2');
  if (d.name) h2.textContent = d.name;
  else {
    h2.className = 'empty';
    h2.textContent = T('SIN NOMBRE 未命名');
  }
  if (d.editing === 'name') h2.classList.add('typing');
  const desc = el('p', 'sh-desc');
  const descText = d.description || (d.editing === 'description' ? '' : T('Sin descripción. · 无描述。'));
  if (d.editing === 'description') desc.append(el('span', 'typing', descText));
  else desc.textContent = descText;

  const dl = el('dl');
  const row = (k: string, v: string | HTMLElement): void => {
    const dd = el('dd');
    if (typeof v === 'string') dd.textContent = v;
    else dd.append(v);
    dl.append(el('dt', undefined, k), dd);
  };
  row(T('ÁMBITO 范围'), T(d.scope === 'user' ? 'Usuario · todos tus proyectos · 用户级，所有项目' : d.scope === 'project' ? `Proyecto · ${d.cwd ?? '?'} · 项目级` : 'por decidir · 待定'));
  row(T('MODELO 模型'), d.model ?? T('hereda el de la sesión · 继承会话的模型'));
  row(T('HERRAMIENTAS 工具'), d.tools?.length ? d.tools.join(', ') : T('todas · 全部'));
  const chars = T(`${d.promptLength} caracteres · ${d.promptLength} 个字符`);
  row(T('INSTRUCCIONES 指令'), d.editing === 'prompt' ? el('span', 'typing', chars) : chars);
  const head = el('div', 'sh-head');

  // Una ficha sin nombre todavía (forja recién abierta) muestra 新 («nuevo») en vez del respaldo de un nombre vacío.
  const zh = d.name ? hanzi(d.name) : { text: '新', exact: true };
  const side = el('div', 'sh-zh hz', zh.text);
  side.lang = 'zh';
  side.title = T(zh.exact ? 'Nombre en chino · 中文名称' : 'Caracteres elegidos por el nombre: no es una traducción · 按名称选取的汉字，并非翻译');
  head.append(h2, side);
  main.append(head, desc, dl);
  root.replaceChildren(main);
  setShown(root, true);
}
