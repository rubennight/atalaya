# ATALAYA como extensión de VS Code — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Empaquetar ATALAYA como extensión de VS Code que muestra la consola en un webview (iframe a `127.0.0.1`) y abre en el editor los archivos que tocan los agentes.

**Architecture:** La extensión (JS CommonJS con `// @ts-check`, en `vscode/`) lanza o reutiliza el servidor de siempre con el `node` del sistema y lo muestra en un iframe dentro de un webview. El cliente, solo cuando está incrustado (`?embed=vscode`), pinta enlaces en las líneas de herramientas de archivo y manda `postMessage`; el webview filtra por origen y reenvía a la extensión, que valida la ruta y abre el archivo o el diff de git.

**Tech Stack:** Node ≥ 22.13 con `--experimental-strip-types`, `node:test`, API de VS Code (`@types/vscode`, solo desarrollo), `@vscode/vsce` vía `npx`.

**Spec:** `docs/superpowers/specs/2026-12-17-vscode-extension-design.md`

## Global Constraints

- Sin compilación ni bundler; solo sintaxis TS borrable en `.ts`. La extensión en `.cjs` con `// @ts-check`.
- Texto visible en español; comentarios y errores en español explicando el porqué.
- Sin dependencias nuevas de runtime. `@types/vscode` solo en `devDependencies`; `vsce` vía `npx @vscode/vsce`.
- No relajar `hostAllowed`, `sameOrigin`, `isLoopbackAddress`; nada de CORS. El único cambio de CSP: `frame-ancestors 'none'` → `frame-ancestors vscode-webview:`.
- Nunca `innerHTML` con texto de transcript; colores solo con variables de `client/style.css`.
- Ajustes: `atalaya.port` (4798), `atalaya.nodePath` (`node`), `atalaya.demo` (false), `atalaya.serverPath` (vacío = la extensión).
- Node mínimo para lanzar el servidor: 22.13.
- Comandos: `atalaya.open` «ATALAYA: Abrir en pestaña», `atalaya.restartServer` «ATALAYA: Reiniciar servidor», `atalaya.openInBrowser` «ATALAYA: Abrir en el navegador».
- La extensión cierra solo el servidor que lanzó (y con él las sesiones `[CTRL]`); nunca uno reutilizado.
- `npm test` y `npm run typecheck` pasan al final de cada tarea.
- Pruebas manuales con sesiones abiertas para la prueba, nunca con las del usuario.

## Review Focus

1. **ATALAYA anterior ya corriendo** (sin `app` en `/api/health`): debe reconocerse como ATALAYA y reutilizarse, no tratarse como «otro programa». → prueba en Task 4 (`isAtalayaHealth`).
2. **Rutas Windows con distinta forma** (`c:/x` frente a `C:\x`, mayúsculas en la letra de unidad): un archivo del espacio de trabajo debe contar como «dentro». → prueba en Task 4 (`classifyPath`).
3. **Rutas trampa**: `/ws/../etc/passwd` y `/ws-otro/a` no están dentro de `/ws`. → prueba en Task 4.
4. **Rutas relativas o vacías** (p. ej. las de la demo o un `file_path` raro): se rechazan con aviso, sin romper. → prueba en Task 4.
5. **VS Code se cierra de golpe** (sin `deactivate`): el servidor lanzado no debe quedar huérfano con agentes vivos. → `ATALAYA_EXIT_ON_STDIN_CLOSE` y su prueba en Task 1.

---

### Task 1: Servidor — se deja incrustar, se identifica y se apaga con su padre

**Files:**
- Modify: `server/http.ts:173` (CSP; exportarla), `server/http.ts:310-312` (`/api/health`)
- Modify: `server/index.ts` (apagado al cerrarse stdin)
- Test: `test/http.test.ts`, Create: `test/lifecycle.test.ts`

**Interfaces:**
- Produces: `export const CSP: string` en `server/http.ts`; `/api/health` devuelve además `app: 'atalaya'`; variable `ATALAYA_EXIT_ON_STDIN_CLOSE=1` hace que el servidor ejecute `shutdown()` cuando su stdin llega a fin.

- [ ] **Step 1: Pruebas que fallan**

```ts
test('CSP: solo un webview de VS Code puede incrustar ATALAYA', () => {
  assert.match(CSP, /frame-ancestors vscode-webview:(;|$)/);
  assert.doesNotMatch(CSP, /frame-ancestors[^;]*(\*|https?:)/);
});
```
En `test/lifecycle.test.ts`: `test('con ATALAYA_EXIT_ON_STDIN_CLOSE el servidor sale al cerrarse stdin')` lanza `process.execPath` con las mismas banderas que `npm run demo`, entorno `ATALAYA_PORT=<puerto libre, p. ej. 47981>`, `ATALAYA_DEMO=1`, `ATALAYA_EXIT_ON_STDIN_CLOSE=1`, `stdio: ['pipe','pipe','pipe']`; espera a que `GET /api/health` responda y que `body.app === 'atalaya'`; hace `child.stdin.end()`; aserta que el proceso sale con código 0 en menos de 5 s.

- [ ] **Step 2:** `npm test` → FALLAN las dos (CSP no exportada / `app` ausente).
- [ ] **Step 3:** Exportar `CSP` con `frame-ancestors vscode-webview:`; añadir `app: 'atalaya'` a la respuesta de health; en `index.ts`, si `process.env.ATALAYA_EXIT_ON_STDIN_CLOSE === '1'`, `process.stdin.on('end', shutdown)` y `process.stdin.resume()`.
- [ ] **Step 4:** `npm test` y `npm run typecheck` → PASAN.
- [ ] **Step 5:** Commit `Permite incrustar ATALAYA en VS Code y apagarlo con su padre`.

### Task 2: Servidor — la ruta del archivo viaja en el historial

**Files:**
- Modify: `shared/types.ts:86-93` (`DialogueEntry`)
- Modify: `server/claude/transcript.ts:217-219`
- Test: `test/transcript.test.ts`

**Interfaces:**
- Produces: `DialogueEntry.file?: string` — ruta tal como la da la herramienta (`file_path` o `notebook_path`), pasada por `clean`, solo en `tool_use` de `Read`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit`. `DialogueEntry.line?: number` — solo en `Read` con `offset` numérico entero > 0.

- [ ] **Step 1: Prueba que falla** — `test('las herramientas de archivo llevan su ruta')`: una línea `assistant` con `tool_use` `Edit` `{file_path:'C:\\p\\a.ts'}` produce una entrada con `file === 'C:\\p\\a.ts'` y sin `line`; `Read` `{file_path:'/p/b.ts', offset: 40}` da `file '/p/b.ts'` y `line 40`; `Bash` `{command:'ls'}` no tiene `file`.
- [ ] **Step 2:** `npm test` → FALLA.
- [ ] **Step 3:** Rellenar `file`/`line` en la rama `tool_use`. La demo no se toca (sus rutas son relativas y la extensión las rechazaría).
- [ ] **Step 4:** `npm test`, `npm run typecheck` → PASAN.
- [ ] **Step 5:** Commit `Lleva la ruta del archivo en las líneas de herramientas`.

### Task 3: Cliente — enlaces al editor solo cuando está incrustado

**Files:**
- Create: `client/src/ui/vscode.ts`
- Modify: `client/src/ui/dialogue.ts` (`Line` y las dos zonas que pintan filas, ~290 y ~410), `client/src/game.ts:156-170` (`toLine` pasa `file`/`line`), `client/style.css` (estilo del enlace)
- Test: Create `test/vscode-client.test.ts`

**Interfaces:**
- Consumes: `DialogueEntry.file`, `DialogueEntry.line` (Task 2).
- Produces (en `client/src/ui/vscode.ts`):
  - `isEmbedded(search: string, framed: boolean): boolean` — true solo si `framed` y `new URLSearchParams(search).get('embed') === 'vscode'`.
  - `type BridgeMessage = { type: 'atalaya.open' | 'atalaya.diff'; path: string; line?: number }`
  - `bridgeMessage(type: BridgeMessage['type'], path: string, line?: number): BridgeMessage`
  - `fileActions(file: string, line?: number): HTMLElement | null` — `null` si no está incrustado; si lo está, un `<span>` con un botón-enlace con la ruta (`textContent`) que envía `atalaya.open` y un botón «VER CAMBIOS» con `T('差异')` según la convención de `ui/zh.ts`, que envía `atalaya.diff`. Envío: `window.parent.postMessage(msg, '*')`.
  - `Line.file?: string`, `Line.line?: number`.

- [ ] **Step 1: Prueba que falla** — `isEmbedded('?embed=vscode', true) === true`; `isEmbedded('?embed=vscode', false) === false`; `isEmbedded('', true) === false`; `isEmbedded('?embed=otro', true) === false`; `bridgeMessage('atalaya.open','/a',3)` deep-equal `{type:'atalaya.open',path:'/a',line:3}` y sin `line` cuando no se pasa.
- [ ] **Step 2:** `npm test` → FALLA.
- [ ] **Step 3:** Implementar; en `dialogue.ts`, tras el texto de una fila `tool` con `file`, añadir `fileActions(...)` si no es `null`. Estilo con variables existentes (azul al pasar el ratón, `--r-sm`).
- [ ] **Step 4:** `npm test`, `npm run typecheck` → PASAN. `npm start` y abrir `http://localhost:4798` en el navegador: no aparecen enlaces.
- [ ] **Step 5:** Commit `Enlaces al editor en el historial cuando ATALAYA está en VS Code`.

### Task 4: Extensión — lógica pura y su comprobación de tipos

**Files:**
- Create: `vscode/logic.cjs`
- Modify: `tsconfig.json` (`allowJs: true`, `checkJs: true`, incluir `vscode`), `package.json` (`devDependencies`: `@types/vscode` `^1.95.0`)
- Test: Create `test/vscode-logic.test.ts` (carga con `createRequire(import.meta.url)('../vscode/logic.cjs')`)

**Interfaces:**
- Produces (`module.exports = { ... }` en `vscode/logic.cjs`):
  - `isAtalayaHealth(body: unknown): boolean` — true si `body.app === 'atalaya'`, o (versiones previas) si `body.ok === true` y `typeof body.version === 'string'` y `'pty' in body`.
  - `nodeVersionOk(v: string): boolean` — `'v22.13.0'`→true, `'v22.12.9'`→false, `'v24.1.0'`→true, basura→false.
  - `acceptMessage(data: unknown, origin: string, expected: string): { type: 'atalaya.open'|'atalaya.diff'; path: string; line?: number } | null` — exige `origin === expected`, `type` en la lista, `path` cadena no vacía sin `\0`, `line` entero > 0 o ausente (si no, se descarta solo `line`).
  - `classifyPath(p: string, folders: string[], win: boolean): 'inside' | 'outside' | 'invalid'` — `invalid` si no es absoluta; normaliza con `path.win32`/`path.posix` según `win`, compara sin distinguir mayúsculas en Windows, y exige que tras la carpeta venga separador o fin.

- [ ] **Step 1: Pruebas que fallan** — los casos de arriba más los de Review Focus 1–4: `isAtalayaHealth({ok:true,version:'0.1.0',pty:{}})===true`, `isAtalayaHealth({ok:true})===false`; `classifyPath('c:/ws/a.ts',['C:\\ws'],true)==='inside'`; `classifyPath('/ws/../etc/passwd',['/ws'],false)==='outside'`; `classifyPath('/ws-otro/a',['/ws'],false)==='outside'`; `classifyPath('src/a.ts',['/ws'],false)==='invalid'`; `classifyPath('',['/ws'],false)==='invalid'`; `acceptMessage({type:'atalaya.open',path:'/a'},'http://evil','http://127.0.0.1:4798')===null`; tipo desconocido → `null`; `path: 3` → `null`.
- [ ] **Step 2:** `npm test` → FALLA.
- [ ] **Step 3:** Implementar `logic.cjs` (sin `require('vscode')`), ajustar `tsconfig.json`, `npm install --include=dev`.
- [ ] **Step 4:** `npm test`, `npm run typecheck` → PASAN.
- [ ] **Step 5:** Commit `Lógica pura de la extensión de VS Code`.

### Task 5: Extensión — servidor, vistas, puente y paquete

**Files:**
- Create: `vscode/extension.cjs` (`activate`/`deactivate`), `vscode/server.cjs`, `vscode/panel.cjs`, `vscode/icon.svg`, `.vscodeignore`
- Modify: `package.json` (manifiesto: `publisher`, `displayName` «ATALAYA», `engines.vscode` `^1.95.0`, `main: "./vscode/extension.cjs"`, `contributes.viewsContainers.activitybar` + `views` (tipo `webview`, id `atalaya.view`), `contributes.commands`, `contributes.configuration`; script `"vsix": "npx @vscode/vsce package --no-dependencies --allow-missing-repository"`)

**Interfaces:**
- Consumes: todo `vscode/logic.cjs` (Task 4); `app` en health y `ATALAYA_EXIT_ON_STDIN_CLOSE` (Task 1); mensajes `BridgeMessage` (Task 3).
- `server.cjs`: `ensureServer(cfg, output): Promise<{ url: string; owned: boolean }>` y `stopServer(): Promise<void>`. Lanza `nodePath` con `--experimental-strip-types --disable-warning=ExperimentalWarning server/index.ts` (más `--demo` si `atalaya.demo`), `cwd` = `serverPath` o la raíz de la extensión, entorno heredado + `ATALAYA_PORT`, `ATALAYA_EXIT_ON_STDIN_CLOSE=1`, `stdio` en `pipe`; salida al canal «ATALAYA». Espera a health hasta 10 s. `stopServer`: `stdin.end()`, espera hasta 3 s, si sigue vivo `kill()`. Comprueba antes la versión (`node --version` + `nodeVersionOk`). Puerto ocupado por algo que no es ATALAYA → error con botón «Abrir ajustes».
- `panel.cjs`: `html(url: string, nonce: string): string` — iframe a `${url}/?embed=vscode` a pantalla completa, CSP `default-src 'none'; frame-src ${url}; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'`, script que escucha `message`, descarta todo lo que no tenga `event.origin === url` y `type` en `['atalaya.open','atalaya.diff']` (filtro mínimo en línea; la validación completa con `acceptMessage` la hace la extensión al recibirlo) y reenvía `event.data` con `acquireVsCodeApi().postMessage`. Registra el `WebviewViewProvider` de `atalaya.view` y crea el `WebviewPanel` de `atalaya.open` (`retainContextWhenHidden: true`, `enableScripts: true`).
- Al recibir un mensaje: `acceptMessage` → `classifyPath(path, folders, process.platform==='win32')`; `invalid` → aviso «La ruta del archivo no es válida»; `outside` → `showWarningMessage` modal «El agente tocó un archivo fuera de este espacio de trabajo: ¿abrirlo?» con «Abrir»; `atalaya.open` → `showTextDocument(uri, { viewColumn: ViewColumn.Beside, preview: true, selection? })`; `atalaya.diff` → `executeCommand('git.openChange', uri)`; si falla, abre el archivo y `setStatusBarMessage('El archivo no está en un repositorio git', 4000)`.

- [ ] **Step 1: Comprobar primero el supuesto de riesgo** — con `ensureServer` + `html` y sin puente: `F5` (Extension Development Host con `--extensionDevelopmentPath` = raíz). La vista ATALAYA carga la consola en el iframe. Si no carga por la CSP o por contenido mixto, parar e informar antes de seguir.
- [ ] **Step 2:** Implementar el puente y los comandos.
- [ ] **Step 3: Verificación manual** (en el Extension Development Host, con sesiones abiertas para la prueba):
  - Servidor parado → la extensión lo lanza (canal ATALAYA muestra el arranque). Servidor ya corriendo con `npm start` → lo reutiliza; al cerrar la ventana sigue vivo.
  - Pulsar la ruta de un `Edit` dentro del espacio de trabajo → se abre al lado; fuera → pide confirmación.
  - «VER CAMBIOS» en un archivo de un repo → diff frente a `HEAD`.
  - Cerrar la ventana con servidor lanzado por la extensión → el proceso del servidor desaparece.
  - `atalaya.openInBrowser` abre `http://127.0.0.1:4798` y ahí no hay enlaces.
- [ ] **Step 4:** `npm test`, `npm run typecheck` → PASAN. `npm run vsix` genera el `.vsix`; listar su contenido (`npx @vscode/vsce ls`) y comprobar que incluye `server/`, `client/`, `shared/`, `vscode/`, `node_modules/@xterm`, `node_modules/@fontsource`, `node_modules/node-pty` y no `test/`, `docs/`, `workspace/`.
- [ ] **Step 5:** Commit `Extensión de VS Code: panel, servidor y apertura de archivos`.

> Nota para quien implemente: `--no-dependencies` hace que `vsce` no recorra `npm list`; entonces `.vscodeignore` decide qué `node_modules` entran. Incluir las dependencias de producción y opcionales, excluir `typescript` y `@types`.

### Task 6: Documentación

**Files:**
- Modify: `README.md` (sección «Extensión de VS Code»: instalar el `.vsix` con «Extensions: Install from VSIX…», ajustes, enlaces y VER CAMBIOS, que al cerrar VS Code se apaga el servidor que lanzó y sus agentes `[CTRL]`, ajustes de ATALAYA separados del navegador, limitaciones: sin remoto/WSL)
- Modify: `CLAUDE.md` (bloque corto: `?embed=vscode`, mensajes `atalaya.open`/`atalaya.diff`, validación en `vscode/logic.cjs`, CSP `frame-ancestors vscode-webview:` como invariante, `ATALAYA_EXIT_ON_STDIN_CLOSE`, `npm run vsix`)

- [ ] **Step 1:** Escribir ambas secciones.
- [ ] **Step 2:** Commit `Documenta la extensión de VS Code`.
