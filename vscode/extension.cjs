// @ts-check
// Extensión de VS Code de ATALAYA: muestra la consola en la barra lateral o en una pestaña y abre en el editor los
// archivos que tocan los agentes. Solo lee: nunca escribe ni ejecuta lo que llega del iframe.
'use strict';
const vscode = require('vscode');
const { acceptMessage, classifyPath, portOf } = require('./logic.cjs');
const { ensureServer, stopServer, ServerError } = require('./server.cjs');
const { html, errorHtml, nonce } = require('./panel.cjs');

/** @type {vscode.OutputChannel} */
let output;
/** @type {Set<vscode.Webview>} */
const webviews = new Set();
/** @type {vscode.WebviewPanel | undefined} */
let panel;

/** @param {vscode.ExtensionContext} ctx */
function config(ctx) {
  const c = vscode.workspace.getConfiguration('atalaya');
  return {
    port: portOf(c.get('port')),
    nodePath: c.get('nodePath', 'node') || 'node',
    demo: c.get('demo', false),
    root: c.get('serverPath', '') || ctx.extensionPath,
  };
}

/**
 * Arranca o reutiliza el servidor y pinta la consola en el webview (o el error, si no se pudo).
 * @param {vscode.ExtensionContext} ctx
 * @param {vscode.Webview} webview
 */
async function load(ctx, webview) {
  try {
    const { url } = await ensureServer(config(ctx), output);
    webview.html = html(url, nonce());
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    webview.html = errorHtml(msg);
    output.appendLine(msg);
    const pick = await vscode.window.showErrorMessage(msg, ...(err instanceof ServerError && err.settings ? ['Abrir ajustes'] : []));
    if (pick === 'Abrir ajustes') void vscode.commands.executeCommand('workbench.action.openSettings', 'atalaya');
  }
}

/**
 * Un mensaje del iframe: se valida otra vez aquí (el filtro del webview es solo el primero) y se abre el archivo.
 * @param {vscode.ExtensionContext} ctx
 * @param {unknown} data
 */
async function onMessage(ctx, data) {
  const origin = `http://127.0.0.1:${config(ctx).port}`;
  const msg = acceptMessage(data, origin, origin);
  if (!msg) return;
  const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  const where = classifyPath(msg.path, folders, process.platform === 'win32');
  if (where === 'invalid') {
    void vscode.window.showWarningMessage(`La ruta del archivo no es válida: ${msg.path}`);
    return;
  }
  if (where === 'outside') {
    const ok = await vscode.window.showWarningMessage(
      'El agente tocó un archivo fuera de este espacio de trabajo: ¿abrirlo?',
      { modal: true, detail: msg.path },
      'Abrir',
    );
    if (ok !== 'Abrir') return;
  }
  const uri = vscode.Uri.file(msg.path);
  if (msg.type === 'atalaya.diff') {
    try {
      await vscode.commands.executeCommand('git.openChange', uri);
      return;
    } catch {
      vscode.window.setStatusBarMessage('El archivo no está en un repositorio git', 4000);
    }
  }
  try {
    const pos = msg.line ? new vscode.Position(msg.line - 1, 0) : undefined;
    await vscode.window.showTextDocument(uri, {
      viewColumn: vscode.ViewColumn.Beside,
      preview: true,
      selection: pos ? new vscode.Range(pos, pos) : undefined,
    });
  } catch {
    void vscode.window.showWarningMessage(`No se pudo abrir ${msg.path}`);
  }
}

/**
 * @param {vscode.ExtensionContext} ctx
 * @param {vscode.Webview} webview
 */
function attach(ctx, webview) {
  // Los scripts hacen falta para el iframe y el puente; no se da acceso a archivos locales.
  webview.options = { enableScripts: true, localResourceRoots: [] };
  webviews.add(webview);
  const sub = webview.onDidReceiveMessage((d) => void onMessage(ctx, d));
  void load(ctx, webview);
  return new vscode.Disposable(() => {
    sub.dispose();
    webviews.delete(webview);
  });
}

/** @param {vscode.ExtensionContext} ctx */
function activate(ctx) {
  output = vscode.window.createOutputChannel('ATALAYA');
  ctx.subscriptions.push(output);

  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      'atalaya.view',
      {
        resolveWebviewView(view) {
          const d = attach(ctx, view.webview);
          view.onDidDispose(() => d.dispose());
        },
      },
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    vscode.commands.registerCommand('atalaya.open', () => {
      if (panel) return panel.reveal();
      panel = vscode.window.createWebviewPanel('atalaya.panel', 'ATALAYA', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
      panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'vscode', 'icon.svg');
      const d = attach(ctx, panel.webview);
      panel.onDidDispose(() => {
        d.dispose();
        panel = undefined;
      });
    }),
    vscode.commands.registerCommand('atalaya.restartServer', async () => {
      await stopServer();
      for (const w of webviews) await load(ctx, w);
    }),
    vscode.commands.registerCommand('atalaya.openInBrowser', () =>
      vscode.env.openExternal(vscode.Uri.parse(`http://127.0.0.1:${config(ctx).port}`)),
    ),
  );
}

/** Al cerrar VS Code se apaga el servidor que lanzó la extensión (decisión de la persona); uno ajeno sigue vivo. */
function deactivate() {
  return stopServer();
}

module.exports = { activate, deactivate };
