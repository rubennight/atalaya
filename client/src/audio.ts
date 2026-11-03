// Sonidos de interfaz con WebAudio imitando un teclado mecánico "cream" (interruptores lineales, carcasa y placa que
// amortiguan): un golpe grave y redondo ("thock") en lugar de pitidos. Sin archivos: todo se sintetiza.
//
// Cada pulsación suma tres capas muy cortas:
//  · cuerpo: seno que cae de tono (la tapa del interruptor chocando con la base), suavizado con un paso bajo;
//  · tecla: ráfaga de ruido filtrada en medios-graves (el plástico de la keycap, sin el "clic" agudo de los azules);
//  · eco: la carcasa resonando un instante después, mucho más suave.
// Cada golpe varía un poco de tono y volumen al azar para que no suene a muestra repetida.
export class Sfx {
  enabled = true;
  private ctx: AudioContext | undefined;
  private noise: AudioBuffer | undefined;

  private audio(): AudioContext | undefined {
    if (!this.enabled) return undefined;
    if (!this.ctx) {
      try {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return undefined;
        this.ctx = new Ctor();
      } catch {
        return undefined;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** Medio segundo de ruido blanco, creado una vez y reutilizado por todas las pulsaciones. */
  private noiseBuf(ctx: AudioContext): AudioBuffer {
    if (!this.noise) {
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
    }
    return this.noise;
  }

  /**
   * Una pulsación. `body` es el tono grave del golpe (Hz), `size` alarga el cuerpo (una barra espaciadora es más grande
   * que una letra), `vol` el volumen general y `delay` el retraso en segundos.
   */
  key(body: number, size = 1, vol = 1, delay = 0): void {
    const ctx = this.audio();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const jitter = 1 + (Math.random() - 0.5) * 0.14;
    const level = vol * (0.85 + Math.random() * 0.3);
    const out = ctx.createGain();
    out.gain.value = 0.9;
    out.connect(ctx.destination);

    // Cuerpo: el "thock". Cae de tono rápido (~40 %) y se apaga en ~90 ms; el paso bajo le quita todo lo áspero.
    const f0 = body * jitter;
    const dur = 0.09 * size;
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.6, t0 + dur);
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.16 * level, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(lp).connect(g).connect(out);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);

    // Tecla: ruido en banda media-grave, 25 ms. Es lo que da el tacto de "plástico grueso".
    const src = ctx.createBufferSource();
    const bp = ctx.createBiquadFilter();
    const ng = ctx.createGain();
    src.buffer = this.noiseBuf(ctx);
    bp.type = 'bandpass';
    bp.frequency.value = 1100 * jitter;
    bp.Q.value = 0.9;
    ng.gain.setValueAtTime(0.0001, t0);
    ng.gain.exponentialRampToValueAtTime(0.09 * level, t0 + 0.002);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.025 * size);
    src.connect(bp).connect(ng).connect(out);
    src.start(t0, Math.random() * 0.3);
    src.stop(t0 + 0.05);

    // Eco: la carcasa devolviendo el golpe, una octava abajo y casi inaudible.
    const echo = ctx.createOscillator();
    const eg = ctx.createGain();
    echo.type = 'sine';
    echo.frequency.setValueAtTime(f0 * 0.5, t0 + 0.012);
    eg.gain.setValueAtTime(0.0001, t0 + 0.012);
    eg.gain.exponentialRampToValueAtTime(0.05 * level, t0 + 0.02);
    eg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.012 + dur * 1.6);
    echo.connect(eg).connect(out);
    echo.start(t0 + 0.012);
    echo.stop(t0 + 0.04 + dur * 1.6);
  }

  /** Letra que se escribe en el diálogo: pulsación ligera, un poco distinta según el agente. */
  tick(voice = 0): void {
    this.key(210 + voice * 14, 0.8, 0.55);
  }

  /** Moverse por el menú: una tecla suave y más aguda. */
  move(): void {
    this.key(260, 0.7, 0.6);
  }

  /** Aceptar: la barra espaciadora (más grave y más larga). */
  ok(): void {
    this.key(150, 1.3, 1);
  }

  /** Volver: dos pulsaciones suaves, la segunda más grave. */
  back(): void {
    this.key(200, 0.9, 0.7);
    this.key(160, 1, 0.7, 0.07);
  }

  /** Error: golpe seco y hondo, como pulsar a fondo una tecla grande; sin zumbidos. */
  error(): void {
    this.key(105, 1.8, 1.1);
    this.key(90, 1.8, 0.8, 0.11);
  }

  /** Un agente te necesita: tres pulsaciones que suben, como alguien tecleando para llamar tu atención. */
  alert(): void {
    [180, 215, 260].forEach((f, i) => this.key(f, 1, 0.9, i * 0.1));
  }
}
