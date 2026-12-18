# ATALAYA

Consola web para **detectar, abrir y gestionar tus sesiones y agentes de Claude Code**. Su diseño toma el lenguaje
visual de [chinesemarxism.org](https://chinesemarxism.org): papel blanco y tinta negra (con versión oscura), rojo y azul
planos, reglas gruesas, titulares condensados en mayúsculas y hanzi rojos. Cada agente se identifica por **su nombre en
chino** en lugar de un retrato.

Cada **carpeta de proyecto** es un *proyecto*; cada **sesión de Claude Code** es un *agente*. Al entrar en un proyecto
ves qué agentes corren y qué subagentes tiene definidos. Lo que el agente dice, las herramientas que usa y sus
resultados salen como un historial tipo terminal; cuando te necesita, suena un aviso y aparece una alerta roja. Los sonidos imitan un teclado mecánico «cream» (golpes graves y suaves sintetizados con WebAudio, sin archivos).

> Inspirado en [Habblaud](https://github.com/marmottajr/habblaud) (MIT): mismo concepto de "ver todos tus agentes en
> un solo lugar", otra dinámica (sin oficina, sin monitos que ganan dinero) y código propio, escrito desde cero.

## Inicio rápido

```bash
npm install
npm run demo     # agentes ficticios, para ver la interfaz
npm start        # el real: lee tus sesiones de Claude Code
```

Abre <http://localhost:4798>. Requisitos: **Node ≥ 22.13** (probado con Node 24), Claude Code instalado
(`claude` en el PATH o `ATALAYA_CLAUDE_BIN`). Sin paso de compilación.

> Si tu npm omite las dependencias de desarrollo (`NODE_ENV=production`), usa `npm install --include=dev` para tener
> `typescript` y poder correr `npm run typecheck`. Para usar la app no hace falta.

## Qué puedes hacer

| Comando | Qué hace |
| --- | --- |
La lista de comandos se despliega desde el botón flotante **ACCIONES 指令** (abajo a la derecha, o tecla **P**); cada
fila explica qué hace y lleva su hanzi.

| Comando | Qué hace |
| --- | --- |
| **CAMBIAR PROYECTO** 移动 | Cambia de proyecto (carpeta). Parpadea `!` si alguien ahí te necesita. |
| **ESCRIBIR AL AGENTE** 对话 | Escribe un mensaje al agente seleccionado (si ATALAYA lo controla). |
| **AGENTES** 智能体 | Lista los **agentes de Claude Code** definidos (`~/.claude/agents/*.md` y `<proyecto>/.claude/agents/*.md`), muestra su **ficha**, los **invoca** en una carpeta (`claude --agent <nombre>`) o **forja uno nuevo** con CREAR. |
| **NUEVA SESIÓN** 新建 | **CARPETA**: sesión nueva de Claude Code en la ruta que escribas. **RETOMAR**: lista tus conversaciones recientes y las retoma con `claude --resume`. |
| **AJUSTES** 设置 | Sonido, anotaciones en chino, tema (Auto, Claro, Oscuro), avance automático, registro y estado. |
| **ACCIONES DEL AGENTE** 操作 | DECIDIR (si espera tu respuesta), TERMINAL/ASUMIR, APAGAR. |

La **terminal real** del agente (xterm.js) se abre con el botón de terminal que hay bajo el clip, junto al campo de
mensaje. `Alt+Q` la cierra; la sesión sigue viva.

**Decisiones**: cuando un agente pide permiso o hace una pregunta con opciones, aparece una ventana con la pregunta
completa y las opciones exactas de Claude Code (se leen de su pantalla); un clic o su número la elige. Las confirmaciones
de ATALAYA (ASUMIR, APAGAR) usan la misma ventana. Esc la cierra y la decisión queda pendiente en ACCIONES.

Bajo la cabecera, el panel **Agentes activos / Subagentes** muestra, para el proyecto actual, qué hace cada sesión que
corre (título, estado, última actividad, si la controlas) y los subagentes definidos para ese proyecto y para tu
usuario, con su descripción, modelo y herramientas. Un clic selecciona la sesión o abre la ficha del subagente.

Teclado: `↑ ↓` mueven la lista · `Enter` confirma · `1`–`9` eligen fila · `Esc` vuelve · `Espacio` o clic avanzan el
diálogo · `L` abre el registro completo · `A` cambia de agente en el proyecto · `/` enfoca el campo de mensaje ·
`Tab` recorre los botones.

### Forjar agentes

`AGENTES → CREAR` te guía paso a paso: **nombre** (minúsculas y guiones) → **cuándo usarlo** (descripción) → **instrucciones**
(usa `\n` para saltos de línea) → **ámbito** (USUARIO o PROYECTO) → **modelo** → **herramientas** (todas, lectura, código, web)
→ FORJAR. La ficha se rellena en vivo mientras tecleas. Se escribe un `.md` con frontmatter estándar de
Claude Code (`name`, `description`, `tools`, `model`) y nunca pisa un agente existente. Los textos y la lista de
herramientas se validan en el servidor (`server/claude/agents.ts`).

### Sesiones propias y ajenas

* Las sesiones que **abre ATALAYA** (NUEVA SESIÓN, RETOMAR, ASUMIR) corren dentro de un pseudo-terminal suyo: puedes
  verlas, escribirles, aprobar sus permisos y apagarlas. Llevan la marca `[CTRL]`.
* Las que abriste **en otro terminal** (VS Code, Windows Terminal…) se ven y se leen en vivo, pero no se pueden
  manejar desde aquí. **ASUMIR** cierra esa sesión y la retoma en ATALAYA con `--resume` (la conversación se
  conserva; si la sesión aún no tenía mensajes, se abre una nueva en la misma carpeta). Siempre pide confirmación.


### Crear un agente

En **AGENTES → CREAR** se abre un formulario con todo a la vista (nombre, para qué sirve, instrucciones, dónde vivirá,
modelo y herramientas), con avisos mientras escribes y una vista previa del archivo exacto que se guardará. Si no quieres
partir de cero hay tres plantillas (revisor de código, investigador, escritor de pruebas).

**¿Ya tienes el `.md` del agente?** Usa **IMPORTAR** (o suelta el archivo sobre el formulario o sobre AGENTES). Se rellenan
los campos y los que el archivo trae completos se pliegan: solo se te pregunta lo que falte y *dónde vivirá* (usuario o
proyecto), que no se puede adivinar. ATALAYA te avisa de lo que ajusta: un nombre no válido se convierte a minúsculas y
guiones, el modelo desconocido hereda el de la sesión, y las herramientas o campos de la cabecera que no conserva
(`color`, `skills`…) se listan. Si un archivo pide solo herramientas desconocidas se deja en solo lectura, nunca en «todas».

### Campo de mensaje

* **Enter** envía, **Shift+Enter** hace salto de línea. El mensaje se entrega siempre de una sola vez: si tiene varias líneas
  o más de 80 caracteres llega a Claude Code como un único pegado, y el Enter va aparte (nunca en cachitos).

### Cerebro 脑

* **CEREBRO** (botón de la barra, tecla **B** o el menú ACCIONES) abre la memoria de Claude Code en 3D: en el hemisferio
  izquierdo las notas de `~/.claude/projects/*/memory/` (con su `MEMORY.md`) y los `CLAUDE.md`; en el derecho las carpetas
  de proyecto y sus agentes en hanzi. Arrastra para girar, clic para abrir una nota (su texto, sus `[[enlaces]]` y quién
  la enlaza), **F** vuelve a encuadrar.
* Para que no se amontone: pestañas por proyecto, filtros por tipo (reglas, proyecto, usuario, referencias, instrucciones,
  agentes), **Solo lo vivo**, búsqueda y **Agrupar** por proyecto o por tipo, que pliega cada grupo en un racimo con su
  número. Los filtros se recuerdan.
* **En vivo**: cuando un agente lee, edita o escribe un archivo (se saca de su transcript, sin hooks) la línea y el anillo
  de la nota laten en azul, ámbar o verde; los archivos que no son memoria aparecen un rato junto al agente.
* **MÉDICO**: avisa de enlaces rotos, notas fuera del índice, entradas del índice sin archivo, `MEMORY.md` de más de 200
  líneas (Claude solo lee esas) y notas sin tipo o sin descripción. Es **solo lectura**: ATALAYA no escribe en tu memoria.

### Paneles y movimiento

* **ACCIONES** es un botón flotante: al pulsarlo (o con **P**) despliega el menú encima de la página; Esc o un clic fuera
  lo cierran. **SUBAGENTES** (columna de la derecha) se activa o desactiva con su botón de la barra y se recuerda.
* Todo lo que aparece o desaparece (ficha, registro, avisos, menú `/`, terminal, filas del menú y del proyecto, cambio de
  tema o de chino) entra y sale con una animación suave. Si tu sistema pide menos movimiento, se desactiva sola.
* **`/`** abre el menú de comandos como el de la terminal de Claude Code: ↑↓ eligen, Tab o Enter completan el nombre, Esc
  cierra. Salen los comandos integrados (lista fija, puede variar según tu versión de Claude Code) y los tuyos, leídos de
  `commands/` y `skills/` de tu cuenta y del proyecto. Los comandos que abren un selector (`/model`, `/config`…) se
  ven en la terminal (botón bajo el clip).
* **Adjuntos**: el botón del clip, arrastrar archivos sobre el campo o pegar una captura (Ctrl+V). El navegador no revela
  la ruta original de un archivo, así que se guarda una copia en una carpeta temporal (máx. 25 MB, se borra a las 24 h) y
  el mensaje lleva su ruta con `@` (por ejemplo `@C:/Users/tú/AppData/Local/Temp/atalaya-uploads/1a2b3c4d-foto.png`). También puedes escribir tú una ruta.
* **CHINO · SÍ/NO** (barra superior): muestra u oculta las anotaciones en chino. No afecta al hanzi de ATALAYA ni al de
  los agentes.
## Cómo funciona (la lógica, de punta a punta)

```
~/.claude*/sessions/<pid>.json ───────┐
~/.claude*/projects/<carpeta>/<id>.jsonl ─┼─▶ servidor Node ─▶ modelo (World) ─▶ SSE ─▶ navegador
ATALAYA ──▶ node-pty ──▶ claude ◀── xterm.js ◀─── SSE / POST ────────────────────────┘
```

1. **Detectar sesiones.** Mientras Claude Code está abierto mantiene `~/.claude/sessions/<pid>.json` (carpeta,
   estado `busy | idle | waiting | shell`, qué espera). `claude/registry.ts` lo lee cada segundo y descarta los
   archivos cuyo PID ya no existe. Se buscan todas las cuentas: `~/.claude` y cualquier `~/.claude-*` que de verdad
   sea una carpeta de Claude Code.
2. **Armar el mundo.** `world.ts` agrupa las sesiones por carpeta (un proyecto), les asigna un alias estable
   (`ARISA`, `KAI`…, derivado del `sessionId`) y publica un *snapshot* por SSE sólo cuando algo cambia. El
   cliente compara estados anteriores y, si un agente pasa a `waiting`, dispara la alarma.
3. **Diálogo.** Cada línea de `projects/<carpeta>/<sessionId>.jsonl` es un evento. `claude/tail.ts` lee sólo los bytes
   nuevos (guardando la línea a medias entre lecturas) y `claude/transcript.ts` los traduce a entradas
   `user | agent | tool | result | system`, quitando ANSI y enmascarando secretos. La interfaz las muestra como historial
   tipo terminal con efecto de máquina de escribir, y las guarda en el REGISTRO. Las respuestas del agente se pintan con su **Markdown** aplicado (títulos, listas, tablas, código, citas, énfasis y enlaces `http(s)`): `ui/markdown.ts` lo analiza y construye nodos DOM, nunca `innerHTML`, así que un transcript no puede inyectar HTML.
4. **Terminales reales.** `pty.ts` lanza `claude` dentro de un pseudo-terminal (`node-pty`), guarda los últimos 200 KB de
   salida y los emite por SSE; el navegador los pinta con xterm.js y devuelve teclas y tamaño por POST. Cuando la
   sesión nueva aparece en el registro, se **vincula** al terminal por PID (o, si no coincide, por carpeta y hora de
   inicio) y el agente pasa a ser controlable.
5. **Asumir.** `kill.ts` comprueba que el PID siga siendo `claude`/`node` (los PID se reciclan), lo cierra
   (`taskkill /T /F` en Windows, `SIGTERM` → `SIGKILL` en el resto), espera a que muera y `pty.ts` retoma la sesión.
6. **Diseño.** Es una página responsive normal, sin canvas ni imágenes: todos los colores son variables de `style.css`
   (Auto/Claro/Oscuro) y las tipografías vienen de `@fontsource` (Archivo, IBM Plex, Noto Serif SC). Cada agente se
   identifica por su **nombre en hanzi** (`shared/hanzi.ts`): los alias del juego y las palabras de oficio
   (*code*, *revisor*, *seguridad*…) tienen traducción real; un nombre desconocido recibe dos caracteres elegidos por
   hash, marcados como «no es una traducción» en el tooltip. Mismo nombre, mismos caracteres.
7. **Sin compilar.** El servidor corre TypeScript con el *type stripping* de Node, y al pedir un `.ts` del cliente
   `http.ts` le borra los tipos al vuelo (`module.stripTypeScriptTypes`). Por eso sólo se usa sintaxis "borrable"
   (sin `enum`, `namespace` ni parámetros-propiedad).

## Extensión de VS Code

ATALAYA también funciona como extensión de VS Code: la misma consola, al lado de tu código.

```bash
npm run vsix   # genera atalaya-0.1.0.vsix (necesita red: instala las dependencias en una copia limpia)
```

En VS Code: **Extensiones → ⋯ → Instalar desde VSIX…** y elige el archivo. Aparece el icono de ATALAYA en la barra de
actividad; también puedes abrirla en una pestaña con **ATALAYA: Abrir en pestaña** (paleta de comandos).

* **Servidor**: si ya tienes ATALAYA corriendo (`npm start`), la extensión lo usa tal cual y no lo toca. Si no, lo lanza
  con tu `node` (22.13 o más) y su salida aparece en el canal «ATALAYA». **Al cerrar VS Code se apaga el servidor que
  lanzó, y con él los agentes `[CTRL]` que controlaba.** «ATALAYA: Reiniciar servidor» lo vuelve a lanzar.
* **Archivos**: en el historial, las líneas de `Read`, `Write`, `Edit`… llevan **ABRIR** (abre el archivo al lado) y
  **VER CAMBIOS** (diff de git frente a `HEAD`, que incluye los cambios del agente aunque no solo los suyos). Si el archivo
  está fuera de las carpetas abiertas, VS Code pregunta antes de abrirlo. En el navegador estos botones no aparecen.
* **Ajustes**: `atalaya.port` (4798), `atalaya.nodePath` (`node`), `atalaya.demo`, `atalaya.serverPath` (otra copia de
  ATALAYA, p. ej. tu checkout de desarrollo).
* Los ajustes de la consola (tema, idioma, sonido) dentro de VS Code son independientes de los del navegador.
* Si un atajo de VS Code coincide con uno de ATALAYA, gana VS Code.
* Límite: solo VS Code de escritorio en el mismo equipo (sin remoto, WSL ni Codespaces).

## Estructura

```
server/   http.ts (rutas, SSE, estáticos) · world.ts · pty.ts · kill.ts · demo.ts · dialogue.ts
          claude/ registry · tail · transcript · history · agents · bin
shared/   types.ts (contrato servidor↔cliente) · names.ts (hash, PRNG, alias) · hanzi.ts (nombre en chino)
client/   index.html · style.css · src/game.ts (menús, estado, panel del proyecto) · ui/ (diálogo, menú, ficha, temas, terminal)
vscode/   extensión de VS Code: extension.cjs · server.cjs (lanzar/reutilizar/apagar) · panel.cjs (webview) · logic.cjs (pura)
test/     node:test — parser, tail, registro, mundo, terminales (con node-pty simulado), seguridad HTTP, kill, hanzi, markdown
```

## Seguridad y privacidad

* Escucha sólo en `127.0.0.1`. Se rechazan `Host` ajenos (anti DNS-rebinding), pedidos de otros orígenes (anti CSRF)
  y, para todo lo que muestre conversaciones o controle terminales, conexiones que no sean de esta máquina.
* **Quien controla un terminal ejecuta comandos con tu usuario.** Por eso nunca expongas el puerto a la red
  (`ATALAYA_HOST=0.0.0.0` no se recomienda fuera de Docker, donde el puerto se publica solo en `127.0.0.1` del anfitrión).
* Nada sale de tu equipo; no se leen credenciales. Los textos del diálogo se limpian y se enmascaran claves y tokens
  conocidos, pero el LOG puede mostrar contenido de tus conversaciones: es tu máquina, pero cuidado al compartir pantalla.
* Los terminales abiertos por ATALAYA **mueren al detener el servidor**.
* La consola solo se deja incrustar por un webview de VS Code (`frame-ancestors vscode-webview:`), nunca por una web. Lo
  único que la consola le pide a la extensión es abrir un archivo; la extensión comprueba el origen y la ruta y nunca
  escribe ni ejecuta nada.
* El CEREBRO solo lee la memoria de Claude Code; el navegador pide las notas por un id opaco (nunca una ruta) y su texto
  pasa por el mismo enmascarado de secretos.

## Variables de entorno

| Variable | Efecto |
| --- | --- |
| `ATALAYA_PORT` | Puerto (por defecto `4798`). |
| `ATALAYA_HOST` | Dirección de escucha (por defecto `127.0.0.1`). |
| `ATALAYA_CLAUDE_DIRS` | Carpetas de configuración de Claude Code, separadas por `;` (Windows) o `:`. |
| `ATALAYA_CLAUDE_BIN` | Ruta o nombre del ejecutable `claude`. |
| `ATALAYA_ALLOWED_HOSTS` | Nombres de host extra permitidos (separados por comas). |
| `ATALAYA_DEMO=1` | Igual que `npm run demo`. |
| `ATALAYA_EXIT_ON_STDIN_CLOSE=1` | El servidor se apaga cuando se cierra su entrada estándar (lo usa la extensión de VS Code para no dejar agentes huérfanos). |
| `ATALAYA_TRUSTED_NETS` | Redes IPv4 (`a.b.c.d` o CIDR `/8`–`/32`, separadas por comas) que cuentan como «este equipo». Solo para Docker; vacía por defecto. |

## Docker

```bash
cp .env.example .env          # opcional: puerto, carpeta de proyectos, demo, versión de Claude Code
docker compose up --build -d  # http://localhost:4798
```

La imagen trae el servidor, `node-pty` compilado para Linux y **Claude Code** (`@anthropic-ai/claude-code`), y corre como
el usuario `node`, nunca como root.

* **Proyectos**: monta tu carpeta de proyectos con `ATALAYA_WORKSPACE` (por defecto `./workspace`) y en **NUEVA SESIÓN**
  escribe rutas bajo `/workspace` (por ejemplo `/workspace/mi-proyecto`).
* **Inicio de sesión de Claude Code**: la primera vez abre una sesión, entra en su terminal (botón bajo el clip o `Alt+Q`) y
  usa `/login`. Credenciales, sesiones y transcripts quedan en el volumen `claude-config` (`CLAUDE_CONFIG_DIR`), así que
  sobreviven a `docker compose down` (`down -v` los borra).
* **Demo**: `ATALAYA_DEMO=1 docker compose up -d`.
* **Seguridad**: el puerto se publica solo en `127.0.0.1` del anfitrión. Dentro del contenedor el navegador no llega por
  loopback sino desde la puerta de enlace de la red `atalaya` (subred fija `172.31.47.0/24`), por eso el compose fija
  `ATALAYA_TRUSTED_NETS=172.31.47.1`: esa dirección, y solo esa, cuenta como «este equipo». Si cambias la subred, cambia
  también esa variable. No publiques el puerto en `0.0.0.0`.
* **Límite**: el contenedor tiene su propio espacio de procesos, así que **no ve las sesiones de Claude Code abiertas en el
  anfitrión** (ni puede ASUMIRLAS o APAGARLAS); gestiona las que abre él mismo. Para vigilar las del anfitrión, usa
  `npm start` fuera de Docker.

## Límites conocidos

* **APROBAR / RECHAZAR** sólo envían `Enter` / `Esc` al terminal: dependen de que la opción por defecto de la pantalla de
  permisos sea la que esperas. Ante la duda, abre la terminal y mira.
* Al reconectar una ventana de terminal se reenvían los últimos 200 KB crudos; en pantallas muy complejas puede verse
  desordenado un momento hasta el siguiente redibujado.
* Probado en Windows con Node 24 y Claude Code 2.1.310 (detección, diálogo en vivo, NUEVA SESIÓN, ASUMIR, APAGAR, terminal
  xterm). Sin probar aún: macOS/Linux, varias cuentas y enviar un mensaje con ESCRIBIR AL AGENTE de principio a fin.
* Sólo se muestran como agentes las sesiones principales; los subagentes se listan por su definición (`.md`), pero no
  se ve su actividad en vivo.
* Los nombres sin traducción en el diccionario reciben hanzi de relleno: no significan nada. Para mejorarlos, amplía
  `WORD_ZH` en `shared/hanzi.ts`.

## Desarrollo

```bash
npm test               # node:test (sin dependencias)
npm run typecheck      # requiere `npm install --include=dev`
npm run dev            # reinicia el servidor al editar server/ o shared/ (mata los terminales abiertos)
```

El cliente se recarga con F5. Ideas fáciles de agregar: más palabras en el diccionario de hanzi (`WORD_ZH` y
`CALLSIGN_ZH` en `shared/hanzi.ts`), nuevos colores o un tercer tema en `client/style.css` + `ui/themes.ts`, o más filas
de explicación en `MODE_INFO` de `game.ts`.

## Licencia

MIT. Diseño inspirado en [chinesemarxism.org](https://chinesemarxism.org) (solo el estilo visual; no se copia su código ni
sus contenidos). Tipografías [Archivo](https://fonts.google.com/specimen/Archivo),
[IBM Plex](https://www.ibm.com/plex/) y [Noto Serif SC](https://fonts.google.com/noto/specimen/Noto+Serif+SC) (todas OFL)
vía `@fontsource`; terminal con [xterm.js](https://xtermjs.org/) y [node-pty](https://github.com/microsoft/node-pty) (MIT).
