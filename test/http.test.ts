import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CSP, hostAllowed, inTrustedNets, isLoopbackAddress, resolveStatic, safeJoin } from '../server/http.ts';
import { launchPlan } from '../server/claude/bin.ts';
import { looksLikeClaude } from '../server/kill.ts';

test('hostAllowed: locales sí, nombres ajenos no', () => {
  assert.ok(hostAllowed('localhost:4798'));
  assert.ok(hostAllowed('127.0.0.1:4798'));
  assert.ok(hostAllowed('[::1]:4798'));
  assert.ok(hostAllowed('deck.localhost'));
  assert.ok(!hostAllowed('evil.com'));
  assert.ok(!hostAllowed(undefined));
  assert.ok(hostAllowed('mi-pc.lan:4798', ['mi-pc.lan']));
});

test('isLoopbackAddress', () => {
  assert.ok(isLoopbackAddress('127.0.0.1'));
  assert.ok(isLoopbackAddress('::1'));
  assert.ok(isLoopbackAddress('::ffff:127.0.0.1'));
  assert.ok(!isLoopbackAddress('192.168.1.5'));
});

test('inTrustedNets: solo las redes declaradas, y nada si están mal escritas', () => {
  assert.ok(!inTrustedNets('172.31.47.1'), 'sin redes declaradas no se confía en nadie');
  assert.ok(inTrustedNets('172.31.47.1', ['172.31.47.1']));
  assert.ok(inTrustedNets('::ffff:172.31.47.1', ['172.31.47.0/24']));
  assert.ok(inTrustedNets('192.168.65.1', ['172.31.47.0/24', '192.168.65.0/24']));
  assert.ok(!inTrustedNets('172.31.48.1', ['172.31.47.0/24']));
  assert.ok(!inTrustedNets('10.0.0.1', ['172.31.47.0/24']));
  assert.ok(!inTrustedNets('fe80::1', ['172.31.47.0/24']), 'IPv6 no se admite');
  // máscaras demasiado amplias o basura: no conceden nada
  assert.ok(!inTrustedNets('8.8.8.8', ['0.0.0.0/0']));
  assert.ok(!inTrustedNets('172.31.47.1', ['172.31.47.0/abc']));
  assert.ok(!inTrustedNets('172.31.47.1', ['no-es-ip']));
  assert.ok(!inTrustedNets(undefined, ['172.31.47.0/24']));
});

test('safeJoin y resolveStatic no dejan salir de las carpetas permitidas', () => {
  const base = join(process.cwd(), 'shared');
  assert.equal(safeJoin(base, '../package.json'), undefined);
  assert.ok(safeJoin(base, 'names.ts'));
  assert.equal(resolveStatic(process.cwd(), '/shared/../package.json'), undefined);
  assert.equal(resolveStatic(process.cwd(), '/nada'), undefined);
  assert.equal(resolveStatic(process.cwd(), '/vendor/fonts/otra-fuente/x.css'), undefined);
  assert.ok(resolveStatic(process.cwd(), '/vendor/fonts/archivo/700.css'));
  // las tipografías retiradas con el rediseño ya no se sirven
  assert.equal(resolveStatic(process.cwd(), '/vendor/fonts/dotgothic16/400.css'), undefined);
  assert.ok(resolveStatic(process.cwd(), '/src/main.ts'));
});

test('las tipografías de la interfaz existen y los hanzi salen en cortes con unicode-range', () => {
  const hit = resolveStatic(process.cwd(), '/vendor/fonts/noto-serif-sc/900.css');
  assert.ok(hit && existsSync(hit.file), 'falta @fontsource/noto-serif-sc: ejecuta npm install');
  assert.equal(resolveStatic(process.cwd(), '/vendor/fonts/archivo/../../../package.json'), undefined);
  assert.equal(resolveStatic(process.cwd(), '/assets/../style.css'), undefined);
});

test('launchPlan pasa por cmd.exe para los shims .cmd de Windows', () => {
  assert.deepEqual(launchPlan('/usr/bin/claude', ['--resume', 'x'], 'linux'), { file: '/usr/bin/claude', args: ['--resume', 'x'] });
  const p = launchPlan('C:\\npm\\claude.cmd', ['--resume', 'x'], 'win32');
  assert.ok(/cmd(\.exe)?$/i.test(p.file));
  assert.deepEqual(p.args.slice(-3), ['C:\\npm\\claude.cmd', '--resume', 'x']);
  assert.deepEqual(launchPlan('C:\\bin\\claude.exe', [], 'win32'), { file: 'C:\\bin\\claude.exe', args: [] });
});

test('looksLikeClaude acepta claude/node y rechaza el resto', () => {
  for (const ok of ['claude', 'claude.exe', 'node.exe', 'node', '/usr/bin/node']) assert.ok(looksLikeClaude(ok), ok);
  for (const no of ['', 'chrome.exe', 'explorer.exe', 'nodemon']) assert.ok(!looksLikeClaude(no), no);
});

test('CSP: solo un webview de VS Code puede incrustar ATALAYA', () => {
  assert.match(CSP, /frame-ancestors vscode-webview:(;|$)/);
  assert.doesNotMatch(CSP, /frame-ancestors[^;]*(\*|https?:)/);
});
