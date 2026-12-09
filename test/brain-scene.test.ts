import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentInfo, BrainMemory, Snapshot } from '../shared/types.ts';
import { buildScene, layoutKey } from '../client/src/ui/brain-scene.ts';

const mem: BrainMemory = {
  groups: [{ id: 'acc|C--x-api', label: 'API', cwd: 'C:\\x\\api', account: 'acc' }],
  notes: [{ id: 'acc|C--x-api|a.md', name: 'a', description: 'd', type: 'feedback', group: 'acc|C--x-api', path: 'C:\\h\\memory\\a.md', links: [], indexed: true, lines: 3, updatedAt: 0 }],
  problems: [],
};
const agent = (status: string): AgentInfo => ({ id: 'ag1', cwd: 'c:/x/api', location: 'l1', name: 'eagle', status } as unknown as AgentInfo);
const snap = (a: AgentInfo): Snapshot => ({ at: 0, version: '', demo: false, locations: [{ id: 'l1', cwd: 'C:\\x\\api', name: 'api', seed: 0, agents: ['ag1'] }], agents: [a] } as unknown as Snapshot);
const NOW = 10_000_000;

test('buildScene: la carpeta de un agente en espera que tocó algo hace poco sigue viva (Solo lo vivo no la oculta)', () => {
  const s = buildScene(mem, snap(agent('waiting')), [{ agentId: 'ag1', action: 'read', path: 'C:/h/memory/a.md', at: NOW - 1000 }], NOW);
  const folder = s.nodes.find((n) => n.kind === 'folder')!;
  const ag = s.nodes.find((n) => n.kind === 'agent')!;
  assert.equal(ag.live, true);
  assert.equal(folder.live, true);
  assert.equal(s.nodes.find((n) => n.id === 'acc|C--x-api|a.md')!.live, true);
  assert.deepEqual(s.touches.map((t) => t.to), ['acc|C--x-api|a.md']);
});

test('buildScene: sin agentes vivos ni toques, la carpeta queda apagada y el agente en gris', () => {
  const s = buildScene(mem, snap(agent('waiting')), [], NOW);
  assert.equal(s.nodes.find((n) => n.kind === 'folder')!.live, false);
  assert.equal(s.nodes.find((n) => n.kind === 'agent')!.idle, true);
});

test('layoutKey: un toque o un archivo suelto no cambian la clave; un agente nuevo sí', () => {
  const quiet = buildScene(mem, snap(agent('waiting')), [], NOW);
  const busy = buildScene(mem, snap(agent('working')), [{ agentId: 'ag1', action: 'edit', path: 'C:/x/api/src/main.ts', at: NOW - 500 }], NOW);
  assert.ok(busy.nodes.some((n) => n.kind === 'file'));
  assert.equal(layoutKey(busy.nodes), layoutKey(quiet.nodes));
  const none = buildScene(mem, null, [], NOW);
  assert.notEqual(layoutKey(none.nodes), layoutKey(quiet.nodes));
});
