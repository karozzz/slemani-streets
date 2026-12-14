import { describe, expect, it } from 'vitest';
import { BoxGeometry, MeshBasicMaterial, type InstancedBufferAttribute } from 'three/webgpu';
import { PointList } from '../../src/engine/core/PointGrid';
import { NavWorld } from '../../src/engine/nav/NavWorld';
import { InstanceBatch } from '../../src/engine/render/InstanceBatch';
import { WalkerCrowd } from '../../src/game/systems/WalkerCrowd';
import type { CrowdBatch } from '../../src/game/world/LodBatch';
import { CROWD_LOD, CrowdLodSchema } from '../../src/content/pedestrians';
import { LodBatch, type LodRules } from '../../src/game/world/LodBatch';
import { createPedestrianGeometry } from '../../src/game/factories/createPedestrianGeometry';
import { createPedestrianLowGeometry } from '../../src/game/factories/createPedestrianLowGeometry';
import { OUTFITS } from '../../src/content/pedestrians';

const RULES: LodRules = { near: 20, hysteresis: 3, castShadowNear: true };

function make(capacity: number, rules: LodRules = RULES): LodBatch {
  return new LodBatch(new BoxGeometry(), new BoxGeometry(), new MeshBasicMaterial(), capacity, rules);
}

const col = (n: number): number[] => [n, n + 1, n + 2, n + 3, n + 4, n + 5, n + 6, n + 7];

function colorsOf(b: LodBatch, slot: number, id = slot): number[] {
  const batch = b.isNear(slot) ? b.nearBatch : b.farBatch;
  const at = indexOf(b, slot, id);
  return [...batch.colA.array.slice(at * 4, at * 4 + 4), ...batch.colB.array.slice(at * 4, at * 4 + 4)];
}

/** Reads the internal index back from the position written by `set` (x encodes the slot). */
function indexOf(b: LodBatch, slot: number, id = slot): number {
  const batch = b.isNear(slot) ? b.nearBatch : b.farBatch;
  for (let i = 0; i < batch.count; i++) if (batch.transform.getW(i) === id) return i;
  return -1;
}

describe('LodBatch selection', () => {
  it('uses the near mesh inside the radius and the far mesh outside, with hysteresis', () => {
    const b = make(4);
    b.setViewer(0, 0);
    const s = b.add(col(0));
    b.set(s, 30, 0, 0, s, 1, 0, 0, 0);
    expect(b.isNear(s)).toBe(false);
    b.set(s, 19, 0, 0, s, 1, 0, 0, 0);
    expect(b.isNear(s)).toBe(true);
    b.set(s, 22, 0, 0, s, 1, 0, 0, 0);
    expect(b.isNear(s)).toBe(true);
    b.set(s, 24, 0, 0, s, 1, 0, 0, 0);
    expect(b.isNear(s)).toBe(false);
    b.set(s, 21, 0, 0, s, 1, 0, 0, 0);
    expect(b.isNear(s)).toBe(false);
    expect(b.nearBatch.count + b.farBatch.count).toBe(1);
  });

  it('measures from the viewer on the ground plane', () => {
    const b = make(2);
    b.setViewer(100, -50);
    const s = b.add(col(0));
    b.set(s, 105, 99, -50, s, 1, 0, 0, 0);
    expect(b.isNear(s)).toBe(true);
  });

  it('never uses the near mesh when near is 0 (low tier)', () => {
    const b = make(4, { near: 0, hysteresis: 3, castShadowNear: false });
    b.setViewer(0, 0);
    const s = b.add(col(0));
    b.set(s, 0, 0, 0, s, 1, 0, 0, 0);
    expect(b.isNear(s)).toBe(false);
    expect(b.nearBatch.count).toBe(0);
    expect(b.nearBatch.mesh.castShadow).toBe(false);
  });

  it('only the near mesh casts shadows, and the rule can change', () => {
    const b = make(2);
    expect(b.nearBatch.mesh.castShadow).toBe(true);
    expect(b.farBatch.mesh.castShadow).toBe(false);
    b.setRules({ near: 0, hysteresis: 0, castShadowNear: false });
    expect(b.nearBatch.mesh.castShadow).toBe(false);
  });

  it('keeps slots stable and colours intact across near/far moves', () => {
    const b = make(8);
    b.setViewer(0, 0);
    const slots = [0, 1, 2, 3].map((n) => b.add(col(n * 10)));
    expect(slots).toEqual([0, 1, 2, 3]);
    for (const s of slots) b.set(s, 50, 0, 0, s, 1, 0, 0, 0);
    b.set(1, 5, 0, 0, 1, 1, 0, 0, 0);
    b.set(2, 5, 0, 0, 2, 1, 0, 0, 0);
    b.set(1, 50, 0, 0, 1, 1, 0, 0, 0);
    b.set(0, 5, 0, 0, 0, 1, 0, 0, 0);
    for (const s of slots) expect(colorsOf(b, s)).toEqual(col(s * 10));
    expect(b.isNear(0)).toBe(true);
    expect(b.isNear(1)).toBe(false);
    expect(b.isNear(2)).toBe(true);
    expect(b.count).toBe(4);
  });
});

describe('LodBatch bookkeeping', () => {
  it('stays consistent through thousands of random add / remove / set steps', () => {
    const b = make(64);
    let seed = 12345;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    b.setViewer(0, 0);
    // Model: slot -> { id, x }, with the id also written to the colour words and the yaw channel.
    const model: Array<{ id: number; x: number }> = [];
    let nextId = 1;
    for (let step = 0; step < 6000; step++) {
      const r = rnd();
      if (r < 0.3 && !b.full) {
        const id = nextId++;
        const slot = b.add(col(id));
        expect(slot).toBe(model.length);
        model.push({ id, x: rnd() * 60 });
        b.set(slot, model[slot]?.x ?? 0, 0, 0, id, 1, 0, 0, 0);
      } else if (r < 0.5 && model.length > 0) {
        const i = Math.floor(rnd() * model.length);
        const moved = b.swapRemove(i);
        const last = model.length - 1;
        expect(moved).toBe(i !== last ? last : -1);
        const tail = model.pop();
        if (i !== last && tail) model[i] = tail;
      } else if (model.length > 0) {
        const i = Math.floor(rnd() * model.length);
        const m = model[i];
        if (!m) continue;
        m.x = rnd() * 60;
        b.set(i, m.x, 0, 0, m.id, 1, 0, 0, 0);
      }
      expect(b.count).toBe(model.length);
      expect(b.nearBatch.count + b.farBatch.count).toBe(model.length);
      if (step % 50 === 0) {
        for (let i = 0; i < model.length; i++) {
          const m = model[i];
          if (!m) continue;
          expect(colorsOf(b, i, m.id)).toEqual(col(m.id));
          const batch = b.isNear(i) ? b.nearBatch : b.farBatch;
          const at = indexOf(b, i, m.id);
          expect(at).toBeGreaterThanOrEqual(0);
          expect(batch.transform.getW(at)).toBe(m.id);
        }
      }
    }
  });

  it('reports full at capacity and returns -1', () => {
    const b = make(2);
    expect(b.add(col(0))).toBe(0);
    expect(b.add(col(1))).toBe(1);
    expect(b.full).toBe(true);
    expect(b.add(col(2))).toBe(-1);
    expect(b.swapRemove(5)).toBe(-1);
  });
});

describe('crowd LOD content and geometry', () => {
  it('validates the tier table', () => {
    expect(CrowdLodSchema.safeParse(CROWD_LOD).success).toBe(true);
    expect(CrowdLodSchema.safeParse({ ...CROWD_LOD, hysteresis: -1 }).success).toBe(false);
    expect(CROWD_LOD.low.near).toBe(0);
    expect(CROWD_LOD.low.castShadowNear).toBe(false);
    expect(CROWD_LOD.medium.near).toBeLessThanOrEqual(CROWD_LOD.high.near);
  });

  it('the cheap pedestrian has fewer triangles and the same rig attributes for every outfit', () => {
    for (const o of OUTFITS) {
      const full = createPedestrianGeometry(o.id);
      const low = createPedestrianLowGeometry(o.id);
      const tris = (g: typeof full): number => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
      expect(tris(low)).toBeLessThan(tris(full));
      for (const name of ['position', 'part', 'rig']) {
        expect(low.getAttribute(name)).toBeDefined();
        expect(low.getAttribute(name).itemSize).toBe(full.getAttribute(name).itemSize);
      }
    }
  });

  it('the child is rescaled shorter than an adult', () => {
    const child = createPedestrianLowGeometry('k_child');
    const adult = createPedestrianLowGeometry('m_modern_casual');
    child.computeBoundingBox();
    adult.computeBoundingBox();
    expect(child.boundingBox?.max.y ?? 0).toBeLessThan((adult.boundingBox?.max.y ?? 0) * 0.8);
  });
});

/** Forwards every call to a `LodBatch` and to a plain `InstanceBatch` that serves as the reference copy. */
class TeeBatch implements CrowdBatch {
  constructor(
    readonly lod: LodBatch,
    readonly ref: InstanceBatch,
  ) {}
  get count(): number {
    return this.ref.count;
  }
  get full(): boolean {
    return this.ref.full;
  }
  add(colors: readonly number[]): number {
    const a = this.lod.add(colors);
    expect(this.ref.add(colors)).toBe(a);
    return a;
  }
  swapRemove(i: number): number {
    const a = this.lod.swapRemove(i);
    expect(this.ref.swapRemove(i)).toBe(a);
    return a;
  }
  set(...args: Parameters<CrowdBatch['set']>): void {
    this.lod.set(...args);
    this.ref.set(...args);
  }
  commit(): void {
    this.lod.commit();
    this.ref.commit();
  }
  dispose(): void {
    this.lod.dispose();
    this.ref.dispose();
  }
}

/** Every instance of `batches` as a sorted list of its 16 per-instance floats (transform, params, colours). */
function instances(batches: readonly InstanceBatch[]): string[] {
  const out: string[] = [];
  for (const b of batches) {
    const attrs: InstancedBufferAttribute[] = [b.transform, b.params, b.colA, b.colB];
    for (let i = 0; i < b.count; i++) {
      out.push(attrs.map((a) => Array.from(a.array.slice(i * 4, i * 4 + 4)).join(',')).join('|'));
    }
  }
  return out.sort();
}

describe('LodBatch under a live crowd', () => {
  it('keeps every pose (sitting, falling, hands up) and colour of walkers moving near and far', () => {
    const nav = new NavWorld();
    nav.add('0_0', {
      originX: 0,
      originZ: 0,
      points: Float32Array.from([-80, 0, 0, 80, 0, 0, -80, 0, -8, 80, 0, -8]),
      edges: [{ a: 1, b: 2, pointStart: 2, pointCount: 2, cls: 2, lanes: 2, width: 8, speedKmh: 50 }],
      walks: [{ pointStart: 0, pointCount: 2, density: 255, kind: 0 }],
    });
    const geo = new BoxGeometry();
    const mat = new MeshBasicMaterial();
    const tee = new TeeBatch(new LodBatch(geo, geo, mat, 64, RULES), new InstanceBatch(geo, mat, 64));
    let c = 0;
    const crowd = new WalkerCrowd(
      nav,
      [
        {
          batch: tee,
          colors: () => col(++c * 10),
          speed: [1, 1.6],
          scale: [0.95, 1.05],
          stride: 1.4,
          idleChance: 0.6,
          lateral: 0.55,
          fleeSpeed: 3.2,
          height: 1.75,
          immune: false,
          health: 60,
          bodySeconds: 4,
          fall: 'back',
          canSit: true,
        },
      ],
      {
        spawnMin: 0,
        spawnMax: 1e6,
        despawn: 1e6,
        pickKind: () => 0,
        groupChance: 0,
        stools: new InstanceBatch(geo, mat, 16),
      },
      3,
    );
    crowd.target = 40;
    const seen = { near: 0, far: 0, sit: 0, up: 0, down: 0 };
    for (let step = 0; step < 30 * 60; step++) {
      // The viewer sweeps along the avenue so walkers keep crossing the LOD radius.
      tee.lod.setViewer(Math.sin(step / 90) * 70, 0);
      crowd.update(1 / 30, 0, 0, new PointList());
      if (step % 45 === 7 && crowd.count > 0) {
        const at = crowd.standingAt(step % crowd.count);
        if (at) crowd.threaten(step % crowd.count, at.x + 5, at.z + 2, 1);
      }
      if (step % 140 === 70) crowd.damage(step % Math.max(1, crowd.count), 1000, 0, 5);
      expect(instances([tee.lod.nearBatch, tee.lod.farBatch])).toEqual(instances([tee.ref]));
      seen.near += tee.lod.nearBatch.count;
      seen.far += tee.lod.farBatch.count;
      seen.sit += crowd.seatedCount;
      seen.down += crowd.downCount;
      for (let i = 0; i < crowd.count; i++) if (crowd.handsUp(i)) seen.up++;
    }
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(0);
  });
});
