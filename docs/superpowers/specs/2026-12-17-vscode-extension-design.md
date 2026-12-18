# ATALAYA como extensión de VS Code — diseño

Fecha: 2026-12-17 · Estado: borrador para aprobar

## Intención

ATALAYA sigue siendo un servicio web y, además, se puede usar **dentro de VS Code**. La persona quiere:

* **Flexibilidad**: tener la consola al lado del código, sin cambiar a una pestaña del navegador.
* **Ver mejor el código**: cuando un agente lee o edita un archivo, abrirlo en el editor (o ver sus cambios) con un clic
  desde el historial.
* **Manejar sus agentes a su gusto** desde el editor, con todo lo que la consola ya hace (escribir, decidir, terminal,
  ASUMIR, APAGAR, CEREBRO…).

Elegido el «nivel 2» de integración: consola en un panel **más** enlaces al editor. El «nivel 3» (sesiones de la terminal
de VS Code como propias, seguimiento en vivo de archivos) queda fuera, pero esta base no debe impedirlo.

## Objetivos

1. Una extensión que muestra la consola ATALAYA en VS Code: en la **barra de actividad** (vista lateral) y como
   **pestaña del editor** (comando «ATALAYA: Abrir en pestaña»).
2. La extensión **arranca el servidor** si no está corriendo y **reutiliza** uno que ya lo esté.
3. Las líneas del historial de herramientas que tocan un archivo (`Read`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit`)
   llevan un enlace que **abre el archivo** en VS Code, y una acción para **ver los cambios** del archivo.
4. La versión web funciona igual que hoy; en el navegador esos enlaces no aparecen.

## No objetivos (v1)

* Remoto/WSL/Codespaces: solo VS Code de escritorio en la misma máquina que el servidor.
* Árbol nativo de agentes (TreeView) en la barra lateral: la vista lateral es la propia consola.
* Publicar en el Marketplace: se empaqueta un `.vsix` para uso propio.
* Diff exacto de *cada* edición del agente (ver «Ver cambios» abajo).
* Integrar el tema de VS Code con el tema de ATALAYA.

## Anti-objetivos (sería un fracaso aunque funcione)

* Relajar `hostAllowed`, `sameOrigin`, `isLoopbackAddress` o abrir CORS.
* Que una página web cualquiera pueda incrustar ATALAYA o pedirle a VS Code que abra archivos.
* Dos versiones del cliente que divergen (una web y otra «de VS Code»).
* Añadir un paso de compilación o un bundler.

## Restricciones encontradas

* El servidor usa `--experimental-strip-types` y `node-pty` nativo: **no puede correr dentro del host de extensiones**
  (Electron trae otro Node). Se lanza como proceso aparte con el `node` del sistema (≥ 22.13).
* La CSP actual lleva `frame-ancestors 'none'`: hoy no se puede incrustar.
* Las rutas de archivo existen en el servidor (`file_path` en `transcript.ts`/`touches.ts`) pero al cliente solo llega el
  texto resumido (`DialogueEntry.text`).
* Los `GET` estáticos no pasan por `sameOrigin`; las llamadas `/api/*` del iframe son de mismo origen (el documento del
  iframe es `http://127.0.0.1:4798`), así que los invariantes se mantienen sin cambios.

## Enfoques considerados

* **A. Webview con iframe hacia el servidor local (elegido).** La extensión lanza/reutiliza el servidor y muestra
  `http://127.0.0.1:<puerto>` en un iframe dentro de un webview. La consola conserva su origen; el único cambio de
  seguridad es permitir que la incruste un webview de VS Code. Apertura de archivos por `postMessage` iframe → webview →
  extensión. Casi no toca el cliente y la versión web es la misma.
* **B. Cliente cargado directamente en el webview.** Más «nativo», pero el cliente pasa a hablar con el servidor desde
  otro origen: obliga a abrir CORS y a una autenticación por token (rompe el modelo de `sameOrigin`), y la extensión
  tendría que quitar tipos al cliente. Descartado: más riesgo sin ventaja clara.
* **C. Servidor dentro del host de extensiones.** Imposible sin compilar y sin `node-pty` para Electron. Descartado.

## Diseño

### 1. Manifiesto y ubicación

*Decisión del diseñador:* el `package.json` raíz es **también** el manifiesto de la extensión (`engines.vscode`,
`main: "vscode/extension.js"`, `contributes`, `activationEvents`, `publisher`). Así el `.vsix` lleva `server/`,
`client/`, `shared/` y las dependencias de producción sin un paso de copia. Un `.vscodeignore` excluye `test/`,
`docs/`, `workspace/`, Docker y dependencias de desarrollo.

*Decisión del diseñador:* la extensión se escribe en **JavaScript con `// @ts-check` y JSDoc** (`vscode/*.js`), porque el
host de extensiones no garantiza la eliminación de tipos. `tsconfig.json` la incluye con `checkJs` para que
`npm run typecheck` la revise; se añade `@types/vscode` como dependencia de desarrollo. Script nuevo `npm run vsix`
(con `@vscode/vsce` vía `npx`, sin dependencia fija).

### 2. Ciclo de vida del servidor (`vscode/server.js`)

1. Al activarse, consulta `GET http://127.0.0.1:<puerto>/api/health`. El servidor añade `app: "atalaya"` a esa respuesta
   para que la extensión distinga ATALAYA de otro programa en el mismo puerto.
2. Si responde ATALAYA → lo reutiliza y **no** lo apaga al salir.
3. Si no hay nada → lanza `node --experimental-strip-types --disable-warning=ExperimentalWarning server/index.ts` desde la
   raíz de la extensión, con `ATALAYA_PORT` y el resto del entorno heredado; espera a `/api/health` (máx. ~10 s) y
   vuelca su salida en un canal de salida «ATALAYA». Al desactivarse la extensión (cerrar VS Code o la ventana), cierra
   **solo** el proceso que lanzó, y con él las sesiones `[CTRL]` que viven en sus PTY. *(Decisión de la persona: el
   servidor se apaga junto con sus agentes; no se deja vivo en segundo plano.)* Un servidor reutilizado no se toca.
4. Si el puerto está ocupado por otra cosa, o `node` falta o es < 22.13 → mensaje de error en español con la causa y un
   botón a los ajustes.

Ajustes (`contributes.configuration`): `atalaya.port` (4798), `atalaya.nodePath` (`node`), `atalaya.demo` (false),
`atalaya.serverPath` (vacío = la propia extensión; permite apuntar a un checkout en desarrollo).

### 3. Vistas (`vscode/panel.js`)

* Contenedor en la barra de actividad «ATALAYA» con una `WebviewView`, y comando `atalaya.open` que abre un
  `WebviewPanel` en el editor. Ambas usan el mismo HTML.
* HTML del webview: un `<iframe src="http://127.0.0.1:<puerto>/?embed=vscode">` a pantalla completa, con CSP propia
  (`frame-src http://127.0.0.1:<puerto>; script-src 'nonce-…'`) y un script mínimo que reenvía mensajes (ver 5).
  `retainContextWhenHidden` en la pestaña para no perder la sesión al cambiar de pestaña.
* Comandos: `atalaya.open`, `atalaya.restartServer`, `atalaya.openInBrowser`.

### 4. Cambio en el servidor

* CSP: `frame-ancestors 'none'` → `frame-ancestors vscode-webview:`. Solo los webviews de VS Code tienen ese esquema;
  ninguna web puede incrustar. Lleva prueba (`test/`).
* `/api/health` añade `app: "atalaya"` (prueba).
* `DialogueEntry` gana `file?: string` (ruta absoluta tal como la reporta la herramienta) en las líneas de herramientas
  de archivo; `transcript.ts` la rellena desde `file_path`/`notebook_path`. La ruta pasa por `clean` (no es texto libre
  pero sí sale del servidor). Prueba en el parser de transcripts. El modo demo puede rellenarla con rutas ficticias.

### 5. Puente de apertura de archivos

1. **Cliente** (`client/src/ui/vscode.ts`, nuevo): detecta incrustación (`?embed=vscode` **y** `window.parent !==
   window`). Solo entonces, en las líneas con `file`, pinta la ruta como enlace (nodo DOM, nunca `innerHTML`) más una
   acción «VER CAMBIOS 差异». Al pulsar: `window.parent.postMessage({ type: 'atalaya.open' | 'atalaya.diff', path, line? },
   '*')`. `line` solo existe cuando la herramienta la da (`Read` con `offset`); `Edit`/`Write` no traen línea.
   *(Destino `'*'` porque el origen del webview es `vscode-webview://<id-aleatorio>`; el mensaje solo lleva una
   ruta, la autorización la hace la extensión.)*
2. **Script del webview**: acepta solo mensajes cuyo `event.origin` sea exactamente `http://127.0.0.1:<puerto>` y cuyo
   `type` esté en la lista; los reenvía con `acquireVsCodeApi().postMessage`.
3. **Extensión**: valida que `path` sea una cadena absoluta, normalizada y sin `\0`. Si está dentro de una carpeta del
   espacio de trabajo → la abre. Si no → `showWarningMessage` modal «El agente tocó un archivo fuera de este espacio de
   trabajo: ¿abrirlo?». *(Decisión del diseñador: los agentes trabajan a menudo en carpetas no abiertas en VS Code; se
   permite con confirmación en vez de bloquear.)* Nunca escribe ni ejecuta nada: solo `showTextDocument`.
   * `atalaya.open`: abre el archivo en una columna junto al panel (`ViewColumn.Beside`), con `preview: true`; si hay
     `line`, coloca el cursor.
   * `atalaya.diff`: *(Decisión del diseñador)* usa el diff de git de VS Code (`git.openChange` sobre el URI) — muestra
     el archivo frente a `HEAD`, que incluye los cambios del agente aunque no solo los suyos. Si el archivo no está en un
     repo git, abre el archivo sin más y lo avisa en la barra de estado. Un diff exacto por edición (con
     `old_string`/`new_string`) queda para más adelante: exige mandar ese texto al cliente y `maskSecrets` lo
     alteraría.

### 6. Experiencia y textos

* Todo texto visible en español (con su hanzi donde la convención lo pide en el cliente). Títulos de comandos de VS Code
  en español: «ATALAYA: Abrir en pestaña», «ATALAYA: Reiniciar servidor», «ATALAYA: Abrir en el navegador».
* El estilo del enlace usa variables de `client/style.css` (azul al pasar el ratón, sin colores sueltos).
* Atajos: los de ATALAYA (P, B, Alt+Q, `/`…) funcionan con el foco dentro del panel. Si un atajo de VS Code gana a uno
  de ATALAYA, se documenta en el README; no se reasignan atajos de VS Code.
* `localStorage` dentro del iframe queda separado del navegador (aislamiento de almacenamiento de terceros): los ajustes
  de ATALAYA en VS Code son independientes de los del navegador. Se acepta y se documenta.

### 7. Documentación

* README: sección «Extensión de VS Code» (instalar el `.vsix`, ajustes, qué hace el enlace a archivos, limitaciones).
* CLAUDE.md: bloque corto con el puente (`?embed=vscode`, lista de mensajes, validación en la extensión) y la regla de
  `frame-ancestors`.

## Pruebas

* Servidor (`node:test`): CSP con `frame-ancestors vscode-webview:`; `/api/health` con `app`; `file` en las entradas de
  herramientas de archivo y ausente en las demás.
* Lógica pura de la extensión aislada en una función sin `vscode` (validación de ruta y decisión «dentro/fuera del
  espacio de trabajo», filtro de mensajes por origen/tipo) con prueba en `test/`.
* Prueba manual: instalar el `.vsix`, abrir con servidor parado (lo arranca) y con servidor ya corriendo (lo reutiliza),
  pulsar un enlace dentro y fuera del espacio de trabajo, «VER CAMBIOS» en un archivo de un repo, y comprobar que la web
  en el navegador no muestra enlaces. Lo primero que se comprueba (es el supuesto con más riesgo): que Chromium/Electron
  acepta `frame-ancestors vscode-webview:` y que el iframe `http://127.0.0.1` carga dentro del webview (el loopback
  cuenta como origen de confianza, sin bloqueo por contenido mixto). Usar sesiones abiertas para la prueba, no las del usuario.

## Lo que queda al constructor

* Ubicación exacta del enlace dentro de la línea de herramienta en `ui/dialogue.ts`/`game.ts`.
* Detalles del HTML/CSP del webview, icono de la barra de actividad (monocromo, con el hanzi 瞭 o una atalaya simple).
* Mensajes concretos de error y su redacción.
