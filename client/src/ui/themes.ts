// Temas: Auto (sigue al sistema), Claro y Oscuro, como en chinesemarxism.org. Los colores de la interfaz viven en
// style.css (variables bajo `:root[data-theme]`); aquí solo se decide cuál está activo y se da a xterm su paleta,
// porque xterm pinta en un canvas y no puede leer variables CSS.
export interface Theme {
  id: string;
  name: string;
  /** Una línea para el aviso al cambiar. */
  note: string;
  nameZh: string;
  noteZh: string;
  dark: boolean;
  /** Color de muestra para el selector de la terminal. */
  swatch: string;
  xterm: Record<string, string>;
}

const LIGHT: Theme = {
  id: 'light', name: 'Claro', nameZh: '浅色', note: 'Papel blanco, tinta negra, rojo y azul', noteZh: '白纸、黑墨、红与蓝', dark: false, swatch: '#ffffff',
  xterm: {
    background: '#ffffff', foreground: '#0a0a0a', cursor: '#d4140b', cursorAccent: '#ffffff', selectionBackground: '#b9c4ff',
    black: '#0a0a0a', red: '#d4140b', green: '#1b7f3a', yellow: '#9a6b00', blue: '#1a3dff', magenta: '#a0308f', cyan: '#0a7f8f', white: '#555555',
    brightBlack: '#555555', brightRed: '#ee3a2f', brightGreen: '#2a9d4e', brightYellow: '#b88400', brightBlue: '#4263ff', brightMagenta: '#bd4cab', brightCyan: '#1c99a9', brightWhite: '#0a0a0a',
  },
};
const DARK: Theme = {
  id: 'dark', name: 'Oscuro', nameZh: '深色', note: 'Negro de imprenta con rojo y azul claros', noteZh: '印刷黑底配浅红与浅蓝', dark: true, swatch: '#0a0a0a',
  xterm: {
    background: '#0a0a0a', foreground: '#f2f2ee', cursor: '#ff5a4e', cursorAccent: '#0a0a0a', selectionBackground: '#2b3470',
    black: '#0a0a0a', red: '#ff5a4e', green: '#5ed67e', yellow: '#ffd24a', blue: '#8fa2ff', magenta: '#e58ad8', cyan: '#6ad7e5', white: '#b0b0ac',
    brightBlack: '#6f6f6b', brightRed: '#ff8277', brightGreen: '#85e89c', brightYellow: '#ffe07d', brightBlue: '#b4c0ff', brightMagenta: '#f0aee6', brightCyan: '#94e6ef', brightWhite: '#ffffff',
  },
};

const REAL: Theme[] = [LIGHT, DARK];

/** "Auto" no es un tema propio: sigue al sistema (claro u oscuro). */
export const AUTO = 'auto';

export const THEME_LIST: Array<{ id: string; name: string; nameZh: string }> = [
  { id: AUTO, name: 'Auto (como el sistema)', nameZh: '自动（跟随系统）' },
  ...REAL.map((t) => ({ id: t.id, name: t.name, nameZh: t.nameZh })),
];

export const DEFAULT_THEME = AUTO;
const KEY = 'atalaya.theme';

function systemDark(): boolean {
  return typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)').matches : false;
}

export function resolveTheme(id: string): Theme {
  const real = id === AUTO ? (systemDark() ? 'dark' : 'light') : id;
  return REAL.find((t) => t.id === real) ?? LIGHT;
}

export function loadThemeId(): string {
  try {
    const id = localStorage.getItem(KEY);
    // Los ids de versiones anteriores (oscuro daltónico, ANSI…) ya no existen: se ignoran y se vuelve a Auto.
    if (id && (id === AUTO || REAL.some((t) => t.id === id))) return id;
  } catch {
    // sin almacenamiento: el de por defecto
  }
  return DEFAULT_THEME;
}

type Listener = (t: Theme) => void;
const listeners = new Set<Listener>();
let currentId = DEFAULT_THEME;

export function currentThemeId(): string {
  return currentId;
}

export function currentTheme(): Theme {
  return resolveTheme(currentId);
}

/** Suscripción a los cambios (la terminal repinta xterm). Devuelve la función para darse de baja. */
export function onThemeChange(cb: Listener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function paint(): void {
  const t = currentTheme();
  document.documentElement.dataset.theme = t.id;
  for (const cb of listeners) cb(t);
}

export function setTheme(id: string): void {
  currentId = id === AUTO || REAL.some((t) => t.id === id) ? id : DEFAULT_THEME;
  try {
    localStorage.setItem(KEY, currentId);
  } catch {
    // modo privado: el tema vale solo para esta sesión
  }
  paint();
}

/** Aplica el tema guardado al arrancar y sigue al sistema cuando está en Auto. */
export function initTheme(): void {
  currentId = loadThemeId();
  paint();
  if (typeof matchMedia === 'function') {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (currentId === AUTO) paint();
    });
  }
}

/** Siguiente tema de la lista (para el botón de la cabecera). */
export function nextThemeId(): string {
  const i = THEME_LIST.findIndex((t) => t.id === currentId);
  return (THEME_LIST[(i + 1) % THEME_LIST.length] as { id: string }).id;
}

export function themeName(id: string): string {
  return THEME_LIST.find((t) => t.id === id)?.name ?? id;
}

export function themeNameZh(id: string): string {
  return THEME_LIST.find((t) => t.id === id)?.nameZh ?? id;
}
