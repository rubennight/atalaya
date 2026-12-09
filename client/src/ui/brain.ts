// La ventana CEREBRO 脑: la memoria de Claude Code en 3D, con los proyectos y los agentes vivos del otro lado. Junta los
// datos del servidor (/api/brain y su stream de toques), decide qué se ve (brain-view.ts), dónde va (brain-layout.ts) y
// lo dibuja (brain3d.ts). El panel de la derecha muestra la nota elegida y el MÉDICO.
import type { AgentInfo, BrainGroup, BrainMemory, BrainNote, BrainNoteText, Snapshot, Touch } from '../../../shared/types.ts';
import { baseName } from '../../../shared/names.ts';
import { hanzi } from '../../../shared/hanzi.ts';
import { api, openBrainStream } from '../net.ts';
import { BrainCanvas, type DrawEdge, type DrawNode, type DrawTouch } from './brain3d.ts';
import { brainShape, layoutBrain, type LayoutItem } from './brain-layout.ts';
import { computeView, DEFAULT_FILTERS, FILTER_KINDS, filterKindOf, parseFilters, type FilterKind, type Filters, type GroupBy, type View } from './brain-view.ts';
import { renderMarkdownInto } from './markdown.ts';
import { modalIn, modalOut, reducedMotion } from './motion.ts';
import { agoZh, esSpan } from './zh.ts';

export interface BrainOptions {
  snapshot(): Snapshot | null;
  onClose(): void;
}

export interface BrainWindow {
  close(): void;
  /** Llega un snapshot nuevo (agentes que abren, cierran o cambian de estado). */
  refresh(): void;
}

const KEY = 'atalaya.brain';
const LIVE_MS = 600_000;
const FILE_MS = 120_000;
const MAX_TOUCHES = 400;

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** Texto en español con su anotación en chino (la oculta el interruptor CHINO). */
const bi = (es: string, zh: string): HTMLElement => {
  const s = h('span');
  s.append(esSpan(es));
  const z = h('span', 'zi');
  z.lang = 'zh';
  z.textContent = ` ${zh}`;
  s.append(z);
  return s;
};

const button = (cls: string, ...kids: Array<Node | string>): HTMLButtonElement => {
  const b = h('button', cls);
  b.type = 'button';
  b.append(...kids);
  return b;
};

const KIND_TEXT: Record<FilterKind, [string, string]> = {
  feedback: ['Reglas', '规则'], project: ['Proyecto', '项目'], user: ['Usuario', '用户'], reference: ['Referencias', '参考'], instructions: ['Instrucciones', '说明'], agent: ['Agentes', '智能体'],
};
const TYPE_CHIP: Record<string, [string, string]> = {
  feedback: ['REGLA · FEEDBACK', '规则'], project: ['PROYECTO', '项目'], user: ['USUARIO', '用户'], reference: ['REFERENCIA', '参考'],
  instructions: ['INSTRUCCIONES', '说明'], index: ['ÍNDICE', '索引'], unknown: ['SIN TIPO', '无类型'], folder: ['CARPETA DE PROYECTO', '项目文件夹'],
  agent: ['AGENTE', '智能体'], file: ['ARCHIVO', '文件'], cluster: ['RACIMO', '簇'],
};
const GROUP_BY: Array<[GroupBy, string, string]> = [['none', 'Ninguno', '无'], ['group', 'Por proyecto', '按项目'], ['kind', 'Por tipo', '按类型']];
const ACTION_ES = { read: 'la está leyendo', edit: 'la editó', write: 'la escribió' } as const;
const ACTION_ZH = { read: '正在阅读', edit: '刚编辑过', write: '刚写入' } as const;

/** Rutas comparables: en Windows no distinguen mayúsculas ni el tipo de barra. */
const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return 'hace un momento';
  if (s < 5400) return `hace ${Math.round(s / 60)} min`;
  if (s < 129600) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86400)} días`;
}

function loadFilters(): Filters {
  try {
    return parseFilters(localStorage.getItem(KEY));
  } catch {
    return parseFilters(null);
  }
}

export function openBrain(opts: BrainOptions): BrainWindow {
  const prevFocus = document.activeElement as HTMLElement | null;
  const st = {
    mem: null as BrainMemory | null,
    error: '',
    touches: [] as Touch[],
    filters: loadFilters(),
    selected: null as string | null,
    spin: !reducedMotion(),
    closing: false,
  };
  /** Lo que la última reconstrucción de la escena dejó a mano para el panel. */
  let scene = { nodes: [] as DrawNode[], byId: new Map<string, DrawNode>(), view: null as View | null, notes: new Map<string, BrainNote>(), groups: new Map<string, string>(), agents: new Map<string, AgentInfo>() };
  const texts = new Map<string, BrainNoteText | 'error'>();

  // ------------------------------------------------------------ estructura
  const overlay = h('div', 'tmodal bmodal');
  const win = h('div', 'twin bwin');
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-modal', 'true');
  win.setAttribute('aria-labelledby', 'brainTitle');
  overlay.append(win);

  const bar = h('div', 'tbar');
  const title = h('span', 'ttitle');
  title.id = 'brainTitle';
  const hz = h('span', 'hz bhz', '脑');
  hz.lang = 'zh';
  title.append(esSpan('CEREBRO'), ' ', hz);
  const closeBtn = h('button', 'tbtn', 'x');
  closeBtn.type = 'button';
  closeBtn.dataset.act = 'close';
  closeBtn.title = 'Cerrar (Esc) · 关闭';
  closeBtn.setAttribute('aria-label', 'Cerrar');
  const btns = h('div', 'tbtns');
  btns.append(closeBtn);
  bar.append(title, btns);

  const tabs = h('nav', 'btabs');
  tabs.setAttribute('aria-label', 'Proyectos · 项目');

  const body = h('div', 'bbody');
  const stage = h('section', 'bstage');
  stage.setAttribute('aria-label', 'Cerebro en 3D');
  const filt = h('div', 'bfilt');

  const rowKinds = h('div', 'brow');
  rowKinds.append(h('span', 'blab', 'TIPO'));
  const kindBtns = new Map<FilterKind, HTMLButtonElement>();
  for (const k of FILTER_KINDS) {
    const b = button('bchip-btn');
    b.dataset.kind = k;
    b.addEventListener('click', () => setFilters({ kinds: { ...st.filters.kinds, [k]: !st.filters.kinds[k] } }));
    kindBtns.set(k, b);
    rowKinds.append(b);
  }

  const rowGroup = h('div', 'brow');
  rowGroup.append(h('span', 'blab', 'AGRUPAR'));
  const seg = h('div', 'bseg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Agrupar');
  const groupBtns = new Map<GroupBy, HTMLButtonElement>();
  for (const [g, es, zh] of GROUP_BY) {
    const b = button('bseg-btn', bi(es, zh));
    b.addEventListener('click', () => setFilters({ groupBy: g, open: null }));
    groupBtns.set(g, b);
    seg.append(b);
  }
  const liveBtn = button('bchip-btn blive', bi('Solo lo vivo', '仅活跃'));
  liveBtn.addEventListener('click', () => setFilters({ onlyLive: !st.filters.onlyLive }));
  const searchLab = h('label', 'bsearch');
  const search = h('input');
  search.type = 'search';
  search.placeholder = 'nombre de nota… · 笔记名称…';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.value = st.filters.query;
  search.addEventListener('input', () => setFilters({ query: search.value }));
  searchLab.append(h('span', 'blab', 'BUSCAR'), search);
  rowGroup.append(seg, liveBtn, searchLab);

  const rowCount = h('div', 'brow bcount');
  const count = h('p', 'bnum');
  count.setAttribute('aria-live', 'polite');
  const spinBtn = button('fbtn');
  spinBtn.addEventListener('click', () => {
    st.spin = !st.spin;
    canvasView.setSpin(st.spin);
    paintControls();
  });
  const frameBtn = button('fbtn', bi('Encuadrar', '重置视角'));
  frameBtn.title = 'Tecla F · F 键';
  frameBtn.addEventListener('click', () => canvasView.frame());
  const clearBtn = button('fbtn', bi('Quitar filtros', '清除筛选'));
  clearBtn.addEventListener('click', () => {
    search.value = '';
    setFilters({ ...DEFAULT_FILTERS, kinds: { ...DEFAULT_FILTERS.kinds }, groupBy: 'none' });
  });
  const ctl = h('div', 'bctl');
  ctl.append(spinBtn, frameBtn, clearBtn);
  rowCount.append(count, ctl);
  filt.append(rowKinds, rowGroup, rowCount);

  const canvas = h('canvas', 'bcanvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Cerebro en 3D: memoria en el hemisferio izquierdo, proyectos y agentes en el derecho. Arrastra para girar; elige con un clic. · 3D 大脑：左半球是记忆，右半球是项目和智能体。');
  const legend = h('div', 'blegend');
  legend.setAttribute('aria-hidden', 'true');
  const sw = (cls: string, es: string, zh: string) => {
    const s = h('span');
    s.append(h('i', `bsw ${cls}`), bi(es, zh));
    return s;
  };
  legend.append(
    sw('k-feedback', 'regla', '规则'), sw('k-project', 'proyecto', '项目'), sw('k-user', 'usuario', '用户'), sw('k-reference', 'referencia', '参考'),
    sw('k-instructions', 'CLAUDE.md', '说明'), sw('k-cluster', 'racimo', '簇'), sw('a-read', 'leyó', '读取'), sw('a-edit', 'editó', '编辑'), sw('a-write', 'escribió', '写入'),
  );
  stage.append(filt, canvas, legend);

  const side = h('aside', 'bside');
  const card = h('section', 'bcard');
  card.setAttribute('aria-live', 'polite');
  const doctor = h('section', 'bcard');
  side.append(card, doctor);
  body.append(stage, side);
  win.append(bar, tabs, body);
  document.body.append(overlay);
  modalIn(overlay);

  // El resto de la página no recibe foco ni lectores de pantalla mientras la ventana está abierta.
  const behind = ['.nav', 'main', '.foot', '#fab', '#menuPanel'].map((q) => document.querySelector<HTMLElement>(q)).filter((e): e is HTMLElement => !!e);
  for (const e of behind) e.inert = true;

  const canvasView = new BrainCanvas(canvas, { onSelect: (id) => select(id) });

  // ------------------------------------------------------------ escena
  const groupLabel = (g: string): string => scene.groups.get(g) ?? g;

  function build(): void {
    const snap = opts.snapshot();
    const mem = st.mem;
    const now = Date.now();
    const notes = mem?.notes ?? [];
    const groups: BrainGroup[] = mem?.groups ?? [];
    const labels = new Map<string, string>(groups.map((g) => [g.id, g.label]));
    // Cada carpeta abierta va con el grupo de memoria de su mismo cwd; si no tiene memoria, con uno propio.
    const groupOfCwd = new Map<string, string>();
    for (const g of groups) if (g.cwd) groupOfCwd.set(norm(g.cwd), g.id);
    for (const l of snap?.locations ?? []) {
      const k = norm(l.cwd);
      if (!groupOfCwd.has(k)) {
        groupOfCwd.set(k, `loc:${l.id}`);
        labels.set(`loc:${l.id}`, l.name.toUpperCase());
      }
    }
    const notePath = new Map<string, BrainNote>(notes.map((n) => [norm(n.path), n]));
    const recent = st.touches.filter((t) => now - t.at <= LIVE_MS);
    const touched = new Set(recent.map((t) => norm(t.path)));

    const nodes: Array<Omit<DrawNode, 'pos'> & { side: -1 | 1 }> = [];
    for (const n of notes) {
      const label = n.type === 'index' ? 'MEMORY.md' : n.type === 'instructions' ? 'CLAUDE.md' : n.name;
      nodes.push({ id: n.id, kind: n.type, group: n.group, label, live: touched.has(norm(n.path)), side: -1 });
    }
    const agents = snap?.agents ?? [];
    const agentsIn = new Map<string, AgentInfo[]>();
    for (const a of agents) {
      const g = groupOfCwd.get(norm(a.cwd)) ?? `loc:${a.location}`;
      if (!labels.has(g)) labels.set(g, baseName(a.cwd).toUpperCase());
      agentsIn.set(g, [...(agentsIn.get(g) ?? []), a]);
    }
    const folders = new Set<string>([...groups.filter((g) => g.cwd).map((g) => g.id), ...[...groupOfCwd.values()].filter((g) => g.startsWith('loc:')), ...agentsIn.keys()]);
    for (const g of folders) {
      const mine = agentsIn.get(g) ?? [];
      nodes.push({ id: `f|${g}`, kind: 'folder', group: g, label: labels.get(g) ?? g, live: mine.some((a) => a.status === 'working'), idle: !mine.length, side: 1 });
    }
    const edges: DrawEdge[] = [];
    const draws: DrawTouch[] = [];
    const agentMap = new Map<string, AgentInfo>();
    for (const [g, list] of agentsIn) {
      for (const a of list) {
        const id = `a|${a.id}`;
        agentMap.set(id, a);
        const mine = recent.filter((t) => t.agentId === a.id);
        nodes.push({ id, kind: 'agent', group: g, label: hanzi(a.name).text, live: a.status === 'working' || mine.length > 0, idle: a.status !== 'working', side: 1 });
        edges.push({ a: `f|${g}`, b: id, style: 'agent' });
        // Los últimos archivos que no son memoria aparecen un rato junto al agente.
        const files = [...new Map(mine.filter((t) => now - t.at <= FILE_MS && !notePath.has(norm(t.path))).map((t) => [norm(t.path), t])).values()].slice(-3);
        for (const t of files) {
          const fid = `file|${a.id}|${norm(t.path)}`;
          nodes.push({ id: fid, kind: 'file', group: g, label: baseName(t.path), live: true, side: 1 });
          edges.push({ a: id, b: fid, style: 'agent' });
        }
        for (const t of mine) {
          const n = notePath.get(norm(t.path));
          const to = n ? n.id : `file|${a.id}|${norm(t.path)}`;
          draws.push({ from: id, to, action: t.action, at: t.at });
        }
      }
    }
    for (const n of notes) for (const l of n.links) edges.push({ a: n.id, b: l, style: n.type === 'index' ? 'index' : 'link' });
    for (const g of groups) {
      if (!folders.has(g.id)) continue;
      const mine = notes.filter((n) => n.group === g.id);
      const anchor = mine.find((n) => n.type === 'index') ?? mine[0];
      if (anchor) edges.push({ a: anchor.id, b: `f|${g.id}`, style: 'cross' });
    }

    const items: LayoutItem[] = nodes.map((n) => ({ id: n.id, side: n.side, group: n.group }));
    const shape = brainShape(items.length);
    const pos = layoutBrain(items, shape);
    const drawNodes: DrawNode[] = nodes.map(({ side: _s, ...n }) => ({ ...n, pos: pos.get(n.id)! }));
    scene = { nodes: drawNodes, byId: new Map(drawNodes.map((n) => [n.id, n])), view: null, notes: new Map(notes.map((n) => [n.id, n])), groups: labels, agents: agentMap };
    canvasView.groupName = groupLabel;
    canvasView.setScene(drawNodes, edges, shape);
    canvasView.setTouches(draws);
    applyView();
  }

  function applyView(): void {
    const view = computeView(scene.nodes, st.filters, groupLabel);
    scene.view = view;
    canvasView.setView(view);
    canvasView.setOpenGroup(st.filters.open);
    canvasView.setSelected(st.selected);
    paintControls();
    paintTabs();
    paintCard();
    paintDoctor();
  }

  function setFilters(p: Partial<Filters>): void {
    st.filters = { ...st.filters, ...p };
    try {
      localStorage.setItem(KEY, JSON.stringify(st.filters));
    } catch {
      // modo privado: los filtros duran lo que dura la ventana
    }
    applyView();
  }

  // ------------------------------------------------------------ pintado
  function paintControls(): void {
    const counts = new Map<FilterKind, number>();
    for (const n of scene.nodes) {
      const k = filterKindOf(n.kind);
      if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const [k, b] of kindBtns) {
      const on = st.filters.kinds[k];
      b.setAttribute('aria-pressed', String(on));
      b.replaceChildren(bi(`${KIND_TEXT[k][0]} · ${counts.get(k) ?? 0}`, KIND_TEXT[k][1]));
    }
    for (const [g, b] of groupBtns) b.setAttribute('aria-pressed', String(st.filters.groupBy === g));
    liveBtn.setAttribute('aria-pressed', String(st.filters.onlyLive));
    spinBtn.replaceChildren(st.spin ? bi('Pausar giro', '暂停旋转') : bi('Girar', '旋转'));
    const v = scene.view;
    if (v) {
      const n = v.clusters.size;
      count.replaceChildren(
        bi(`Mostrando ${v.visible} de ${v.total} nodos${n ? ` · ${n} racimo${n > 1 ? 's' : ''} plegado${n > 1 ? 's' : ''}` : ''}`, `显示 ${v.visible}/${v.total} 个节点${n ? ` · ${n} 个折叠簇` : ''}`),
      );
    }
  }

  function paintTabs(): void {
    const notes = st.mem?.notes ?? [];
    const per = new Map<string, number>();
    for (const n of notes) per.set(n.group, (per.get(n.group) ?? 0) + 1);
    const folderOnly = scene.nodes.filter((n) => n.kind === 'folder' && !per.has(n.group)).map((n) => n.group);
    const list: Array<[string, string, number]> = [
      ['todos', 'Todos', notes.length],
      ...[...per.entries()].sort((a, b) => b[1] - a[1] || groupLabel(a[0]).localeCompare(groupLabel(b[0]))).map(([g, c]): [string, string, number] => [g, groupLabel(g), c]),
      ...[...new Set(folderOnly)].map((g): [string, string, number] => [g, groupLabel(g), 0]),
    ];
    // Un grupo elegido que ya no existe (se borró su memoria) vuelve a Todos.
    if (st.filters.group !== 'todos' && !list.some(([g]) => g === st.filters.group)) st.filters.group = 'todos';
    tabs.replaceChildren(
      ...list.map(([g, label, c]) => {
        const b = button('btab', g === 'todos' ? bi(`Todos · ${c}`, '全部') : `${label} · ${c}`);
        b.setAttribute('aria-pressed', String(st.filters.group === g));
        if (!c) b.classList.add('empty');
        b.addEventListener('click', () => setFilters({ group: g, open: null }));
        return b;
      }),
    );
  }

  function chip(kind: string): HTMLElement {
    const [es, zh] = TYPE_CHIP[kind] ?? TYPE_CHIP.unknown;
    const c = h('span', 'bchip');
    c.dataset.kind = kind;
    c.append(bi(es, zh));
    return c;
  }

  function liveOf(noteOrNode: string, path?: string): HTMLElement | null {
    const now = Date.now();
    const t = [...st.touches].reverse().find((x) => now - x.at <= LIVE_MS && (path ? norm(x.path) === norm(path) : `a|${x.agentId}` === noteOrNode));
    if (!t) return null;
    const a = (opts.snapshot()?.agents ?? []).find((x) => x.id === t.agentId);
    const who = a ? hanzi(a.name).text : '?';
    const strip = h('p', 'blivebar');
    strip.dataset.act = t.action;
    const hz = h('span', 'hz', who);
    hz.lang = 'zh';
    strip.append(hz, ' ', bi(`${ACTION_ES[t.action]} · ${ago(t.at)}`, `${ACTION_ZH[t.action]} · ${agoZh(t.at)}`));
    return strip;
  }

  function linkRow(id: string, prefix: string): HTMLElement {
    const n = scene.notes.get(id);
    const b = button('blink', `${prefix} ${n ? (n.type === 'index' ? 'MEMORY.md' : n.name) : id}`);
    b.addEventListener('click', () => select(id));
    return b;
  }

  function paintCard(): void {
    const id = st.selected;
    const v = scene.view;
    if (!id || !v) {
      const p = h('p', 'blead');
      if (st.error) p.append(bi(`No se pudo leer la memoria: ${st.error}`, '无法读取记忆'));
      else if (!st.mem) p.append(bi('Leyendo la memoria…', '正在读取记忆…'));
      else if (!st.mem.notes.length) p.append(bi('Todavía no hay memoria: Claude Code la escribe en memory/ cuando aprende algo de ti.', '还没有记忆：Claude Code 学到你的习惯后会写入 memory/。'));
      else p.append(bi('Elige una nota, un racimo o un agente en el cerebro (o en el MÉDICO).', '在大脑中（或诊断中）选择一条笔记、一个簇或一个智能体。'));
      card.replaceChildren(p);
      return;
    }
    const cluster = v.clusters.get(id);
    if (cluster) {
      const head = h('div', 'bhead');
      head.append(chip('cluster'), h('span', 'bmeta', groupLabel(cluster.members[0] ? (scene.byId.get(cluster.members[0])?.group ?? '') : '')));
      const name = h('h2', 'bname', cluster.label);
      const d = h('p', 'bdesc');
      d.append(bi(`${cluster.members.length} notas plegadas en un solo nodo. Ábrelo para verlas en su lugar.`, `${cluster.members.length} 条笔记折叠为一个节点。展开后可在原位查看。`));
      const listEl = h('div', 'blist');
      for (const m of cluster.members) {
        const n = scene.notes.get(m);
        const b = button('blink', n?.type === 'index' ? 'MEMORY.md' : n?.name ?? m);
        const t = h('span', 'bmeta', (TYPE_CHIP[n?.type ?? 'unknown'] ?? TYPE_CHIP.unknown)[0].toLowerCase());
        b.append(t);
        b.addEventListener('click', () => {
          st.selected = m;
          setFilters({ open: cluster.key });
        });
        listEl.append(b);
      }
      const open = button('fbtn primary', bi('Abrir racimo', '展开簇'));
      open.addEventListener('click', () => {
        st.selected = cluster.members[0];
        setFilters({ open: cluster.key });
      });
      const acts = h('div', 'bacts');
      acts.append(open);
      card.replaceChildren(head, name, d, listEl, acts);
      return;
    }
    const note = scene.notes.get(id);
    if (note) {
      const head = h('div', 'bhead');
      head.append(chip(note.type), h('span', 'bmeta', groupLabel(note.group)));
      const name = h('h2', 'bname', note.type === 'index' ? 'MEMORY.md' : note.type === 'instructions' ? 'CLAUDE.md' : note.name);
      const kids: HTMLElement[] = [head, name];
      if (note.description) kids.push(h('p', 'bdesc', note.description));
      const meta = h('p', 'bmeta');
      meta.append(bi(`${baseName(note.path)} · ${ago(note.updatedAt)} · ${note.lines} líneas`, `${agoZh(note.updatedAt)} · ${note.lines} 行`));
      kids.push(meta);
      const live = liveOf(id, note.path);
      if (live) kids.push(live);
      const md = h('div', 'bmd');
      const t = texts.get(id);
      if (t === 'error') md.append(bi('No se pudo leer el texto de la nota.', '无法读取笔记内容。'));
      else if (t) renderMarkdownInto(md, t.text);
      else {
        md.append(bi('Cargando…', '加载中…'));
        void loadText(id);
      }
      kids.push(md);
      const links = h('div', 'blist');
      for (const l of note.links) links.append(linkRow(l, '→'));
      for (const other of scene.notes.values()) if (other.links.includes(id)) links.append(linkRow(other.id, '←'));
      if (links.childElementCount) kids.push(links);
      const copy = button('fbtn', bi('Copiar ruta', '复制路径'));
      copy.addEventListener('click', () => {
        void navigator.clipboard?.writeText(note.path).then(() => {
          copy.replaceChildren(bi('Copiada', '已复制'));
          window.setTimeout(() => copy.replaceChildren(bi('Copiar ruta', '复制路径')), 1600);
        });
      });
      const acts = h('div', 'bacts');
      acts.append(copy);
      kids.push(acts);
      card.replaceChildren(...kids);
      return;
    }
    const node = scene.byId.get(id);
    if (!node) {
      st.selected = null;
      paintCard();
      return;
    }
    const head = h('div', 'bhead');
    head.append(chip(node.kind), h('span', 'bmeta', groupLabel(node.group)));
    const kids: HTMLElement[] = [head];
    if (node.kind === 'agent') {
      const a = scene.agents.get(id);
      const n = h('h2', 'bname');
      const hzEl = h('span', 'hz bhz', node.label);
      hzEl.lang = 'zh';
      n.append(hzEl, ` ${a?.title?.trim() || a?.name || ''}`);
      kids.push(n, h('p', 'bmeta', a?.cwd ?? ''));
      const live = liveOf(id);
      if (live) kids.push(live);
    } else {
      kids.push(h('h2', 'bname', node.label));
      if (node.kind === 'file') {
        const t = [...st.touches].reverse().find((x) => id.endsWith(`|${norm(x.path)}`));
        if (t) kids.push(h('p', 'bmeta', t.path));
      } else {
        const mine = scene.nodes.filter((n) => n.group === node.group);
        const d = h('p', 'bdesc');
        d.append(bi(`${mine.filter((n) => !['folder', 'agent', 'file'].includes(n.kind)).length} notas · ${mine.filter((n) => n.kind === 'agent').length} agentes`, `${mine.filter((n) => !['folder', 'agent', 'file'].includes(n.kind)).length} 条笔记 · ${mine.filter((n) => n.kind === 'agent').length} 个智能体`));
        kids.push(d);
        const only = button('fbtn', bi('Ver solo este proyecto', '只看此项目'));
        only.addEventListener('click', () => setFilters({ group: node.group, open: null }));
        const acts = h('div', 'bacts');
        acts.append(only);
        kids.push(acts);
      }
    }
    card.replaceChildren(...kids);
  }

  function paintDoctor(): void {
    const probs = st.mem?.problems ?? [];
    const head = h('div', 'bhead');
    const t = h('h3', 'bsec');
    t.append(esSpan('MÉDICO'));
    const hzEl = h('span', 'zi', ' 诊断');
    hzEl.lang = 'zh';
    t.append(hzEl);
    head.append(t, bi(probs.length === 1 ? '1 aviso' : `${probs.length} avisos`, `${probs.length} 条提示`));
    const listEl = h('div', 'bdoc');
    if (!probs.length) listEl.append(h('p', 'bmeta', st.mem ? '· sin problemas · 无问题' : ''));
    for (const p of probs) {
      const bad = p.kind === 'broken-link' || p.kind === 'index-missing-file';
      const b = button('bdoc-row');
      const mark = h('b', bad ? 'bad' : 'warn', bad ? '×' : '!');
      mark.setAttribute('aria-hidden', 'true');
      b.append(mark, bi(p.text, p.textZh), h('span', 'bmeta', ` · ${groupLabel(p.group).toLowerCase()}`));
      b.disabled = !p.noteId;
      b.addEventListener('click', () => {
        if (!p.noteId) return;
        // La nota del aviso tiene que verse: se abre su grupo y se quitan los filtros que la ocultarían.
        const n = scene.notes.get(p.noteId);
        st.selected = p.noteId;
        setFilters({ group: 'todos', onlyLive: false, query: '', kinds: { ...DEFAULT_FILTERS.kinds }, open: n ? (st.filters.groupBy === 'kind' ? `k:${n.type}` : `g:${n.group}`) : null });
        search.value = '';
      });
      listEl.append(b);
    }
    doctor.replaceChildren(head, listEl);
  }

  function select(id: string): void {
    st.selected = id;
    canvasView.setSelected(id);
    paintCard();
  }

  // ------------------------------------------------------------ datos
  async function loadText(id: string): Promise<void> {
    try {
      texts.set(id, await api.get<BrainNoteText>(`/api/brain/note?id=${encodeURIComponent(id)}`));
    } catch {
      texts.set(id, 'error');
    }
    if (st.selected === id && !st.closing) paintCard();
  }

  let loading = false;
  let lastLoad = 0;
  let pending: number | undefined;
  async function loadMemory(): Promise<void> {
    if (loading || st.closing) return;
    loading = true;
    lastLoad = Date.now();
    try {
      st.mem = await api.get<BrainMemory>('/api/brain');
      st.error = '';
      texts.clear();
    } catch (e) {
      st.error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
    if (!st.closing) build();
  }
  /** Una nota cambió en el disco: se relee la memoria, como mucho una vez cada 2 s. */
  function scheduleReload(): void {
    if (pending !== undefined) return;
    pending = window.setTimeout(() => {
      pending = undefined;
      void loadMemory();
    }, Math.max(0, 2000 - (Date.now() - lastLoad)));
  }
  const isMemoryPath = (p: string) => /\/memory\/[^/]+\.md$/.test(norm(p)) || /(^|\/)claude\.md$/.test(norm(p));

  const stopStream = openBrainStream({
    init: (t) => {
      st.touches = t.slice(-MAX_TOUCHES);
      if (st.mem) build();
    },
    touch: (t) => {
      st.touches = [...st.touches, t].slice(-MAX_TOUCHES);
      if (t.action !== 'read' && isMemoryPath(t.path)) scheduleReload();
      if (st.mem) build();
    },
  });

  // ------------------------------------------------------------ cierre y teclado
  function teardown(): void {
    if (st.closing) return;
    st.closing = true;
    stopStream();
    if (pending !== undefined) window.clearTimeout(pending);
    overlay.removeEventListener('keydown', onKey);
    for (const e of behind) e.inert = false;
    opts.onClose();
    modalOut(overlay, () => {
      canvasView.destroy();
      overlay.remove();
      if (prevFocus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    });
  }

  function onKey(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      // En la búsqueda, Esc primero la vacía; si ya está vacía, cierra.
      if (tag === 'INPUT' && search.value) {
        search.value = '';
        setFilters({ query: '' });
        return;
      }
      teardown();
    } else if ((e.key === 'f' || e.key === 'F') && tag !== 'INPUT' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      canvasView.frame();
    } else if (e.key === 'Tab') {
      // Con el resto de la página inerte, el foco se queda dentro de la ventana.
      const items = [...win.querySelectorAll<HTMLElement>('button:not([disabled]), input')].filter((el) => el.offsetParent !== null);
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
  closeBtn.addEventListener('click', teardown);

  // ------------------------------------------------------------ arranque
  canvasView.setSpin(st.spin);
  build();
  void loadMemory();
  closeBtn.focus({ preventScroll: true });

  return {
    close: teardown,
    refresh: () => {
      if (!st.closing) build();
    },
  };
}
