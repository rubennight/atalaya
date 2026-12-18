import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const PORT = 47981;

async function health(): Promise<Record<string, unknown> | undefined> {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/health`);
    return r.ok ? ((await r.json()) as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

test('con ATALAYA_EXIT_ON_STDIN_CLOSE el servidor sale al cerrarse stdin', { timeout: 20_000 }, async () => {
  const child = spawn(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'server/index.ts', '--demo'],
    { cwd: ROOT, env: { ...process.env, ATALAYA_PORT: String(PORT), ATALAYA_DEMO: '1', ATALAYA_EXIT_ON_STDIN_CLOSE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  try {
    let body: Record<string, unknown> | undefined;
    for (let i = 0; i < 100 && !body; i++) {
      body = await health();
      if (!body) await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(body?.app, 'atalaya');
    child.stdin.end();
    const code = await Promise.race([exited, new Promise<'tarde'>((r) => setTimeout(() => r('tarde'), 5000))]);
    assert.equal(code, 0);
  } finally {
    if (child.exitCode === null) child.kill();
  }
});
