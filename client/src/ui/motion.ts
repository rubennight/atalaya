// Movimiento de la interfaz: entradas y salidas suaves para todo lo que aparece o desaparece.
//
// Por qué JavaScript y no solo CSS: `[hidden] { display: none }` corta de golpe y no deja animar la salida. `setShown`
// anima la entrada, espera a que termine la salida y solo entonces pone `hidden`. Se usa la Web Animations API (sin
// dependencias) y todo se apaga con `prefers-reduced-motion`.

/** Curva de desaceleración suave (easeOutQuint): arranca rápido y se asienta despacio, sin rebotes. */
export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Para salidas: acelera, como algo que se retira. */
const EASE_IN = 'cubic-bezier(0.64, 0, 0.78, 0)';

export type Preset = 'rise' | 'fade' | 'drop' | 'toast' | 'modal';

interface Spec {
  from: Keyframe;
  dur: number;
  out: Keyframe;
  outDur: number;
}

// Entrada ~350–420 ms con desaceleración; salida más corta (~200 ms) y con aceleración: lo que se va no debe estorbar.
const SPECS: Record<Preset, Spec> = {
  rise: { from: { opacity: 0, transform: 'translateY(14px)' }, dur: 420, out: { opacity: 0, transform: 'translateY(-8px)' }, outDur: 220 },
  fade: { from: { opacity: 0 }, dur: 320, out: { opacity: 0 }, outDur: 200 },
  drop: { from: { opacity: 0, transform: 'translateY(10px)' }, dur: 200, out: { opacity: 0, transform: 'translateY(8px)' }, outDur: 140 },
  toast: { from: { opacity: 0, transform: 'translateY(100%)' }, dur: 420, out: { opacity: 0, transform: 'translateY(100%)' }, outDur: 260 },
  modal: { from: { opacity: 0, transform: 'translateY(18px) scale(0.985)' }, dur: 380, out: { opacity: 0, transform: 'translateY(10px) scale(0.99)' }, outDur: 220 },
};

export const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Animación de visibilidad en curso por elemento, para poder cancelarla si la persona vuelve a pedirlo. */
const running = new WeakMap<Element, Animation>();
/** Elementos que están saliendo ahora mismo (aún sin `hidden`). */
const leaving = new WeakSet<Element>();

function play(el: Element, frames: Keyframe[], duration: number, easing: string, fill: FillMode): Animation | undefined {
  if (reducedMotion() || typeof el.animate !== 'function') return undefined;
  running.get(el)?.cancel();
  const a = el.animate(frames, { duration, easing, fill });
  running.set(el, a);
  return a;
}

/**
 * Muestra u oculta un elemento con animación. Es idempotente (se puede llamar en cada repintado) y seguro ante
 * carreras: si mientras sale se pide mostrarlo de nuevo, la salida se cancela. `after` corre cuando ya quedó oculto.
 */
export function setShown(el: HTMLElement, show: boolean, preset: Preset = 'rise', after?: () => void): void {
  const spec = SPECS[preset];
  if (show) {
    if (!el.hidden && !leaving.has(el)) return;
    leaving.delete(el);
    el.style.pointerEvents = '';
    el.hidden = false;
    play(el, [spec.from, { opacity: 1, transform: 'none' }], spec.dur, EASE, 'backwards');
    return;
  }
  if (el.hidden || leaving.has(el)) return;
  const done = (): void => {
    if (!leaving.has(el)) return; // se volvió a pedir mientras salía
    leaving.delete(el);
    el.hidden = true;
    el.style.pointerEvents = '';
    running.get(el)?.cancel();
    after?.();
  };
  leaving.add(el);
  // Mientras sale no debe recibir clics. `fill: both` mantiene el último fotograma hasta poner `hidden` (sin parpadeo).
  el.style.pointerEvents = 'none';
  const a = play(el, [{ opacity: 1, transform: 'none' }, spec.out], spec.outDur, EASE_IN, 'both');
  if (!a) return done();
  a.onfinish = done;
}

/** Entrada de una ventana modal: el velo se funde y la ventana (primer hijo) sube un poco mientras se asienta. */
export function modalIn(overlay: HTMLElement): void {
  if (reducedMotion() || typeof overlay.animate !== 'function') return;
  overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: EASE });
  (overlay.firstElementChild as HTMLElement | null)?.animate([{ opacity: 0, transform: 'translateY(22px) scale(0.985)' }, { opacity: 1, transform: 'none' }], { duration: 460, easing: EASE });
}

/** Salida de una ventana modal; `done` corre al terminar (o al instante con movimiento reducido). */
export function modalOut(overlay: HTMLElement, done: () => void): void {
  overlay.style.pointerEvents = 'none';
  if (reducedMotion() || typeof overlay.animate !== 'function') return done();
  (overlay.firstElementChild as HTMLElement | null)?.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(14px) scale(0.99)' }], { duration: 240, easing: EASE_IN, fill: 'forwards' });
  overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-in', fill: 'forwards' }).onfinish = done;
}

/** Entrada escalonada de una lista de filas (menú, agentes del proyecto): cada una llega unos milisegundos después. */
export function staggerIn(els: Element[], step = 38, cap = 10): void {
  if (reducedMotion()) return;
  els.forEach((el, i) => {
    if (typeof el.animate !== 'function') return;
    el.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], {
      duration: 420,
      easing: EASE,
      delay: Math.min(i, cap) * step,
      fill: 'backwards',
    });
  });
}

/** Reaparece un texto que cambió (nombre del agente, hanzi): sube suavemente desde abajo. */
export function swapIn(el: Element): void {
  if (reducedMotion() || typeof el.animate !== 'function') return;
  el.animate([{ opacity: 0, transform: 'translateY(0.22em)' }, { opacity: 1, transform: 'none' }], { duration: 480, easing: EASE });
}

/**
 * Cambio global con fundido cruzado (tema, chino): usa View Transitions si el navegador las tiene; si no, aplica el
 * cambio sin más. Mientras dura (~0,4 s) la página no recibe clics, por eso solo se usa en cambios de interruptor.
 */
export function crossfade(change: () => void): void {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (reducedMotion() || typeof d.startViewTransition !== 'function') return change();
  d.startViewTransition(change);
}
