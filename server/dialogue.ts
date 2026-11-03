// Diálogo de un agente por SSE: `init` con las últimas entradas y luego `append` con lo nuevo.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentInfo, DialogueEntry } from '../shared/types.ts';
import type { Account } from './config.ts';
import type { Demo } from './demo.ts';
import { findTranscript } from './claude/history.ts';
import { Tail } from './claude/tail.ts';
import { parseTranscriptLine } from './claude/transcript.ts';
import { openSse } from './sse.ts';

const INIT_BYTES = 1_500_000;
const INIT_ENTRIES = 300;
const POLL_MS = 500;
const MAX_STREAMS = 12;
let open = 0;

function entriesOf(lines: Array<{ text: string; at: number }>): DialogueEntry[] {
  const out: DialogueEntry[] = [];
  for (const l of lines) out.push(...parseTranscriptLine(l.text, l.at));
  return out;
}

export function streamDialogue(req: IncomingMessage, res: ServerResponse, agent: AgentInfo, account: Account | undefined, demo?: Demo): boolean {
  if (open >= MAX_STREAMS) return false;
  open++;
  const sse = openSse(req, res);
  let closed = false;
  const cleanups: Array<() => void> = [];
  req.on('close', () => {
    if (closed) return;
    closed = true;
    open--;
    for (const c of cleanups) c();
  });

  if (agent.demo && demo) {
    sse.send('init', { entries: demo.history(agent.id), truncated: false });
    cleanups.push(demo.subscribe(agent.id, (e) => sse.send('append', { entries: [e] })));
    return true;
  }

  let tail: Tail | undefined;
  const start = (path: string) => {
    tail = new Tail(path);
    tail.prime(INIT_BYTES);
    const first = tail.read();
    const entries = entriesOf(first.lines);
    sse.send('init', { entries: entries.slice(-INIT_ENTRIES), truncated: entries.length > INIT_ENTRIES });
  };
  const timer = setInterval(() => {
    if (closed) return;
    if (!tail) {
      const path = account ? findTranscript(account.dir, agent.cwd, agent.sessionId) : undefined;
      if (path) start(path);
      return;
    }
    const r = tail.read();
    if (r.reset) {
      start(tail.path);
      return;
    }
    if (r.lines.length) {
      const entries = entriesOf(r.lines);
      if (entries.length) sse.send('append', { entries });
    }
  }, POLL_MS);
  cleanups.push(() => clearInterval(timer));

  const path = account ? findTranscript(account.dir, agent.cwd, agent.sessionId) : undefined;
  if (path) start(path);
  else sse.send('init', { entries: [], truncated: false });
  return true;
}
