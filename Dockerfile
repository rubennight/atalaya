# ATALAYA en un contenedor: el servidor, node-pty compilado para Linux y Claude Code dentro de la imagen.
# Dentro del contenedor no se ven las sesiones de Claude Code del anfitrión (otro espacio de PID): ATALAYA gestiona las que
# abre aquí dentro, sobre las carpetas que montes en /workspace. Ver «Docker» en README.md.

# ---- dependencias: node-pty se compila aquí, con las herramientas de compilación que la imagen final no necesita
FROM node:24-bookworm-slim AS deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- imagen final
FROM node:24-bookworm-slim
# git y ripgrep los usa Claude Code; procps da `ps`, con el que kill.ts comprueba el nombre del proceso; tini reparte
# las señales y recoge a los hijos huérfanos de los terminales.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ripgrep procps ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*

# Versión de Claude Code: `latest` por defecto; fíjala con --build-arg CLAUDE_CODE_VERSION=x.y.z.
ARG CLAUDE_CODE_VERSION=latest
RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} && npm cache clean --force

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY client ./client
COPY shared ./shared

# La configuración de Claude Code (credenciales, sesiones, transcripts) vive en un volumen; CLAUDE_CONFIG_DIR hace que
# también .claude.json quede ahí y no se pierda al recrear el contenedor.
ENV NODE_ENV=production \
    ATALAYA_HOST=0.0.0.0 \
    ATALAYA_PORT=4798 \
    CLAUDE_CONFIG_DIR=/home/node/.claude
RUN mkdir -p /home/node/.claude /workspace && chown -R node:node /home/node /workspace

# Nunca como root: quien controla un terminal ejecuta comandos con este usuario.
USER node
EXPOSE 4798
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "server/index.ts"]
