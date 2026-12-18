// Arranque: detecta cuentas de Claude Code, prepara terminales (node-pty) y sirve la interfaz.
import { createServer } from 'node:http';
import { findClaude } from './claude/bin.ts';
import { loadConfig } from './config.ts';
import { Demo } from './demo.ts';
import { createApp } from './http.ts';
import { log } from './log.ts';
import { loadNodePty, PtyManager } from './pty.ts';
import { VERSION, World } from './world.ts';
import { TouchFeed } from './claude/touches.ts';

const config = loadConfig();
const claudeBin = findClaude(config.claudeBin);
const { spawn, reason } = loadNodePty();
const demo = config.demo ? new Demo() : undefined;

const ptys = new PtyManager({
  spawn,
  disabledReason: reason,
  claudeBin,
  accounts: () => config.accounts,
  onChange: () => world.poll(),
});
const world = new World({ config, ptys, demo });
const touches = new TouchFeed({ world, accounts: config.accounts });
const server = createServer(createApp({ config, world, ptys, demo, touches }));

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') log.error(`el puerto ${config.port} ya está en uso. Cierra la otra instancia o usa ATALAYA_PORT=<otro>.`);
  else log.error(err.message);
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  world.start();
  touches.start();
  demo?.start();
  const url = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  console.log('');
  console.log('  ╔═══════════════════════════════════════╗');
  console.log(`  ║  A T A L A Y A   v${VERSION.padEnd(18)}║`);
  console.log('  ╚═══════════════════════════════════════╝');
  console.log(`  ▶ ${url}`);
  console.log(`  cuentas de Claude Code: ${config.accounts.length ? config.accounts.map((a) => `${a.id} (${a.dir})`).join(', ') : 'ninguna encontrada'}`);
  console.log(`  ejecutable claude:      ${claudeBin ?? 'no encontrado'}`);
  console.log(`  terminales (node-pty):  ${spawn && claudeBin ? 'listos' : `apagados — ${reason ?? 'falta el ejecutable claude'}`}`);
  if (demo) console.log('  modo DEMO: agentes ficticios activos');
  console.log('');
});

let stopping = false;
const shutdown = () => {
  // Puede llegar varias veces (señal + fin de stdin): solo se apaga una.
  if (stopping) return;
  stopping = true;
  world.stop();
  touches.stop();
  demo?.stop();
  ptys.dispose();
  server.close();
  setTimeout(() => process.exit(0), 300).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// La extensión de VS Code lanza el servidor con stdin en una tubería. Si VS Code se cierra (incluso de golpe, sin
// `deactivate`), la tubería se cierra y el servidor se apaga con sus terminales: así no quedan agentes huérfanos.
if (process.env.ATALAYA_EXIT_ON_STDIN_CLOSE === '1') {
  process.stdin.on('end', shutdown);
  process.stdin.on('close', shutdown);
  process.stdin.resume();
}
