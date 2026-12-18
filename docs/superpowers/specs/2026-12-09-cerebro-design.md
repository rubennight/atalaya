# CEREBRO 脑 — la memoria de Claude Code en 3D

Inspirado en BrainHUD (https://github.com/LATINALU/BrainHUD), adaptado a ATALAYA. Maqueta aprobada:
https://claude.ai/artifact/BeHCjk3TAt5MbnpqLhc8N4 (tablero «B · 3D con filtros y racimos»).

## Qué es

Una ventana de ATALAYA que dibuja la memoria de Claude Code como un cerebro 3D de alambre que gira, con los
proyectos y los agentes vivos del otro lado, y que se enciende cuando un agente lee o edita algo.

## Decisiones tomadas

1. **3D** en `<canvas>` 2D propio (sin WebGL ni librerías). Estilo de ATALAYA: tinta, rojo y azul planos, cero
   degradados ni brillos; la profundidad solo atenúa la opacidad de las líneas lejanas.
2. **Solo la memoria de Claude Code**: `<cuenta>/projects/*/memory/*.md` (con su `MEMORY.md`), el `CLAUDE.md` de cada
   cuenta y el `CLAUDE.md` de las carpetas de proyecto que ATALAYA conoce. Nada de indexar código, SQLite, MCP ni hooks.
3. **Solo lectura** en esta versión. Editar o crear notas queda para después.

## Lo que se ve

- **Hemisferio izquierdo: memoria.** Nodos por tipo de nota: regla/`feedback` (cuadro rojo), `project` (círculo
  azul), `user` (triángulo tinta), `reference` (rombo hueco), instrucciones `CLAUDE.md` (cuadro hueco), índice
  `MEMORY.md` (rectángulo con texto).
- **Hemisferio derecho: proyectos** (rectángulo con su nombre) y **agentes** (círculo con su hanzi, rojo si trabaja,
  gris si espera). La memoria de un proyecto queda enfrente de él.
- **Líneas:** `[[enlace]]` entre notas (sólida), índice → nota (fina), memoria ↔ su proyecto (punteada), proyecto →
  agente (sólida), agente → lo que tocó (animada: azul leyó, ámbar editó, verde escribió).
- **En vivo:** las notas que un agente toca laten; los archivos que no son memoria aparecen un rato junto al agente.
- **Panel:** la nota elegida (Markdown con `renderMarkdownInto`), sus enlaces y quién la enlaza; o, si es un racimo, la
  lista de sus notas. Debajo, el **MÉDICO 诊断** con los problemas de la memoria.

## Filtros y racimos (para que no se amontone)

- **Pestañas por proyecto** (`Todos · N`, una por grupo de memoria): dejan solo la memoria y los agentes de ese grupo.
- **Tipo:** Reglas, Proyecto, Usuario, Referencias, Instrucciones, Agentes; cada uno se prende/apaga con su número.
- **Agrupar:** Ninguno / Por proyecto / Por tipo. Agrupado, cada grupo de memoria de 2+ notas se pliega en un
  **racimo** (círculo con el número), los enlaces se redirigen a él y late si un agente usa algo de dentro. Un racimo
  abierto a la vez (aro azul punteado «ABIERTO»). Por defecto: por proyecto.
- **Solo lo vivo:** lo tocado en los últimos 10 min, sus agentes y sus proyectos.
- **Buscar:** subcadena sin distinguir mayúsculas; lo que no coincide queda fantasma (15 %), lo que coincide sale de su
  racimo y se rotula.
- **Quitar filtros** y el contador «Mostrando X de Y nodos · N racimos plegados».
- Los cambios se animan: los nodos vuelan a su sitio o al centro de su racimo y se funden.
- Rótulos solo de lo que está de frente, lo elegido y lo que coincide con la búsqueda.

## Médico

Enlace `[[x]]` que no existe; nota que `MEMORY.md` no lista; `MEMORY.md` que enlaza a un archivo que no está;
`MEMORY.md` de más de 200 líneas (Claude solo lee esas al arrancar); nota sin `description` o sin tipo.

## Reglas que no se relajan

- Rutas nuevas bajo `requireLocal`. El cliente nunca manda rutas: pide notas por un id que el servidor busca en su
  propia lectura. Todo texto que sale (notas y rutas de transcripts) pasa por `clean` + `maskSecrets`.
- Sin `innerHTML` con texto de notas; Markdown con `renderMarkdownInto`.
- Colores del canvas desde las variables de `style.css` (se releen al cambiar el tema).
- Texto bilingüe (`T()`, `both()`, `.z`, `esSpan()`); `prefers-reduced-motion` quita el giro y las animaciones.
