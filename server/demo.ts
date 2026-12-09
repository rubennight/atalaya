// Modo demo (`npm run demo`): agentes y conversaciones ficticias para ver la interfaz sin sesiones reales.
import type { AgentInfo, AgentStatus, DialogueEntry, BrainGroup, BrainMemory, BrainNote, BrainProblem, NoteType, ProblemKind, Touch, TouchAction } from '../shared/types.ts';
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

// ---------------------------------------------------------------- CEREBRO de la demo

type DemoNote = [group: string, file: string, type: NoteType, description: string, links?: string[], indexed?: boolean];

const DEMO_GROUPS: BrainGroup[] = [
  { id: 'demo|~', label: 'GLOBAL', account: 'demo' },
  { id: 'demo|neon-api', label: 'NEON-API', cwd: 'C:\\demo\\neon-api', account: 'demo' },
  { id: 'demo|vapor-ui', label: 'VAPOR-UI', cwd: 'C:\\demo\\vapor-ui', account: 'demo' },
  { id: 'demo|cyber-docs', label: 'CYBER-DOCS', cwd: 'C:\\demo\\cyber-docs', account: 'demo' },
];

const DEMO_NOTES: DemoNote[] = [
  ['demo|~', 'CLAUDE.md', 'instructions', 'Instrucciones globales de la cuenta.'],
  ['demo|~', 'responde-breve.md', 'user', 'Respuestas cortas y al grano.'],
  ['demo|~', 'commits-en-espanol.md', 'feedback', ''],
  ['demo|neon-api', 'MEMORY.md', 'index', '', ['sin-orm.md', 'pruebas-reales.md', 'auth-jwt.md', 'puerto-8080.md', 'panel-grafana.md', 'migraciones.md']],
  ['demo|neon-api', 'sin-orm.md', 'feedback', 'SQL a mano: nada de ORM.', ['pruebas-reales.md']],
  ['demo|neon-api', 'pruebas-reales.md', 'feedback', 'Las pruebas usan una base real, no mocks.', ['migraciones.md', 'semillas.md']],
  ['demo|neon-api', 'auth-jwt.md', 'project', 'La autenticación va con JWT de 15 minutos.', ['sin-orm.md']],
  ['demo|neon-api', 'puerto-8080.md', 'project', 'El servidor de desarrollo escucha en 8080.'],
  ['demo|neon-api', 'panel-grafana.md', 'reference', 'Dónde están los paneles de métricas.'],
  ['demo|neon-api', 'migraciones.md', 'project', 'Cada migración lleva su vuelta atrás.'],
  ['demo|neon-api', 'deploy-viernes.md', 'feedback', 'No desplegar en viernes.', [], false],
  ['demo|vapor-ui', 'MEMORY.md', 'index', '', ['tokens-color.md', 'sin-tailwind.md', 'figma.md']],
  ['demo|vapor-ui', 'tokens-color.md', 'project', 'Los colores salen de tokens, nunca sueltos.', ['sin-tailwind.md']],
  ['demo|vapor-ui', 'sin-tailwind.md', 'feedback', 'CSS propio con variables; sin Tailwind.'],
  ['demo|vapor-ui', 'figma.md', 'reference', 'Archivo de Figma con los componentes.'],
  ['demo|vapor-ui', 'usuario-diseña.md', 'user', 'Quien pide los cambios es diseñadora.', ['tokens-color.md']],
  ['demo|cyber-docs', 'tono-docs.md', 'user', 'Tono cercano, segunda persona.'],
  ['demo|cyber-docs', 'notas-sueltas.md', 'unknown', ''],
];

const demoPath = (group: string, file: string): string => {
  const g = DEMO_GROUPS.find((x) => x.id === group)!;
  return file === 'CLAUDE.md' && g.id === 'demo|~' ? 'C:\\demo\\.claude\\CLAUDE.md' : `${g.cwd ?? 'C:\\demo'}\\.memoria\\${file}`;
};

/** Memoria inventada para `npm run demo`: los cuatro proyectos de la demo y un problema de cada clase para el médico. */
export function demoBrain(): BrainMemory {
  const id = (group: string, file: string) => `${group}|${file}`;
  const notes: BrainNote[] = DEMO_NOTES.map(([group, file, type, description, links = [], indexed = true]) => ({
    id: id(group, file),
    name: file.replace(/\.md$/, ''),
    description,
    type,
    group,
    path: demoPath(group, file),
    links: links.map((l) => id(group, l)).filter((l) => DEMO_NOTES.some(([g, f]) => id(g, f) === l)),
    indexed,
    lines: 12,
    updatedAt: Date.UTC(2026, 11, 1),
  }));
  const n = (file: string) => notes.find((x) => x.id.endsWith(`|${file}`))!;
  const p = (kind: ProblemKind, note: BrainNote, text: string, textZh: string): BrainProblem => ({ kind, group: note.group, noteId: note.id, text, textZh });
  const problems: BrainProblem[] = [
    p('broken-link', n('pruebas-reales.md'), '[[semillas]] no existe', '[[semillas]] 不存在'),
    p('not-indexed', n('deploy-viernes.md'), 'deploy-viernes no está en MEMORY.md', 'deploy-viernes 不在 MEMORY.md 中'),
    p('index-missing-file', notes.find((x) => x.id === 'demo|vapor-ui|MEMORY.md')!, 'MEMORY.md enlaza a paleta-vieja.md, que no existe', 'MEMORY.md 链接到不存在的 paleta-vieja.md'),
    p('index-too-long', notes.find((x) => x.id === 'demo|neon-api|MEMORY.md')!, 'MEMORY.md tiene 214 líneas (Claude solo lee 200)', 'MEMORY.md 有 214 行（Claude 只读取 200 行）'),
    p('no-description', n('commits-en-espanol.md'), 'commits-en-espanol sin description', 'commits-en-espanol 缺少 description'),
    p('no-type', n('notas-sueltas.md'), 'notas-sueltas sin tipo', 'notas-sueltas 缺少类型'),
  ];
  return { groups: DEMO_GROUPS, notes, problems };
}

const DEMO_TOUCH_FILES: Array<[TouchAction, string]> = [
  ['read', demoPath('demo|neon-api', 'sin-orm.md')],
  ['read', 'C:\\demo\\neon-api\\src\\db.ts'],
  ['edit', 'C:\\demo\\neon-api\\src\\auth.ts'],
  ['read', demoPath('demo|neon-api', 'auth-jwt.md')],
  ['edit', demoPath('demo|vapor-ui', 'tokens-color.md')],
  ['write', 'C:\\demo\\vapor-ui\\src\\Boton.tsx'],
  ['read', demoPath('demo|~', 'CLAUDE.md')],
];

/** Toques inventados de los agentes de la demo, repartidos en los últimos minutos; cambian con el reloj. */
export function demoTouches(agentIds: string[], now: number): Touch[] {
  if (!agentIds.length) return [];
  const step = Math.floor(now / 4000);
  return Array.from({ length: 5 }, (_, i) => {
    const k = step - i;
    const [action, path] = DEMO_TOUCH_FILES[((k % DEMO_TOUCH_FILES.length) + DEMO_TOUCH_FILES.length) % DEMO_TOUCH_FILES.length];
    return { agentId: agentIds[((k % agentIds.length) + agentIds.length) % agentIds.length], action, path, at: now - i * 50_000 };
  }).reverse();
}
