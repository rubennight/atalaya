// @ts-check
// HTML del webview: un iframe a pantalla completa con la consola de siempre (en su propio origen, así que sus
// protecciones no cambian) y un script mínimo que reenvía a la extensión los mensajes «abrir archivo» del iframe.
'use strict';

/** @returns {string} */
function nonce() {
  return require('node:crypto').randomBytes(16).toString('base64');
}

/**
 * @param {string} url origen del servidor, p. ej. http://127.0.0.1:4798
 * @param {string} n nonce del script
 * @returns {string}
 */
function html(url, n) {
  const src = `${url}/?embed=vscode`;
  // Filtro mínimo aquí (origen exacto y tipo conocido); la validación completa la hace la extensión con acceptMessage.
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${url}; script-src 'nonce-${n}'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body{margin:0;padding:0;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style>
</head>
<body>
<iframe src="${src}" title="ATALAYA" allow="clipboard-read; clipboard-write; autoplay"></iframe>
<script nonce="${n}">
(() => {
  const vscode = acquireVsCodeApi();
  const ORIGIN = ${JSON.stringify(url)};
  const TYPES = ['atalaya.open', 'atalaya.diff'];
  window.addEventListener('message', (ev) => {
    if (ev.origin !== ORIGIN || !ev.data || !TYPES.includes(ev.data.type)) return;
    vscode.postMessage(ev.data);
  });
})();
</script>
</body>
</html>`;
}

/** Página que se muestra cuando el servidor no arranca. */
function errorHtml(/** @type {string} */ message) {
  const esc = message.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{font:14px/1.5 var(--vscode-font-family);padding:16px;color:var(--vscode-foreground)}</style></head><body><p><strong>ATALAYA no está disponible.</strong></p><p>${esc}</p><p>Usa «ATALAYA: Reiniciar servidor» cuando lo hayas resuelto.</p></body></html>`;
}

module.exports = { html, errorHtml, nonce };
