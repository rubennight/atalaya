// Modo demo (`npm run demo`): agentes y conversaciones ficticias para ver la interfaz sin sesiones reales.
import type { AgentInfo, AgentStatus, DialogueEntry } from '../shared/types.ts';
import { baseName, hash32 } from '../shared/names.ts';

interface DemoAgent {
  sessionId: string;
  cwd: string;
  title: string;
  script: Array<[DialogueEntry['kind'], string, string?]>;
}

const SCRIPTS: DemoAgent[] = [
  {
    sessionId: 'demo-0001-neon-api',
    cwd: 'C:\\demo\\neon-api',
    title: 'refactor del módulo de pagos',
    script: [
      ['user', 'Separa la lógica de cobro del controlador y agrega pruebas.'],
      ['agent', 'Entendido. Primero reviso cómo está armado el controlador de pagos.'],
      ['tool', 'Grep: class PagoController', 'Grep'],
      ['result', '3 coincidencias en src/main/java/mx/neon/pagos'],
      ['tool', 'Read: src/main/java/mx/neon/pagos/PagoController.java', 'Read'],
      ['agent', 'El controlador mezcla validación, cálculo de comisión y persistencia. Voy a extraer un servicio de dominio.'],
      ['tool', 'Write: src/main/java/mx/neon/pagos/CobroService.java', 'Write'],
      ['agent', 'Listo el servicio. Ahora corro las pruebas para ver que nada se rompió.'],
      ['tool', 'Bash: mvn -q test', 'Bash'],
      ['result', 'Tests run: 24, Failures: 0, Errors: 0, Skipped: 0'],
      [
        'agent',
        [
          '## Resumen del refactor',
          '',
          'Todo en **verde**: 24 pruebas, 0 fallos. El controlador quedó en *40 líneas* y la comisión ya tiene sus pruebas unitarias.',
          '',
          '### Qué cambió',
          '',
          '- Nuevo `CobroService` con la lógica de cobro',
          '  - validación del monto',
          '  - cálculo de comisión (`monto * tasa`)',
          '- `PagoController` solo delega y responde',
          '- [x] Pruebas unitarias de la comisión',
          '- [ ] Pendiente: documentar el endpoint',
          '',
          '| Archivo | Antes | Después |',
          '|:--|--:|--:|',
          '| `PagoController.java` | 210 | 40 |',
          '| `CobroService.java` | — | 95 |',
          '',
          '```java',
          'BigDecimal comision = monto.multiply(tasa);',
          '```',
          '',
          '> Siguiente paso: revisar la [guía de estilo](https://example.com/guia).',
        ].join('\n'),
      ],
    ],
  },
  {
    sessionId: 'demo-0002-neon-api',
    cwd: 'C:\\demo\\neon-api',
    title: 'migración de base de datos',
    script: [
      ['user', 'Genera la migración Flyway para agregar la columna folio_fiscal.'],
      ['agent', 'Reviso las migraciones existentes para respetar la numeración.'],
      ['tool', 'Glob: **/db/migration/*.sql', 'Glob'],
      ['result', 'V1__base.sql  V2__usuarios.sql  V3__pagos.sql'],
      ['tool', 'Write: src/main/resources/db/migration/V4__folio_fiscal.sql', 'Write'],
      ['agent', 'Creé V4 con la columna y un índice único. ¿Quieres que la aplique en la base local?'],
    ],
  },
  {
    sessionId: 'demo-0003-vapor-ui',
    cwd: 'C:\\demo\\vapor-ui',
    title: 'tema visual',
    script: [
      ['user', 'El contraste del botón primario es muy bajo en modo oscuro.'],
      ['agent', 'Tienes razón: el magenta sobre púrpura queda en 2.1:1. Lo subo a 4.5:1 como mínimo.'],
      ['tool', 'Edit: src/theme/tokens.css', 'Edit'],
      ['result', 'El archivo se actualizó correctamente.'],
      ['agent', 'Ajusté los tokens y revisé los tres botones principales. Cumplen WCAG AA.'],
    ],
  },
  {
    sessionId: 'demo-0004-cyber-docs',
    cwd: 'C:\\demo\\cyber-docs',
    title: 'documentación',
    script: [
      ['user', 'Redacta la guía de instalación en español.'],
      ['agent', 'Empiezo con los requisitos y luego los pasos por sistema operativo.'],
      ['tool', 'Write: docs/instalacion.md', 'Write'],
      ['agent', 'Guía lista. Dejé una sección de problemas frecuentes al final.'],
    ],
  },
];

function statusAt(index: number, t: number): AgentStatus {
  const cycle = Math.floor(t / 25_000);
  const r = hash32(`${index}:${cycle}`) % 6;
  if (r === 3) return 'waiting';
  if (r === 2) return 'idle';
  return 'working';
}

export class Demo {
  private readonly started = Date.now();
  private readonly listeners = new Map<string, Set<(e: DialogueEntry) => void>>();
  private readonly shown = new Map<string, number>();
  private timer: NodeJS.Timeout | undefined;

  start(): void {
    this.timer = setInterval(() => this.tick(), 4000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  static idOf(a: DemoAgent): string {
    return `demo:${a.sessionId}`;
  }

  agents(now = Date.now()): Array<Omit<AgentInfo, 'location' | 'name' | 'seed'>> {
    return SCRIPTS.map((a, i) => {
      const status = statusAt(i, now);
      return {
        id: Demo.idOf(a),
        sessionId: a.sessionId,
        account: 'demo',
        pid: 90000 + i,
        cwd: a.cwd,
        status,
        waitingFor: status === 'waiting' ? 'aprobar: Bash mvn clean install' : undefined,
        title: a.title,
        startedAt: this.started - i * 60_000,
        updatedAt: now,
        demo: true,
      };
    });
  }

  find(agentId: string): DemoAgent | undefined {
    return SCRIPTS.find((a) => Demo.idOf(a) === agentId);
  }

  private entry(a: DemoAgent, n: number): DialogueEntry {
    const [kind, text, tool] = a.script[n % a.script.length];
    return { id: `${a.sessionId}.${n}`, at: Date.now(), kind, text, ...(tool ? { tool } : {}) };
  }

  /** Lo que ya "se dijo" al conectarse. */
  history(agentId: string): DialogueEntry[] {
    const a = this.find(agentId);
    if (!a) return [];
    const upTo = Math.min(this.shown.get(agentId) ?? 0, a.script.length * 4);
    const base = Math.max(3, upTo);
    this.shown.set(agentId, base);
    return Array.from({ length: base }, (_, n) => this.entry(a, n));
  }

  subscribe(agentId: string, cb: (e: DialogueEntry) => void): () => void {
    let set = this.listeners.get(agentId);
    if (!set) this.listeners.set(agentId, (set = new Set()));
    set.add(cb);
    return () => set!.delete(cb);
  }

  private tick(): void {
    SCRIPTS.forEach((a, i) => {
      const id = Demo.idOf(a);
      const subs = this.listeners.get(id);
      if (!subs?.size || statusAt(i, Date.now()) !== 'working') return;
      const n = this.shown.get(id) ?? 3;
      this.shown.set(id, n + 1);
      const e = this.entry(a, n);
      for (const cb of subs) cb(e);
    });
  }
}

export const demoLocationName = (cwd: string): string => baseName(cwd);
