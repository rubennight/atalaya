import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { KillError, killSession, processName } from '../server/kill.ts';
import { pidAlive } from '../server/claude/registry.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('killSession cierra un proceso node (como lo haría con claude) y espera a que muera', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    await sleep(400);
    assert.ok(child.pid && pidAlive(child.pid));
    assert.match(await processName(child.pid!), /node/i);
    await killSession(child.pid!);
    assert.equal(pidAlive(child.pid!), false);
  } finally {
    child.kill();
  }
});

test('killSession se niega con procesos que no parecen Claude Code', async () => {
  const [cmd, args] = process.platform === 'win32' ? ['ping', ['-n', '30', '127.0.0.1']] : ['sleep', ['30']];
  const child = spawn(cmd, args, { stdio: 'ignore' });
  try {
    await sleep(400);
    await assert.rejects(killSession(child.pid!), (e: unknown) => e instanceof KillError && e.status === 409);
    assert.ok(pidAlive(child.pid!));
  } finally {
    child.kill();
  }
});

test('killSession no toca PID inválidos ni el propio proceso', async () => {
  await assert.rejects(killSession(0), KillError);
  await assert.rejects(killSession(1), KillError);
  await assert.rejects(killSession(process.pid), KillError);
});
