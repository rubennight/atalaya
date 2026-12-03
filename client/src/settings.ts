// Preferencias de la interfaz, guardadas en el navegador.
export interface Settings {
  sound: boolean;
  /** Avanzar solo el diálogo (si no, hay que hacer clic/Espacio). */
  auto: boolean;
  /** Mostrar las anotaciones en chino (no incluye el hanzi de ATALAYA ni el de los agentes). */
  zh: boolean;
  /** Mostrar los textos en español; apagado queda el chino donde hay traducción. Nunca a la vez que `zh` apagado. */
  es: boolean;
  /** Columna de SUBAGENTES del proyecto (a la derecha de los agentes activos). */
  subs: boolean;
}

const KEY = 'atalaya.settings';
const DEFAULTS: Settings = { sound: true, auto: true, zh: true, es: true, subs: true };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings>;
      // Solo se toman los ajustes que siguen existiendo (crt y fit se retiraron con el rediseño; `menu`, cuando ACCIONES
      // pasó a ser un botón flotante que nace cerrado).
      const s = { sound: saved.sound ?? DEFAULTS.sound, auto: saved.auto ?? DEFAULTS.auto, zh: saved.zh ?? DEFAULTS.zh, es: saved.es ?? DEFAULTS.es, subs: saved.subs ?? DEFAULTS.subs };
      // Con los dos idiomas apagados no quedaría texto que leer: se recupera el español.
      if (!s.zh && !s.es) s.es = true;
      return s;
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
