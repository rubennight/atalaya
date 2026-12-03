import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectTabs } from '../client/src/ui/projects.ts';
import type { AgentInfo, LocationInfo } from '../shared/types.ts';

const loc = (id: string, cwd: string, name: string): LocationInfo => ({ id, cwd, name, seed: 0, agents: [] });
const agent = (id: string, location: string, status: AgentInfo['status']): AgentInfo => ({
  id, sessionId: id, account: 'a', pid: 1, cwd: '', location, name: id, seed: 0, status, updatedAt: 0,
});

test('cuenta agentes por proyecto, los que esperan y los que trabajan', () => {
  const tabs = projectTabs(
    [loc('L1', 'C:\\dev\\sif', 'sif'), loc('L2', 'C:\\dev\\atalaya', 'atalaya')],
    [agent('a', 'L1', 'working'), agent('b', 'L1', 'waiting'), agent('c', 'L1', 'idle'), agent('d', 'L2', 'idle')],
  );
  assert.deepEqual(tabs.map((t) => [t.id, t.label, t.count, t.waiting, t.working]), [
    ['L1', 'sif', 3, 1, 1],
    ['L2', 'atalaya', 1, 0, 0],
  ]);
});

test('nombres repetidos se distinguen con la carpeta padre', () => {
  const tabs = projectTabs([loc('L1', 'C:\\dev\\sefin\\sif', 'sif'), loc('L2', 'D:\\copias\\sif\\', 'sif')], []);
  assert.deepEqual(tabs.map((t) => t.label), ['sif · sefin', 'sif · copias']);
});

test('si el padre también coincide, sube otro nivel', () => {
  const tabs = projectTabs([loc('L1', '/a/x/repo/sif', 'sif'), loc('L2', '/b/y/repo/sif', 'sif')], []);
  assert.deepEqual(tabs.map((t) => t.label), ['sif · x/repo', 'sif · y/repo']);
});

test('sin proyectos no hay pestañas', () => {
  assert.deepEqual(projectTabs([], []), []);
});
