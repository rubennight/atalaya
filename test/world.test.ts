import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Config } from '../server/config.ts';
import type { RegistryEntry } from '../server/claude/registry.ts';
import { PtyManager, type PtyProcess, type SpawnPty } from '../server/pty.ts';
import { World, locationKey } from '../server/world.ts';
import { CALLSIGNS, baseName, pickCallsign } from '../shared/names.ts';

const config: Config = { host: '127.0.0.1', port: 0, demo: false, allowedHosts: [], trustedNets: [], accounts: [{ id: 'default', dir: '/c', isDefault: true }], root: '.' };

function fakePty() {
  const spawned: Array<{ file: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }> = [];
  const procs: Array<PtyProcess & { emit: (s: string) => void; exit: (c: number) => void; written: string[]; killed: boolean }> = [];
  const spawn: SpawnPty = (file, args, o) => {
    spawned.push({ file, args, cwd: o.cwd, env: o.env });
    let data: (s: string) => void = () => {};
    let exit: (e: { exitCode: number }) => void = () => {};
    const p = {
      pid: 5000 + procs.length,
      written: [] as string[],
      killed: false,
      onData: (cb: (s: string) => void) => void (data = cb),
      onExit: (cb: (e: { exitCode: number }) => void) => void (exit = cb),
      write(s: string) {
        this.written.push(s);
      },
      resize() {},
      kill() {
        this.killed = true;
      },
      emit: (s: string) => data(s),
      exit: (c: number) => exit({ exitCode: c }),
    };
    procs.push(p);
    return p;
  };
  return { spawn, spawned, procs };
}

test('agrupa sesiones por carpeta y asigna alias únicos y estables', () => {
  const entries: RegistryEntry[] = [
    { pid: 1, sessionId: 'aaaa-1', cwd: 'C:\\p\\api', status: 'busy', startedAt: 1 },
    { pid: 2, sessionId: 'bbbb-2', cwd: 'c:\\p\\api\\', status: 'waiting', waitingFor: 'aprobar', startedAt: 2 },
    { pid: 3, sessionId: 'cccc-3', cwd: 'C:\\p\\web', startedAt: 3 },
  ];
  const ptys = new PtyManager({ spawn: null, accounts: () => config.accounts, onChange: () => {} });
  const world = new World({ config, ptys, readRegistry: () => ({ ok: true, entries }) });
  const s = world.snapshot();
  assert.equal(s.locations.length, 2);
  assert.equal(s.locations.find((l) => l.name === 'api')?.agents.length, 2);
  assert.equal(new Set(s.agents.map((a) => a.name)).size, 3);
  const w = s.agents.find((a) => a.sessionId === 'bbbb-2')!;
  assert.deepEqual([w.status, w.waitingFor], ['waiting', 'aprobar']);
  const before = s.agents.map((a) => a.name);
  world.poll();
  assert.deepEqual(world.snapshot().agents.map((a) => a.name), before);
});

test('poll emite change solo cuando algo cambió', () => {
  let entries: RegistryEntry[] = [{ pid: 1, sessionId: 'aaaa-1', cwd: '/p', status: 'busy' }];
  const ptys = new PtyManager({ spawn: null, accounts: () => config.accounts, onChange: () => {} });
  const world = new World({ config, ptys, readRegistry: () => ({ ok: true, entries }) });
  let n = 0;
  world.on('change', () => n++);
  world.poll();
  assert.equal(n, 1);
  world.poll();
  assert.equal(n, 1);
  entries = [{ ...entries[0], status: 'idle' }];
  world.poll();
  assert.equal(n, 2);
});

test('un terminal propio se vincula a su sesión (por PID y, si no, por carpeta)', () => {
  const f = fakePty();
  let t = 1_000_000;
  const ptys = new PtyManager({ spawn: f.spawn, claudeBin: '/usr/bin/claude', accounts: () => config.accounts, onChange: () => {}, now: () => t, platform: 'linux' });
  const a = ptys.create({ cwd: process.cwd() });
  const b = ptys.create({ cwd: process.cwd() });
  const entries = [
    { account: 'default', entry: { pid: a.pid, sessionId: 'sess-a', cwd: '/x', startedAt: t } as RegistryEntry },
    { account: 'default', entry: { pid: 777, sessionId: 'sess-b', cwd: process.cwd(), startedAt: t + 1000 } as RegistryEntry },
  ];
  ptys.reconcile(entries);
  const st = ptys.status().terminals;
  assert.equal(st.find((x) => x.id === a.id)?.agentId, 'default:sess-a');
  assert.equal(st.find((x) => x.id === b.id)?.agentId, 'default:sess-b');
  assert.equal(ptys.ptyIdFor('default:sess-a'), a.id);
  ptys.reconcile([]);
  assert.equal(ptys.ptyIdFor('default:sess-a'), undefined);
});

test('PtyManager: reanudar, cuenta, buffer acotado y validaciones', () => {
  const f = fakePty();
  const accounts = [
    { id: 'default', dir: '/d', isDefault: true },
    { id: 'trabajo', dir: '/w', isDefault: false },
  ];
  const ptys = new PtyManager({ spawn: f.spawn, claudeBin: '/usr/bin/claude', accounts: () => accounts, onChange: () => {}, platform: 'linux', env: { CLAUDE_CONFIG_DIR: '/otro' } });
  ptys.create({ cwd: process.cwd(), account: 'trabajo', resume: 'abc-123456' });
  assert.deepEqual(f.spawned[0].args, ['--resume', 'abc-123456']);
  assert.equal(f.spawned[0].env.CLAUDE_CONFIG_DIR, '/w');
  ptys.create({ cwd: process.cwd() });
  assert.equal(f.spawned[1].env.CLAUDE_CONFIG_DIR, undefined);
  assert.throws(() => ptys.create({ cwd: '/no/existe/jamas' }), /no existe/);
  assert.throws(() => ptys.create({ cwd: process.cwd(), resume: 'x; rm -rf' }), /inválido/);
  const info = ptys.status().terminals[0];
  f.procs[0].emit('x'.repeat(250_000));
  ptys.input(info.id, 'hola\r');
  assert.deepEqual(f.procs[0].written, ['hola\r']);
  f.procs[0].exit(0);
  assert.throws(() => ptys.input(info.id, 'más'), /terminó/);
  ptys.close(info.id);
  assert.equal(ptys.status().terminals.length, 1);
});

test('PtyManager apagado explica por qué', () => {
  const ptys = new PtyManager({ spawn: null, disabledReason: 'sin node-pty', accounts: () => [], onChange: () => {} });
  assert.equal(ptys.status().enabled, false);
  assert.throws(() => ptys.create({ cwd: '.' }), /sin node-pty/);
});

test('utilidades: locationKey, baseName y alias', () => {
  assert.equal(locationKey('C:\\A\\b\\'), locationKey('c:/a/B'));
  assert.equal(locationKey('/home/x/'), '/home/x');
  assert.equal(baseName('C:\\Users\\ru\\proyecto\\'), 'proyecto');
  assert.equal(baseName('/a/b'), 'b');
  const taken = new Set(CALLSIGNS);
  assert.match(pickCallsign(3, taken), /-2$/);
  assert.notEqual(pickCallsign(3, new Set([CALLSIGNS[3]])), CALLSIGNS[3]);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function readyPty() {
  const f = fakePty();
  const ptys = new PtyManager({ spawn: f.spawn, claudeBin: '/usr/bin/claude', accounts: () => [{ id: 'default', dir: '/d', isDefault: true }], onChange: () => {}, platform: 'linux' });
  const info = ptys.create({ cwd: process.cwd() });
  return { ptys, id: info.id, proc: f.procs[0] };
}

test('deliver espera a que Claude Code esté en su prompt y luego escribe el texto y el Enter por separado', async () => {
  const { ptys, id, proc } = readyPty();
  const sent = ptys.deliver(id, 'hola', { quietMs: 40, pollMs: 5 });
  await sleep(80);
  // Aún no activó el modo de pegado: es el arranque, no se escribe nada.
  assert.deepEqual(proc.written, []);
  proc.emit('\x1b[?2004h');
  await sleep(15);
  assert.deepEqual(proc.written, [], 'debe esperar a que la salida se quede quieta');
  await sent;
  assert.deepEqual(proc.written, ['hola', '\r']);
});

test('deliver: varias líneas van como pegado entre corchetes y se limpian los caracteres de control', async () => {
  const { ptys, id, proc } = readyPty();
  proc.emit('\x1b[?2004h');
  await ptys.deliver(id, 'uno\r\ndos\x1b[201~\x1b[31m', { quietMs: 5, pollMs: 5 });
  assert.deepEqual(proc.written, ['\x1b[200~uno\ndos[201~[31m\x1b[201~', '\r']);
});

test('deliver: un texto largo de una sola línea también va de un golpe, como un único pegado', async () => {
  const { ptys, id, proc } = readyPty();
  proc.emit('\x1b[?2004h');
  const long = 'palabra '.repeat(40).trim();
  await ptys.deliver(id, long, { immediate: true, pollMs: 5 });
  // Exactamente dos escrituras: el mensaje entero entre marcadores de pegado y, aparte, el Enter.
  assert.deepEqual(proc.written, [`\x1b[200~${long}\x1b[201~`, '\r']);
});

test('deliver: un comando corto sigue escribiéndose tal cual (para que `/clear` siga siendo un comando)', async () => {
  const { ptys, id, proc } = readyPty();
  await ptys.deliver(id, '/clear', { immediate: true, pollMs: 5 });
  assert.deepEqual(proc.written, ['/clear', '\r']);
});

test('deliver: un mensaje vacío no escribe nada, y el tiempo agotado o un terminal muerto fallan con claridad', async () => {
  const a = readyPty();
  a.proc.emit('\x1b[?2004h');
  await a.ptys.deliver(a.id, ' \x1b ', { quietMs: 5, pollMs: 5 });
  assert.deepEqual(a.proc.written, []);
  const b = readyPty();
  await assert.rejects(b.ptys.deliver(b.id, 'x', { quietMs: 5, pollMs: 5, timeoutMs: 40 }), /a tiempo/);
  assert.deepEqual(b.proc.written, []);
  const c = readyPty();
  const p = c.ptys.deliver(c.id, 'x', { quietMs: 5, pollMs: 5 });
  c.proc.exit(0);
  await assert.rejects(p, /terminó/);
});

test('deliver con immediate escribe sin esperar a que la salida se quede quieta', async () => {
  const { ptys, id, proc } = readyPty();
  await ptys.deliver(id, 'ya', { immediate: true, pollMs: 5 });
  assert.deepEqual(proc.written, ['ya', '\r']);
});
