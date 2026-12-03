// Formulario de CREAR AGENTE. Sustituye al asistente paso a paso: todo está a la vista en una sola ventana, con
// validación mientras escribes, una vista previa del archivo que se va a escribir y la opción de importar un `.md` que ya
// tengas. Un archivo importado rellena y «pliega» lo que trae completo: solo se pide lo que falta o es imprescindible
// (dónde vivirá el agente). Todo el texto de un archivo importado es dato no confiable: solo entra por `value`/`textContent`.
import {
  DESCRIPTION_MAX,
  MODELS,
  PROMPT_MAX,
  TOOLS,
  agentProblems,
  cleanDraft,
  importAgentMarkdown,
  renderAgentFile,
  slugify,
  type AgentDraft,
  type DraftField,
  type Note,
} from '../../../shared/agentfile.ts';
import type { AgentDef, AgentDefInput } from '../../../shared/types.ts';
import { FORGE_TEMPLATES } from './forge-templates.ts';
import { modalIn, modalOut } from './motion.ts';
import { esSpan } from './zh.ts';

/** Un `.md` de agente real pesa unos pocos KB; más de esto casi seguro no es lo que se buscaba (y evita leer archivos enormes). */
const MAX_FILE = 200_000;

type Scope = 'user' | 'project';
type Problem = DraftField | 'scope' | 'toolsEmpty' | 'exists';

export interface ForgeOptions {
  /** Proyecto en el que estás ahora, si hay uno (habilita el ámbito PROYECTO). */
  project?: { name: string; cwd: string };
  /** Agentes que ya existen: para avisar de un nombre repetido antes de enviar nada. */
  existing: AgentDef[];
  /** Archivo `.md` con el que arrancar (por ejemplo el que se eligió en IMPORTAR). */
  file?: File;
  /** Escribe el agente en el servidor. Debe lanzar con `status` y `message` si falla. */
  create(input: AgentDefInput): Promise<AgentDef>;
  onDone(def: AgentDef): void;
  onClose(): void;
}

export interface ForgeWindow {
  close(): void;
}

const TOOL_PRESETS: Array<{ label: string; zh: string; hint: string; tools: string[] | null }> = [
  { label: 'TODAS', zh: '全部', hint: 'Hereda todas las herramientas', tools: null },
  { label: 'LECTURA', zh: '只读', hint: 'Read, Grep, Glob: solo mira', tools: ['Read', 'Grep', 'Glob'] },
  { label: 'CÓDIGO', zh: '代码', hint: 'Lee, edita, escribe y usa la terminal', tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'] },
  { label: 'WEB', zh: '网络', hint: 'Lee y busca en la web', tools: ['Read', 'WebSearch', 'WebFetch'] },
];

const TOOL_INFO: Record<string, string> = {
  Read: 'Leer archivos', Grep: 'Buscar texto en el código', Glob: 'Buscar archivos por nombre', Edit: 'Editar archivos', MultiEdit: 'Varias ediciones a la vez',
  Write: 'Crear o sobrescribir archivos', Bash: 'Ejecutar comandos en la terminal', WebSearch: 'Buscar en la web', WebFetch: 'Leer páginas web',
  Task: 'Delegar en otros agentes', NotebookEdit: 'Editar notebooks', TodoWrite: 'Llevar una lista de tareas',
};
/** Las que pueden cambiar cosas en tu equipo: se marcan para que la elección sea consciente. */
const RISKY = new Set(['Edit', 'MultiEdit', 'Write', 'Bash', 'NotebookEdit']);

const MODEL_CHOICES: Array<{ id: string; label: string; zh: string; hint: string }> = [
  { id: '', label: 'HEREDAR', zh: '继承', hint: 'Usa el modelo de la sesión' },
  { id: 'sonnet', label: 'SONNET', zh: '均衡', hint: 'Equilibrado' },
  { id: 'opus', label: 'OPUS', zh: '最强', hint: 'El más capaz' },
  { id: 'haiku', label: 'HAIKU', zh: '快速', hint: 'Rápido y barato' },
];

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** Texto en español con su anotación en chino (la oculta el interruptor CHINO). `block`: el chino va en una línea aparte. */
const bi = (es: string, zh: string, block = false): HTMLElement => {
  const s = h('span');
  s.append(esSpan(es));
  const z = h('span', block ? 'z' : 'zi');
  z.lang = 'zh';
  z.textContent = block ? zh : ` ${zh}`;
  s.append(z);
  return s;
};

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const normPath = (p: string): string => p.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();

const LABELS: Record<string, [string, string]> = {
  name: ['nombre', '名称'],
  description: ['para qué sirve', '用途'],
  prompt: ['instrucciones', '指令'],
  scope: ['dónde vivirá', '存放位置'],
  toolsEmpty: ['al menos una herramienta', '至少一个工具'],
  tools: ['herramientas', '工具'],
  model: ['modelo', '模型'],
  exists: ['un nombre que no esté ya usado', '未被占用的名称'],
};

export function openForge(opts: ForgeOptions): ForgeWindow {
  const prevFocus = document.activeElement as HTMLElement | null;

  // ------------------------------------------------------------ estado
  const st = {
    name: '',
    description: '',
    prompt: '',
    scope: undefined as Scope | undefined,
    model: '',
    /** null = todas las herramientas. */
    tools: null as Set<string> | null,
    /** Campos que vinieron completos de un archivo: se muestran plegados. */
    fromFile: new Set<DraftField>(),
    touched: new Set<Problem>(),
    attempted: false,
    dirty: false,
    file: '',
    notes: [] as Note[],
    provided: [] as Array<[string, string]>,
    importError: undefined as Note | undefined,
    busy: false,
    serverError: undefined as { field: 'name' | 'general'; text: string } | undefined,
    confirmDiscard: false,
    closing: false,
  };

  const draft = (): AgentDraft =>
    cleanDraft({
      name: slugify(st.name),
      description: st.description,
      prompt: st.prompt,
      model: st.model || undefined,
      tools: st.tools ? TOOLS.filter((t) => st.tools!.has(t)) : undefined,
    });

  const taken = (name: string): boolean =>
    !!st.scope &&
    opts.existing.some((d) => d.name === name && d.scope === st.scope && (st.scope === 'user' || (!!d.cwd && !!opts.project && normPath(d.cwd) === normPath(opts.project.cwd))));

  const problems = (): Partial<Record<Problem, string>> => {
    const d = draft();
    const p: Partial<Record<Problem, string>> = agentProblems(d);
    if (st.tools && st.tools.size === 0) p.toolsEmpty = 'elige al menos una herramienta (o TODAS)';
    if (!st.scope) p.scope = 'elige dónde vivirá el agente';
    else if (!p.name && taken(d.name)) p.exists = `ya existe un agente llamado «${d.name}» ahí`;
    return p;
  };

  // ------------------------------------------------------------ estructura
  const overlay = h('div', 'tmodal fmodal');
  const win = h('div', 'twin fwin');
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-modal', 'true');
  win.setAttribute('aria-labelledby', 'forgeTitle');
  overlay.append(win);

  const bar = h('div', 'tbar');
  const title = h('span', 'ttitle');
  title.id = 'forgeTitle';
  title.append(bi('CREAR AGENTE', '创建智能体'));
  const closeBtn = h('button', 'tbtn', 'x');
  closeBtn.type = 'button';
  closeBtn.title = 'Cerrar (Esc)';
  closeBtn.setAttribute('aria-label', 'Cerrar');
  bar.append(title, closeBtn);

  const body = h('div', 'fbody');

  // --- importar un .md
  const imp = h('section', 'fimport');
  const impHead = h('h3', 'fimp-t');
  impHead.append(bi('¿YA TIENES EL ARCHIVO DEL AGENTE?', '已有智能体文件？'));
  const impText = h('p', 'fimp-p');
  impText.append(bi('Suelta aquí tu .md o elígelo: rellenaré los campos y solo te preguntaré lo que falte.', '把 .md 拖到这里或选择文件：我会自动填写，只询问缺少的部分。', true));
  const fileInput = h('input');
  fileInput.type = 'file';
  fileInput.accept = '.md,.markdown,.txt,text/markdown,text/plain';
  fileInput.hidden = true;
  const pick = h('button', 'fbtn');
  pick.type = 'button';
  pick.append(bi('ELEGIR ARCHIVO .md', '选择文件'));
  const notesBox = h('div', 'fnotes');
  notesBox.setAttribute('aria-live', 'polite');
  imp.append(impHead, impText, pick, fileInput, notesBox);

  // --- plantillas
  const tpl = h('section', 'ftpl');
  const tplLabel = h('p', 'ftpl-t');
  tplLabel.append(bi('O empieza desde una plantilla (luego la editas):', '或从模板开始（之后可修改）：'));
  const tplRow = h('div', 'fchips');
  for (const t of FORGE_TEMPLATES) {
    const b = h('button', 'fchip');
    b.type = 'button';
    b.title = t.hint;
    b.append(bi(t.label, t.labelZh));
    b.addEventListener('click', () => {
      st.name = t.draft.name;
      st.description = t.draft.description;
      st.prompt = t.draft.prompt;
      st.model = t.draft.model ?? '';
      st.tools = t.draft.tools && t.draft.tools.length < TOOLS.length ? new Set(t.draft.tools) : null;
      st.dirty = true;
      st.fromFile.clear();
      pushInputs();
      sync();
      nameInput.focus();
    });
    tplRow.append(b);
  }
  tpl.append(tplLabel, tplRow);

  // --- campos
  interface Field {
    root: HTMLElement;
    control: HTMLElement;
    err: HTMLElement;
    sum: HTMLElement;
    sumText: HTMLElement;
    edit: HTMLButtonElement;
  }
  const field = (num: string, es: string, zh: string, hintEs?: string, hintZh?: string): Field => {
    const root = h('section', 'ff');
    const head = h('div', 'fh');
    head.append(h('span', 'fn', num));
    const t = h('h3', 'ft');
    t.append(bi(es, zh));
    head.append(t);
    if (hintEs) {
      const hint = h('p', 'fhint');
      hint.append(bi(hintEs, hintZh ?? '', true));
      head.append(hint);
    }
    const control = h('div', 'fc');
    const err = h('p', 'ferr');
    err.setAttribute('role', 'alert');
    const sum = h('div', 'fsum');
    const sumText = h('span', 'fsum-t');
    const edit = h('button', 'flink');
    edit.type = 'button';
    edit.append(bi('EDITAR', '编辑'));
    sum.append(h('span', 'fok', '✓'), sumText, edit);
    root.append(head, sum, control, err);
    return { root, control, err, sum, sumText, edit };
  };

  const fName = field('1', 'NOMBRE', '名称', 'Cómo lo llamarás. Puedes escribirlo como quieras: lo convierto a minúsculas y guiones.', '想怎么写都可以：会自动转换为小写和连字符。');
  const nameInput = h('input', 'fin');
  nameInput.type = 'text';
  nameInput.autocomplete = 'off';
  nameInput.spellcheck = false;
  nameInput.placeholder = 'Revisor de código';
  nameInput.maxLength = 80;
  nameInput.setAttribute('aria-label', 'Nombre del agente');
  const slugOut = h('p', 'fslug');
  fName.control.append(nameInput, slugOut);

  const fDesc = field('2', '¿PARA QUÉ SIRVE?', '用途', 'Una frase: Claude la lee para decidir cuándo recurrir a este agente.', 'Claude 会根据这句话判断何时调用该智能体。');
  const descInput = h('textarea', 'fin');
  descInput.rows = 2;
  descInput.spellcheck = false;
  descInput.placeholder = 'Revisa el código modificado en busca de errores. Úsalo después de cambios importantes.';
  descInput.setAttribute('aria-label', 'Para qué sirve el agente');
  const descCount = h('span', 'fcount');
  fDesc.control.append(descInput, descCount);

  const fPrompt = field('3', 'INSTRUCCIONES', '指令', 'Quién es, qué hace y cómo responde. Admite Markdown.', '它是谁、做什么、如何回复。支持 Markdown。');
  const promptInput = h('textarea', 'fin fprompt');
  promptInput.rows = 9;
  promptInput.spellcheck = false;
  promptInput.placeholder = 'Eres un revisor de código senior…\n\n## Cómo trabajas\n- …';
  promptInput.setAttribute('aria-label', 'Instrucciones del agente');
  const promptCount = h('span', 'fcount');
  fPrompt.control.append(promptInput, promptCount);

  // dónde vivirá
  const fScope = field('4', '¿DÓNDE VIVIRÁ?', '存放位置', 'Imprescindible: decide dónde se guarda el archivo.', '必填：决定文件保存在哪里。');
  const scopeGroup = h('div', 'fcards');
  scopeGroup.setAttribute('role', 'radiogroup');
  scopeGroup.setAttribute('aria-label', 'Dónde vivirá el agente');
  const card = (scope: Scope, es: string, zh: string, line: string, sub: string, disabled: boolean): HTMLButtonElement => {
    const b = h('button', 'fcard');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.disabled = disabled;
    const t = h('span', 'fcard-t');
    t.append(bi(es, zh));
    b.append(t, h('span', 'fcard-l', line), h('span', 'fcard-s', sub));
    b.addEventListener('click', () => {
      st.scope = scope;
      st.dirty = true;
      st.touched.add('scope');
      sync();
    });
    return b;
  };
  const userCard = card('user', 'USUARIO', '用户', 'En todos tus proyectos', '~/.claude/agents', false);
  const projCard = card(
    'project',
    'PROYECTO',
    '项目',
    opts.project ? `Solo en ${opts.project.name}` : 'Entra primero a un proyecto',
    opts.project ? clip(opts.project.cwd, 46) : 'CAMBIAR PROYECTO',
    !opts.project,
  );
  scopeGroup.append(userCard, projCard);
  fScope.control.append(scopeGroup);

  // modelo
  const fModel = field('5', 'MODELO', '模型', 'Si dudas, déjalo en HEREDAR.', '不确定就保持「继承」。');
  const modelGroup = h('div', 'fseg');
  modelGroup.setAttribute('role', 'radiogroup');
  modelGroup.setAttribute('aria-label', 'Modelo');
  const modelBtns = MODEL_CHOICES.map((m) => {
    const b = h('button', 'fsegb');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.title = m.hint;
    b.append(bi(m.label, m.zh));
    b.addEventListener('click', () => {
      st.model = m.id;
      st.dirty = true;
      sync();
    });
    return b;
  });
  modelGroup.append(...modelBtns);
  const modelHint = h('p', 'fsub');
  fModel.control.append(modelGroup, modelHint);

  // herramientas
  const fTools = field('6', 'HERRAMIENTAS', '工具', 'Menos herramientas, menos riesgo. Las marcadas con ● pueden cambiar archivos o ejecutar comandos.', '工具越少，风险越低。带 ● 的可修改文件或执行命令。');
  const presetRow = h('div', 'fchips');
  presetRow.setAttribute('role', 'group');
  presetRow.setAttribute('aria-label', 'Conjuntos de herramientas');
  const presetBtns = TOOL_PRESETS.map((p) => {
    const b = h('button', 'fchip');
    b.type = 'button';
    b.title = p.hint;
    b.append(bi(p.label, p.zh));
    b.addEventListener('click', () => {
      st.tools = p.tools ? new Set(p.tools) : null;
      st.dirty = true;
      sync();
    });
    return b;
  });
  presetRow.append(...presetBtns);
  const toolGrid = h('div', 'ftools');
  const toolBtns = TOOLS.map((name) => {
    const b = h('button', 'ftool');
    b.type = 'button';
    b.title = TOOL_INFO[name] ?? name;
    b.append(h('span', 'ftool-n', name));
    if (RISKY.has(name)) b.append(h('span', 'frisk', '●'));
    b.addEventListener('click', () => {
      // «Todas» es la ausencia de lista: al quitar una se materializa la lista completa menos esa; si vuelve a estar completa, vuelve a «todas».
      const cur = st.tools ?? new Set(TOOLS);
      if (cur.has(name)) cur.delete(name);
      else cur.add(name);
      st.tools = cur.size === TOOLS.length ? null : cur;
      st.dirty = true;
      sync();
    });
    return b;
  });
  toolGrid.append(...toolBtns);
  fTools.control.append(presetRow, toolGrid);

  // vista previa
  const prev = h('details', 'fprev');
  const prevSum = h('summary');
  prevSum.append(bi('VISTA PREVIA DEL ARCHIVO', '文件预览'));
  const prevPath = h('p', 'fpath');
  const prevPre = h('pre', 'fpre');
  prev.append(prevSum, prevPath, prevPre);

  body.append(imp, tpl, fName.root, fDesc.root, fPrompt.root, fScope.root, fModel.root, fTools.root, prev);

  // pie
  const foot = h('div', 'ffoot');
  const status = h('p', 'fstatus');
  status.setAttribute('aria-live', 'polite');
  const cancel = h('button', 'fbtn ghost');
  cancel.type = 'button';
  cancel.append(bi('CANCELAR', '取消'));
  const create = h('button', 'fbtn primary');
  create.type = 'button';
  const btns = h('div', 'fbtns');
  btns.append(cancel, create);
  foot.append(status, btns);

  win.append(bar, body, foot);
  document.body.append(overlay);
  modalIn(overlay);

  // El resto de la página no debe recibir foco ni lectores de pantalla mientras el formulario está abierto.
  const behind = ['.nav', 'main', '.foot'].map((q) => document.querySelector<HTMLElement>(q)).filter((e): e is HTMLElement => !!e);
  for (const e of behind) e.inert = true;

  // ------------------------------------------------------------ pintado
  const fields: Array<[DraftField, Field, HTMLElement]> = [
    ['name', fName, nameInput],
    ['description', fDesc, descInput],
    ['prompt', fPrompt, promptInput],
  ];

  function pushInputs(): void {
    nameInput.value = st.name;
    descInput.value = st.description;
    promptInput.value = st.prompt;
  }

  const showErr = (key: Problem): boolean => st.attempted || st.touched.has(key);

  function renderNotes(): void {
    const out: HTMLElement[] = [];
    const p = problems();
    if (st.importError) {
      const e = h('p', 'fbad');
      e.append(bi(st.importError.es, st.importError.zh, true));
      out.push(e);
    }
    if (st.file) {
      const ok = h('p', 'fgood');
      ok.append(h('strong', undefined, `✓ ${clip(st.file, 40)}`), ' ');
      ok.append(
        bi(
          st.provided.length ? `Trae: ${st.provided.map(([es]) => es).join(', ')}.` : 'No traía datos reconocibles.',
          st.provided.length ? `包含：${st.provided.map(([, zh]) => zh).join('、')}。` : '没有可识别的内容。',
          true,
        ),
      );
      const missing = (['name', 'description', 'prompt', 'scope'] as const).filter((k) => p[k]);
      const next = h('p', 'fnext');
      next.append(
        missing.length
          ? bi(`Solo falta: ${missing.map((k) => LABELS[k][0]).join(', ')}.`, `只差：${missing.map((k) => LABELS[k][1]).join('、')}。`, true)
          : bi('Nada más que completar: pulsa CREAR AGENTE.', '无需再填写：点击「创建智能体」。', true),
      );
      out.push(ok, next);
      if (missing.length) {
        // Lo que falta puede quedar varias pantallas más abajo: un salto directo evita buscarlo.
        const go = h('button', 'flink');
        go.type = 'button';
        go.append(bi('IR A COMPLETARLO ›', '前往补全 ›'));
        go.addEventListener('click', () => {
          const target = { name: nameInput, description: descInput, prompt: promptInput, scope: userCard }[missing[0]] as HTMLElement;
          target.scrollIntoView({ block: 'center', behavior: 'smooth' });
          target.focus({ preventScroll: true });
        });
        out.push(go);
      }
      const clear = h('button', 'flink');
      clear.type = 'button';
      clear.append(bi('QUITAR ARCHIVO Y EMPEZAR DE CERO', '移除文件并重新开始'));
      clear.addEventListener('click', resetAll);
      out.push(clear);
    }
    if (st.notes.length) {
      const ul = h('ul', 'fwarn');
      for (const n of st.notes) {
        const li = h('li');
        li.append(bi(n.es, n.zh, true));
        ul.append(li);
      }
      out.push(ul);
    }
    notesBox.replaceChildren(...out);
    notesBox.hidden = out.length === 0;
  }

  let lastNotesKey = '';

  function sync(): void {
    const d = draft();
    const p = problems();

    // texto de los tres campos: errores, contadores y plegado
    for (const [key, f, control] of fields) {
      const folded = st.fromFile.has(key) && !p[key];
      f.root.classList.toggle('done', folded);
      f.root.classList.toggle('bad', !!p[key] && showErr(key));
      const msg = key === 'name' ? (st.serverError?.field === 'name' ? st.serverError.text : p.exists ? p.exists : showErr(key) ? p[key] : undefined) : showErr(key) ? p[key] : undefined;
      f.err.textContent = msg ?? '';
      f.root.classList.toggle('bad', !!msg);
      control.setAttribute('aria-invalid', String(!!msg));
      f.sumText.textContent = key === 'name' ? d.name : key === 'description' ? clip(d.description, 110) : `${clip((d.prompt.split('\n').find((l) => l.trim()) ?? '').replace(/^#+\s*/, ''), 70)} · ${d.prompt.length} caracteres`;
    }
    slugOut.textContent = st.name.trim() && slugify(st.name) !== st.name.trim() ? `Se guardará como: ${slugify(st.name) || '—'}` : '';
    // La descripción lleva su tope a la vista (se carga en cada sesión); las instrucciones solo muestran su tamaño.
    descCount.textContent = `${d.description.length}/${DESCRIPTION_MAX}`;
    descCount.classList.toggle('over', d.description.length > DESCRIPTION_MAX);
    promptCount.textContent = `${d.prompt.length.toLocaleString('es')} caracteres`;
    promptCount.classList.toggle('over', d.prompt.length > PROMPT_MAX);

    // ámbito
    for (const [b, s] of [[userCard, 'user'], [projCard, 'project']] as const) {
      b.classList.toggle('on', st.scope === s);
      b.setAttribute('aria-checked', String(st.scope === s));
    }
    fScope.root.classList.toggle('bad', showErr('scope') && !!p.scope);
    fScope.err.textContent = showErr('scope') && p.scope ? p.scope : '';

    // modelo
    MODEL_CHOICES.forEach((m, i) => {
      modelBtns[i].classList.toggle('on', st.model === m.id);
      modelBtns[i].setAttribute('aria-checked', String(st.model === m.id));
    });
    modelHint.textContent = MODEL_CHOICES.find((m) => m.id === st.model)?.hint ?? '';

    // herramientas
    TOOL_PRESETS.forEach((pr, i) => {
      const same = pr.tools ? !!st.tools && st.tools.size === pr.tools.length && pr.tools.every((t) => st.tools!.has(t)) : st.tools === null;
      presetBtns[i].classList.toggle('on', same);
      presetBtns[i].setAttribute('aria-pressed', String(same));
    });
    TOOLS.forEach((t, i) => {
      const on = st.tools === null || st.tools.has(t);
      toolBtns[i].classList.toggle('on', on);
      toolBtns[i].setAttribute('aria-pressed', String(on));
    });
    fTools.err.textContent = p.toolsEmpty && (st.attempted || st.tools?.size === 0) ? p.toolsEmpty : '';
    fTools.root.classList.toggle('bad', !!fTools.err.textContent);

    // vista previa: exactamente lo que se escribirá
    const where = st.scope === 'user' ? '~/.claude/agents' : st.scope === 'project' && opts.project ? `${opts.project.cwd}/.claude/agents` : undefined;
    prevPath.textContent = where ? `${where}/${d.name || '<nombre>'}.md` : 'Elige dónde vivirá para ver la ruta.';
    prevPre.textContent = renderAgentFile({ ...d, name: d.name || '<nombre>', description: d.description || '<para qué sirve>', prompt: d.prompt || '<instrucciones>' });

    // plantillas: solo mientras el formulario está en blanco
    tpl.hidden = st.dirty;

    // notas de importación: solo se rehacen cuando cambia algo que las afecta (no en cada tecla)
    const key = JSON.stringify([st.file, st.importError, st.notes.length, Object.keys(p).sort()]);
    if (key !== lastNotesKey) {
      lastNotesKey = key;
      renderNotes();
    }

    // pie
    create.replaceChildren(st.busy ? bi('CREANDO…', '创建中…') : bi('CREAR AGENTE', '创建智能体'));
    create.disabled = st.busy;
    create.classList.toggle('ready', Object.keys(p).length === 0);
    const missing = (['name', 'description', 'prompt', 'scope', 'toolsEmpty', 'exists'] as const).filter((k) => p[k]);
    if (st.serverError?.field === 'general') status.replaceChildren(bi(`⚠ ${st.serverError.text}`, '创建失败。'));
    else if (st.confirmDiscard) status.replaceChildren(bi('Hay cambios sin guardar. Pulsa Esc otra vez para descartarlos.', '有未保存的更改。再按一次 Esc 即可放弃。'));
    else if (missing.length) status.replaceChildren(bi(`Falta: ${missing.map((k) => LABELS[k][0]).join(', ')}.`, `缺少：${missing.map((k) => LABELS[k][1]).join('、')}。`));
    else status.replaceChildren(bi('✓ Todo listo para crear.', '一切就绪。'));
  }

  // ------------------------------------------------------------ importación
  function resetAll(): void {
    st.name = st.description = st.prompt = '';
    st.model = '';
    st.tools = null;
    st.fromFile.clear();
    st.touched.clear();
    st.attempted = false;
    st.file = '';
    st.notes = [];
    st.provided = [];
    st.importError = undefined;
    st.serverError = undefined;
    st.dirty = false;
    pushInputs();
    sync();
    nameInput.focus();
  }

  async function loadFile(file: File): Promise<void> {
    st.importError = undefined;
    const fail = (es: string, zh: string): void => {
      st.importError = { es, zh };
      sync();
    };
    if (file.size > MAX_FILE) return fail(`«${clip(file.name, 40)}» pesa demasiado para ser un agente (máx. 200 KB).`, '文件过大，不像是智能体文件（最大 200 KB）。');
    if (!/\.(md|markdown|txt)$/i.test(file.name) && file.type && !file.type.startsWith('text/')) return fail('Elige un archivo de texto Markdown (.md).', '请选择 Markdown 文本文件（.md）。');
    let text: string;
    try {
      text = await file.text();
    } catch {
      return fail('No pude leer el archivo.', '无法读取该文件。');
    }
    if (text.includes('\u0000')) return fail('Ese archivo no es de texto.', '该文件不是文本文件。');

    const r = importAgentMarkdown(text, file.name);
    const d = r.draft;
    st.name = d.name;
    st.description = d.description;
    st.prompt = d.prompt;
    st.model = d.model ?? '';
    st.tools = d.tools && d.tools.length < TOOLS.length ? new Set(d.tools) : null;
    st.file = file.name;
    st.notes = r.notes;
    st.dirty = true;
    st.attempted = false;
    st.touched.clear();
    st.serverError = undefined;
    st.provided = [
      ...(d.name ? ([['nombre', '名称']] as Array<[string, string]>) : []),
      ...(d.description ? ([['para qué sirve', '用途']] as Array<[string, string]>) : []),
      ...(d.prompt ? ([['instrucciones', '指令']] as Array<[string, string]>) : []),
      ...(d.model ? ([['modelo', '模型']] as Array<[string, string]>) : []),
      ...(d.tools ? ([['herramientas', '工具']] as Array<[string, string]>) : []),
    ];
    // Lo que el archivo trae completo se pliega; lo demás queda abierto para completarlo.
    st.fromFile = new Set((['name', 'description', 'prompt'] as const).filter((k) => !!d[k]));
    pushInputs();
    sync();
    body.scrollTo({ top: 0, behavior: 'smooth' });
    focusFirstOpen();
  }

  function focusFirstOpen(): void {
    const p = problems();
    if (p.name || p.exists) nameInput.focus({ preventScroll: true });
    else if (p.description) descInput.focus({ preventScroll: true });
    else if (p.prompt) promptInput.focus({ preventScroll: true });
    else if (p.scope) (userCard as HTMLElement).focus({ preventScroll: true });
    else create.focus({ preventScroll: true });
  }

  pick.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (f) void loadFile(f);
  });
  const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');
  overlay.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    imp.classList.add('drop');
  });
  overlay.addEventListener('dragleave', (e) => {
    if (e.target === overlay || !overlay.contains(e.relatedTarget as Node | null)) imp.classList.remove('drop');
  });
  overlay.addEventListener('drop', (e) => {
    imp.classList.remove('drop');
    if (!hasFiles(e)) return;
    e.preventDefault();
    const f = e.dataTransfer?.files[0];
    if (f) void loadFile(f);
  });

  // ------------------------------------------------------------ entradas
  const typed = (key: DraftField, set: (v: string) => void) => (e: Event): void => {
    set((e.target as HTMLInputElement).value);
    st.dirty = true;
    st.serverError = undefined;
    // Al escribir un campo que venía del archivo ya no está «plegado por el archivo».
    st.fromFile.delete(key);
    sync();
  };
  nameInput.addEventListener('input', typed('name', (v) => (st.name = v)));
  descInput.addEventListener('input', typed('description', (v) => (st.description = v)));
  promptInput.addEventListener('input', typed('prompt', (v) => (st.prompt = v)));
  for (const [key, , control] of fields) control.addEventListener('blur', () => {
    st.touched.add(key);
    sync();
  });
  for (const [key, f, control] of fields) {
    f.edit.addEventListener('click', () => {
      st.fromFile.delete(key);
      sync();
      control.focus();
    });
  }
  nameInput.addEventListener('blur', () => {
    st.touched.add('exists');
    sync();
  });

  // ------------------------------------------------------------ enviar y cerrar
  async function submit(): Promise<void> {
    if (st.busy || st.closing) return;
    st.attempted = true;
    st.serverError = undefined;
    sync();
    const p = problems();
    if (Object.keys(p).length) {
      const first = (p.name || p.exists ? nameInput : p.description ? descInput : p.prompt ? promptInput : p.scope ? userCard : toolGrid.firstElementChild) as HTMLElement | null;
      first?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      first?.focus({ preventScroll: true });
      return;
    }
    const d = draft();
    st.busy = true;
    sync();
    try {
      const def = await opts.create({ ...d, scope: st.scope!, cwd: st.scope === 'project' ? opts.project?.cwd : undefined });
      finish(def);
    } catch (err) {
      st.busy = false;
      const e = err as { status?: number; message?: string };
      const text = e.message ?? 'no se pudo crear el agente';
      st.serverError = { field: e.status === 409 ? 'name' : 'general', text };
      sync();
      if (e.status === 409) {
        nameInput.scrollIntoView({ block: 'center', behavior: 'smooth' });
        nameInput.focus({ preventScroll: true });
      }
    }
  }

  function teardown(after: () => void): void {
    if (st.closing) return;
    st.closing = true;
    overlay.removeEventListener('keydown', onKey);
    for (const e of behind) e.inert = false;
    opts.onClose();
    modalOut(overlay, () => {
      overlay.remove();
      if (prevFocus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
      after();
    });
  }
  const finish = (def: AgentDef): void => teardown(() => opts.onDone(def));
  const close = (): void => teardown(() => undefined);

  /** Cerrar con trabajo a medias pide una segunda confirmación (Esc otra vez), sin diálogos del navegador. */
  function requestClose(): void {
    if (st.busy) return;
    if (st.dirty && !st.confirmDiscard) {
      st.confirmDiscard = true;
      sync();
      window.setTimeout(() => {
        if (st.confirmDiscard && !st.closing) {
          st.confirmDiscard = false;
          sync();
        }
      }, 4000);
      return;
    }
    close();
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      requestClose();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'Tab') {
      // Con el resto de la página inerte, el foco se queda dentro del formulario.
      const items = [...win.querySelectorAll<HTMLElement>('button, input:not([hidden]), textarea, summary')].filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }
  overlay.addEventListener('keydown', onKey);
  closeBtn.addEventListener('click', requestClose);
  cancel.addEventListener('click', requestClose);
  create.addEventListener('click', () => void submit());

  // ------------------------------------------------------------ arranque
  pushInputs();
  sync();
  if (opts.file) void loadFile(opts.file);
  else nameInput.focus({ preventScroll: true });
  return { close };
}
