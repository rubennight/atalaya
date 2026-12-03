// Pestañas de proyectos: qué se muestra en cada una. Función pura (sin DOM) para poder probarla.
import type { AgentInfo, LocationInfo } from '../../../shared/types.ts';

export interface ProjectTab {
  id: string;
  /** Nombre visible; si dos proyectos se llaman igual (p. ej. dos carpetas «sif») se añade la carpeta padre. */
  label: string;
  cwd: string;
  count: number;
  /** Cuántos agentes de este proyecto esperan una respuesta tuya. */
  waiting: number;
  working: number;
}

/** Trozos de una ruta, sin barras finales; sirve igual para rutas de Windows y POSIX. */
const parts = (cwd: string): string[] => cwd.split(/[\\/]+/).filter(Boolean);

/**
 * Una pestaña por proyecto, en el mismo orden que llegan del servidor. Los nombres repetidos se distinguen con tantas
 * carpetas padre como haga falta (mínimo una), porque con el nombre solo no sabrías cuál es cuál.
 */
export function projectTabs(locations: LocationInfo[], agents: AgentInfo[]): ProjectTab[] {
  const labels = new Map<string, string>();
  const byName = new Map<string, LocationInfo[]>();
  for (const l of locations) {
    const k = l.name.toLowerCase();
    byName.set(k, [...(byName.get(k) ?? []), l]);
  }
  for (const group of byName.values()) {
    if (group.length === 1) {
      labels.set(group[0].id, group[0].name);
      continue;
    }
    const split = group.map((l) => parts(l.cwd));
    const max = Math.max(...split.map((p) => p.length));
    let depth = 1;
    // Se sube de nivel hasta que los padres dejan de coincidir (o se acaba la ruta).
    while (depth < max - 1) {
      const tails = split.map((p) => p.slice(Math.max(0, p.length - 1 - depth), -1).join('/').toLowerCase());
      if (new Set(tails).size === tails.length) break;
      depth++;
    }
    group.forEach((l, i) => {
      const parent = split[i].slice(Math.max(0, split[i].length - 1 - depth), -1).join('/');
      labels.set(l.id, parent ? `${l.name} · ${parent}` : l.name);
    });
  }
  return locations.map((l) => {
    const here = agents.filter((a) => a.location === l.id);
    return {
      id: l.id,
      label: labels.get(l.id) ?? l.name,
      cwd: l.cwd,
      count: here.length,
      waiting: here.filter((a) => a.status === 'waiting').length,
      working: here.filter((a) => a.status === 'working').length,
    };
  });
}
