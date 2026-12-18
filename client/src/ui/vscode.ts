// Puente con la extensión de VS Code. Cuando ATALAYA corre dentro de su webview (iframe con `?embed=vscode`), las
// líneas de herramientas que tocan un archivo llevan un enlace que pide a VS Code abrirlo o mostrar sus cambios. En el
// navegador no aparece nada. El mensaje solo lleva una ruta: quien decide si se abre es la extensión, que la valida.
import { T } from './zh.ts';

export type BridgeMessage = { type: 'atalaya.open' | 'atalaya.diff'; path: string; line?: number };

/** true solo si la página está dentro de un marco y se cargó con `?embed=vscode`. */
export function isEmbedded(search: string, framed: boolean): boolean {
  return framed && new URLSearchParams(search).get('embed') === 'vscode';
}

export function bridgeMessage(type: BridgeMessage['type'], path: string, line?: number): BridgeMessage {
  return line === undefined ? { type, path } : { type, path, line };
}

let embedded: boolean | undefined;
const inVsCode = (): boolean => (embedded ??= isEmbedded(location.search, window.parent !== window));

function send(msg: BridgeMessage): void {
  // Destino '*': el origen del webview es `vscode-webview://<id aleatorio>` y no se conoce desde aquí. Es seguro porque
  // el mensaje no lleva nada secreto y el webview filtra por nuestro origen antes de reenviarlo.
  window.parent.postMessage(msg, '*');
}

function action(label: string, title: string, msg: BridgeMessage, cls: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `vsc-act ${cls}`;
  b.textContent = label;
  b.title = title;
  b.addEventListener('click', (ev) => {
    // El clic no debe avanzar el diálogo ni cerrar el registro, que escuchan clics en su contenedor.
    ev.stopPropagation();
    send(msg);
  });
  return b;
}

/** Enlaces «abrir» y «ver cambios» de un archivo; `null` fuera de VS Code. */
export function fileActions(file: string, line?: number): HTMLElement | null {
  if (!inVsCode()) return null;
  const box = document.createElement('span');
  box.className = 'vsc-file';
  box.append(
    action(T('ABRIR 打开'), `${T('Abrir en el editor · 在编辑器中打开')}: ${file}`, bridgeMessage('atalaya.open', file, line), 'vsc-open'),
    action(T('VER CAMBIOS 差异'), T('Ver los cambios frente a git · 查看差异'), bridgeMessage('atalaya.diff', file), 'vsc-diff'),
  );
  return box;
}
