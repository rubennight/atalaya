// Preferencias de la interfaz, guardadas en el navegador.
export interface Settings {
  sound: boolean;
  /** Avanzar solo el diálogo (si no, hay que hacer clic/Espacio). */
  auto: boolean;
  /** Mostrar las anotaciones en chino (no incluye el hanzi de ATALAYA ni el de los agentes). */
  zh: boolean;
  /** Panel ACCIONES (a la derecha del diálogo). */
  menu: boolean;
  /** Columna de SUBAGENTES del proyecto (a la derecha de los agentes activos). */
  subs: boolean;
}

const KEY = 'atalaya.settings';
const DEFAULTS: Settings = { sound: true, auto: true, zh: true, menu: true, subs: true };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings>;
      // Solo se toman los ajustes que siguen existiendo (crt y fit se retiraron con el rediseño).
      return { sound: saved.sound ?? DEFAULTS.sound, auto: saved.auto ?? DEFAULTS.auto, zh: saved.zh ?? DEFAULTS.zh, menu: saved.menu ?? DEFAULTS.menu, subs: saved.subs ?? DEFAULTS.subs };
    }
  } catch {
    // sin almacenamiento: valores por defecto
  }
  return { ...DEFAULTS };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // modo privado: no pasa nada
  }
}
