import { describe, expect, it } from 'vitest';
import { SIGNAL_HEADS, TRAFFIC } from '../../src/content/traffic';
import { NavWorld } from '../../src/engine/nav/NavWorld';
import { packColor } from '../../src/engine/render/InstanceBatch';
import { signalLamp } from '../../src/game/systems/signals';
import { lampColors, signalHeadPlacements } from '../../src/game/world/SignalHeads';

/** A + crossroads at node 1 (origin) with 50 m arms to nodes 2 (+x), 3 (-x), 4 (+z), 5 (-z); 3 is one-way outbound. */
function crossroads(): NavWorld {
  const arms: Array<[number, number, number, number]> = [
    [2, 50, 0, 0],
    [3, -50, 0, 1],
    [4, 0, 50, 0],
    [5, 0, -50, 0],
  ];
  const points: number[] = [];
  const edges = arms.map(([b, x, z, oneway], k) => {
    points.push(0, 0, 0, x, 0, z);
    return { a: 1, b, pointStart: k * 2, pointCount: 2, flags: oneway, cls: 3, lanes: 1, width: 8, speedKmh: 40 };
  });
  const world = new NavWorld();
  world.add('k', { originX: 0, originZ: 0, points: Float32Array.from(points), edges, walks: [], signals: [1] });
  return world;
}

describe('signal heads', () => {
  it('puts one head per approach, right of the incoming lane, facing the cars', () => {
    const heads = signalHeadPlacements(crossroads());
    // Node 3's arm is one-way away from the junction (flag 1 = a→b): no cars approach on it.
    expect(heads).toHaveLength(3);
    const S = SIGNAL_HEADS;
    const side = 4 + S.kerb;
    const east = heads.find((h) => h.x > 1);
    // Cars come in from +x heading -x (west, with -z north); their right is -z. The head's front (-Z local) must
    // point back at them (+x).
    expect(east?.x).toBeCloseTo(S.setback);
    expect(east?.z).toBeCloseTo(-side);
    const yaw = east?.yaw ?? 0;
    expect(-Math.sin(yaw)).toBeCloseTo(1);
    expect(-Math.cos(yaw)).toBeCloseTo(0);
    const north = heads.find((h) => h.z > S.setback - 0.5);
    // From +z heading -z (north): right is +x.
    expect(north?.x).toBeCloseTo(side);
    expect(-Math.cos(north?.yaw ?? 0)).toBeCloseTo(1);
    // Along-x approaches are one phase, along-z the other.
    expect(east?.group).not.toBe(north?.group);
    expect(heads.find((h) => h.x < -1)?.group).toBe(north?.group);
  });

  it('lights exactly the lamp of the live phase', () => {
    const S = TRAFFIC.signals;
    const phase = S.green + S.amber + S.allRed;
    const node = 0; // zero start offset
    expect(signalLamp(0.5, node, 0)).toBe('green');
    expect(signalLamp(0.5, node, 1)).toBe('red');
    expect(signalLamp(S.green + 0.5, node, 0)).toBe('amber');
    expect(signalLamp(S.green + S.amber + 0.5 * S.allRed, node, 0)).toBe('red');
    expect(signalLamp(phase + 0.5, node, 1)).toBe('green');
    expect(signalLamp(phase + 0.5, node, 0)).toBe('red');
    const L = SIGNAL_HEADS.lamps;
    const d = SIGNAL_HEADS.dim;
    const dim = (c: readonly [number, number, number]): number => packColor(c[0] * d, c[1] * d, c[2] * d);
    expect(lampColors('green')).toEqual([dim(L.red), dim(L.amber), packColor(...L.green)]);
    expect(lampColors('red')).toEqual([packColor(...L.red), dim(L.amber), dim(L.green)]);
    expect(lampColors('amber')).toEqual([dim(L.red), packColor(...L.amber), dim(L.green)]);
  });
});
