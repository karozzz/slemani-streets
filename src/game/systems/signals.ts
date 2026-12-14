import { TRAFFIC } from '../../content/traffic';
import type { NavWorld } from '../../engine/nav/NavWorld';

export type SignalLamp = 'green' | 'amber' | 'red';

/**
 * Signal phase (0 or 1) of an approach heading (tinX, tinZ) into `node`: 0 runs along the main road there (the edge
 * of the highest class, ties broken by angle so every car agrees), 1 across it.
 */
export function signalGroup(nav: Pick<NavWorld, 'edges' | 'edgesAt'>, node: number, tinX: number, tinZ: number): 0 | 1 {
  let ref = 0;
  let refCls = Infinity;
  let refMod = Infinity;
  for (const id of nav.edgesAt(node)) {
    const e = nav.edges.get(id);
    if (!e) continue;
    const i = e.a === node ? 0 : e.lengths.length - 1;
    const j = e.a === node ? 1 : i - 1;
    const p = e.points;
    const a = Math.atan2((p[j * 3 + 2] ?? 0) - (p[i * 3 + 2] ?? 0), (p[j * 3] ?? 0) - (p[i * 3] ?? 0));
    const m = (a + Math.PI) % Math.PI;
    if (e.cls < refCls || (e.cls === refCls && m < refMod)) {
      ref = a;
      refCls = e.cls;
      refMod = m;
    }
  }
  return Math.abs(Math.cos(Math.atan2(tinZ, tinX) - ref)) >= Math.SQRT1_2 ? 0 : 1;
}

/**
 * Fixed-time plan at traffic-clock `clock`: phase 0 green, amber, all red, then phase 1 the same; each junction starts
 * at its own offset. The one source of truth for both the cars and the drawn signal heads.
 */
export function signalLamp(clock: number, node: number, group: number): SignalLamp {
  const S = TRAFFIC.signals;
  const phase = S.green + S.amber + S.allRed;
  const local = ((clock + ((node * 37) % 101) * 0.1) % (2 * phase)) - group * phase;
  if (local < 0 || local >= S.green + S.amber) return 'red';
  return local < S.green ? 'green' : 'amber';
}
