// Ventana de terminal real (xterm.js) conectada a un pseudo-terminal del servidor.
// Se monta sobre el <body>, fuera del flujo de la página: xterm calcula el ratón con getBoundingClientRect y se
// confunde si un ancestro tiene transform (por eso nunca debe vivir dentro de un contenedor escalado).
import { api, openPty } from '../net.ts';
import { T, zhMode } from './zh.ts';
import { EASE, reducedMotion } from './motion.ts';
import { THEME_LIST, currentTheme, currentThemeId, onThemeChange, resolveTheme, setTheme } from './themes.ts';

export interface TerminalWindow {
  close(): void;
  readonly ptyId: string;
}


export function openTerminal(opts: { ptyId: string; title: string; onClose: () => void; onError: (msg: string) => void }): TerminalWindow | undefined {
  if (typeof Terminal === 'undefined' || typeof FitAddon === 'undefined') {
    opts.onError('xterm.js no está disponible: ejecuta `npm install` y reinicia ATALAYA.');
    return undefined;
  }
  const overlay = document.createElement('div');
  overlay.className = 'tmodal';
  overlay.innerHTML = `
    <div class="twin">
      <div class="tbar"><span class="ttitle"></span><span class="tbtns"><button class="tbtn" data-act="theme" title="${T('Cambiar tema de la terminal · 切换终端主题')}" aria-haspopup="true"><span class="es">TEMA</span> <span lang="zh">主题</span></button><div class="tmenu" hidden></div><button class="tbtn" data-act="help" title="${T('Atajos · 快捷键')}">?</button><button class="tbtn" data-act="close" title="${T('Cerrar ventana (Alt+Q) · 关闭窗口（Alt+Q）')}">x</button></span></div>
      <div class="tbody"></div>
      <div class="tfoot"><span class="es">Alt+Q: volver a ATALAYA · la sesión sigue viva · Esc, flechas y Ctrl+C van al agente · esquina: tamaño (doble clic: restablecer)</span><span class="z" lang="zh">Alt+Q：返回 ATALAYA · 会话仍在运行 · Esc、方向键和 Ctrl+C 会发送给智能体 · 拖动角落调整大小（双击还原）</span></div>
      <div class="tgrip" title="Arrastra para cambiar ancho y alto · doble clic: restablecer"></div>
    </div>`;
  (overlay.querySelector('.ttitle') as HTMLElement).textContent = opts.title;
  document.body.append(overlay);
  // Entrada: el velo se funde y la ventana sube un poco mientras se asienta.
  overlay.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: EASE });
  (overlay.querySelector('.twin') as HTMLElement).animate?.(
    [{ opacity: 0, transform: 'translateY(22px) scale(0.985)' }, { opacity: 1, transform: 'none' }],
    { duration: 460, easing: EASE },
  );
  const body = overlay.querySelector('.tbody') as HTMLElement;

  const term = new Terminal({
    fontFamily: '"Cascadia Mono", Consolas, "DejaVu Sans Mono", "Courier New", monospace',
    fontSize: 14,
    lineHeight: 1.1,
    cursorBlink: true,
    scrollback: 5000,
    allowProposedApi: true,
    theme: currentTheme().xterm,
  });
  const win = overlay.querySelector('.twin') as HTMLElement;
  const menuEl = overlay.querySelector('.tmenu') as HTMLElement;
  // El marco ya se pinta solo con las variables CSS globales; xterm necesita que le pasemos la paleta.
  const offTheme = onThemeChange((t) => {
    term.options.theme = t.xterm;
  });

  // Tamaño de la ventana: se guarda en px y se acota al viewport actual. La ventana está centrada, así que al arrastrar
  // la esquina se mueve el doble del desplazamiento para que la esquina siga bajo el puntero.
  const SIZE_KEY = 'atalaya.termSize';
  const MIN_W = 360;
  const MIN_H = 240;
  const setSize = (w: number | undefined, h: number | undefined) => {
    if (w === undefined || h === undefined) {
      win.style.removeProperty('--t-w');
      win.style.removeProperty('--t-h');
      return;
    }
    win.style.setProperty('--t-w', `${Math.round(Math.min(Math.max(w, MIN_W), window.innerWidth))}px`);
    win.style.setProperty('--t-h', `${Math.round(Math.min(Math.max(h, MIN_H), window.innerHeight))}px`);
  };
  try {
    const saved = JSON.parse(localStorage.getItem(SIZE_KEY) ?? 'null') as { w?: number; h?: number } | null;
    if (saved && Number.isFinite(saved.w) && Number.isFinite(saved.h)) setSize(saved.w, saved.h);
  } catch {
    // sin tamaño guardado: el de por defecto
  }
  const grip = overlay.querySelector('.tgrip') as HTMLElement;
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const w0 = win.offsetWidth;
    const h0 = win.offsetHeight;
    const move = (m: PointerEvent) => setSize(w0 + 2 * (m.clientX - x0), h0 + 2 * (m.clientY - y0));
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      try {
        localStorage.setItem(SIZE_KEY, JSON.stringify({ w: win.offsetWidth, h: win.offsetHeight }));
      } catch {
        // modo privado: el tamaño vale solo para esta sesión
      }
      term.focus();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => {
    setSize(undefined, undefined);
    try {
      localStorage.removeItem(SIZE_KEY);
    } catch {
      // nada que borrar
    }
  });

  const pickTheme = (id: string) => {
    setTheme(id); // global: repinta toda la interfaz y, por la suscripción, también xterm
    menuEl.hidden = true;
    term.focus();
  };
  const renderMenu = () => {
    const cur = currentThemeId();
    menuEl.replaceChildren(
      ...THEME_LIST.map((t) => {
        const b = document.createElement('button');
        b.dataset.theme = t.id;
        if (t.id === cur) b.className = 'on';
        const sw = document.createElement('span');
        sw.className = 'sw';
        sw.style.background = resolveTheme(t.id).swatch;
        b.append(sw, T(`${t.name} · ${t.nameZh}`));
        return b;
      }),
    );
  };
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(body);

  let closed = false;
  let sending: Promise<unknown> = Promise.resolve();
  // Las pulsaciones se mandan en orden, una petición a la vez.
  const send = (path: string, data: unknown) => {
    sending = sending.then(() => api.post(path, data)).catch(() => undefined);
  };
  const base = `/api/pty/${encodeURIComponent(opts.ptyId)}`;
  const resize = () => {
    try {
      fit.fit();
    } catch {
      return;
    }
    send(`${base}/resize`, { cols: term.cols, rows: term.rows });
  };

  // Al conectar, el servidor reenvía los últimos 200 KB de salida, que incluyen las consultas que Claude Code le hizo a
  // la terminal (posición del cursor, atributos del dispositivo, colores…). xterm las contesta solo al reproducirlas, y
  // esas respuestas viajarían a Claude Code como si las hubieras tecleado: de ahí los caracteres basura interminables en
  // su prompt. Durante la reproducción se descarta todo lo que xterm "escriba".
  let replaying = false;
  term.onData((d) => {
    if (!replaying) send(`${base}/input`, { data: d });
  });
  term.attachCustomKeyEventHandler((e) => {
    if (e.type === 'keydown' && e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'q') {
      close();
      return false;
    }
    return true;
  });

  const stop = openPty(opts.ptyId, {
    reset: (d) => {
      term.reset();
      if (!d) return;
      replaying = true;
      // xterm procesa la escritura de forma asíncrona: la bandera se baja cuando ya la analizó entera.
      term.write(d, () => {
        replaying = false;
      });
    },
    data: (d) => term.write(d),
    exit: (code) => term.write(`\r\n\x1b[35m[ el proceso terminó con código ${code} — cierra esta ventana con Alt+Q${zhMode.on ? ` · 进程已结束，退出码 ${code}，按 Alt+Q 关闭窗口` : ''} ]\x1b[0m\r\n`),
  });

  const onWin = () => resize();
  window.addEventListener('resize', onWin);
  // Al cambiar el tamaño de la ventana, reajusta columnas/filas; con retardo para no inundar al servidor mientras se arrastra.
  let fitTimer: ReturnType<typeof setTimeout> | undefined;
  const ro = new ResizeObserver(() => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(resize, 80);
  });
  ro.observe(body);
  // Alt+Q también debe funcionar si el foco no está dentro de xterm.
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'q') {
      e.preventDefault();
      close();
    }
  };
  document.addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => {
    resize();
    term.focus();
  });
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const pick = target.closest('[data-theme]')?.getAttribute('data-theme');
    if (pick) return pickTheme(pick);
    const act = target.closest('[data-act]')?.getAttribute('data-act');
    if (act !== 'theme') menuEl.hidden = true;
    if (act === 'theme') {
      renderMenu();
      menuEl.hidden = !menuEl.hidden;
    } else if (act === 'close') close();
    else if (act === 'help') term.write(`\r\n\x1b[36m[ Alt+Q cierra la ventana; la sesión de Claude Code sigue viva en el servidor${zhMode.on ? ' · Alt+Q 关闭窗口，Claude Code 会话仍在服务器上运行' : ''} ]\x1b[0m\r\n`);
    else if (e.target === overlay) term.focus();
  });

  function close(): void {
    if (closed) return;
    closed = true;
    stop();
    window.removeEventListener('resize', onWin);
    ro.disconnect();
    offTheme();
    clearTimeout(fitTimer);
    document.removeEventListener('keydown', onKey, true);
    opts.onClose();
    // Salida: la ventana se retira con un fundido y solo entonces se libera xterm (si se liberara antes, el cuerpo
    // se vería en blanco mientras desaparece). Sin animación (movimiento reducido) se cierra al instante.
    const finish = (): void => {
      term.dispose();
      overlay.remove();
    };
    overlay.style.pointerEvents = 'none';
    if (reducedMotion() || typeof overlay.animate !== 'function') return finish();
    (overlay.querySelector('.twin') as HTMLElement).animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(14px) scale(0.99)' }],
      { duration: 240, easing: 'cubic-bezier(0.64, 0, 0.78, 0)', fill: 'forwards' },
    );
    const fade = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-in', fill: 'forwards' });
    fade.onfinish = finish;
  }
  return { close, ptyId: opts.ptyId };
}
