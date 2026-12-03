// Script clásico (no módulo) que corre antes de pintar: pone el tema guardado en <html> para que no haya un destello
// claro u oscuro mientras carga el resto. Es JavaScript válido a propósito, sin tipos: no se importa desde ningún sitio.
try {
  const saved = localStorage.getItem('atalaya.theme');
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = saved === 'light' || saved === 'dark' ? saved : dark ? 'dark' : 'light';
  // Lo mismo con las anotaciones en chino: si se apagaron, no deben verse ni un instante mientras carga el resto.
  const prefs = JSON.parse(localStorage.getItem('atalaya.settings') || '{}');
  document.documentElement.dataset.zh = prefs && prefs.zh === false ? 'off' : 'on';
  // Y con el español (si se apagó, solo si el chino sigue encendido: nunca los dos a la vez).
  document.documentElement.dataset.es = prefs && prefs.es === false && prefs.zh !== false ? 'off' : 'on';
  // Y con la columna de SUBAGENTES: si se ocultó, nace ya cerrada (sin animación de cierre al cargar).
  document.documentElement.dataset.subs = prefs && prefs.subs === false ? 'off' : 'on';
} catch (e) {
  // sin almacenamiento: initTheme() decide después
}
