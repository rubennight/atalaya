// Lo que cargan los <script> clásicos de index.html (xterm.js es UMD y deja variables globales).
declare const Terminal: new (opts?: Record<string, unknown>) => XTerm;
declare const FitAddon: { FitAddon: new () => { fit(): void; proposeDimensions(): { cols: number; rows: number } | undefined } };

interface XTerm {
  cols: number;
  rows: number;
  options: { theme?: Record<string, string> };
  open(el: HTMLElement): void;
  write(data: string, cb?: () => void): void;
  reset(): void;
  focus(): void;
  dispose(): void;
  loadAddon(addon: unknown): void;
  onData(cb: (d: string) => void): { dispose(): void };
  onResize(cb: (e: { cols: number; rows: number }) => void): { dispose(): void };
  attachCustomKeyEventHandler(cb: (e: KeyboardEvent) => boolean): void;
}
