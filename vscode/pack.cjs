// @ts-check
// Empaqueta la extensión (.vsix) desde una copia limpia fuera del proyecto. Así no dependemos del node_modules local,
// que puede tener dependencias de desarrollo o, en carpetas sincronizadas (OneDrive), archivos que solo están en la
// nube y no se pueden leer. Copia los archivos que git conoce, instala solo producción y llama a vsce.
'use strict';
const { execFileSync } = require('node:child_process');
const { cpSync, mkdtempSync, mkdirSync, rmSync, readdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, dirname } = require('node:path');

const root = join(__dirname, '..');
const win = process.platform === 'win32';
/** @param {string} cmd @param {string[]} args @param {string} cwd */
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: win });

const dir = mkdtempSync(join(tmpdir(), 'atalaya-vsix-'));
try {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const f of files) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    try {
      cpSync(join(root, f), join(dir, f));
    } catch {
      // Un archivo borrado pero aún listado por git: se omite.
    }
  }
  run('npm', ['ci', '--omit=dev', '--ignore-scripts=false', '--no-audit', '--no-fund'], dir);
  run('npx', ['--yes', '@vscode/vsce', 'package', '--allow-missing-repository'], dir);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.vsix'))) {
    cpSync(join(dir, f), join(root, f));
    console.log(`\nListo: ${join(root, f)}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
