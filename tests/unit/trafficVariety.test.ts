import { describe, expect, it } from 'vitest';
import { Mesh, type BufferGeometry, type Object3D } from 'three/webgpu';
import { TRAFFIC_MIX, TRAFFIC_PAINTS, pickTrafficPaint } from '../../src/content/traffic';
import { VEHICLES } from '../../src/content/vehicles';
import { TRAFFIC_MODEL_IDS, createTrafficVehicleGeometry } from '../../src/game/factories/createTrafficVehicleGeometry';
import { createVehicleMesh } from '../../src/game/factories/createVehicleMesh';

/** Triangle budgets: an instanced traffic shell, and a full player car (body, interior, wheels). */
const TRAFFIC_TRIS = 1200;
const PLAYER_TRIS = 12000;

function triangles(g: BufferGeometry): number {
  return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
}

function totalTriangles(o: Object3D): number {
  let n = 0;
  o.traverse((c) => {
    if (c instanceof Mesh) n += triangles(c.geometry);
  });
  return n;
}

/** Deterministic LCG so the sampled shares never flake. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe('traffic variety', () => {
  it('paints mostly white, silver and black, and every paint turns up', () => {
    const rnd = seeded(7);
    const counts = new Map<string, number>();
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const key = pickTrafficPaint(rnd).join();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const share = (c: readonly number[]): number => (counts.get(c.join()) ?? 0) / n;
    const [white, , silver, black] = TRAFFIC_PAINTS.map((p) => p.color);
    if (!white || !silver || !black) throw new Error('palette lost its first entries');
    expect(share(white)).toBeGreaterThan(0.25);
    expect(share(white) + share(silver) + share(black)).toBeGreaterThan(0.55);
    for (const p of TRAFFIC_PAINTS) expect(share(p.color)).toBeGreaterThan(0);
  });

  it('mixes every body type, sedans first, with a taxi share', () => {
    const total = TRAFFIC_MIX.reduce((n, m) => n + m.weight, 0);
    const of = (pred: (m: (typeof TRAFFIC_MIX)[number]) => boolean): number =>
      TRAFFIC_MIX.filter(pred).reduce((n, m) => n + m.weight, 0) / total;
    for (const id of TRAFFIC_MODEL_IDS) expect(of((m) => m.model === id)).toBeGreaterThan(0.04);
    expect(of((m) => m.model === 'sedan')).toBeGreaterThan(0.35);
    expect(of((m) => m.taxi)).toBeGreaterThan(0.08);
    expect(of((m) => m.taxi)).toBeLessThan(0.2);
  });

  it.each(TRAFFIC_MODEL_IDS)('%s traffic shell stays under the triangle budget', (id) => {
    expect(triangles(createTrafficVehicleGeometry(id, { taxi: true }))).toBeLessThanOrEqual(TRAFFIC_TRIS);
  });

  it.each(VEHICLES.map((v) => v.id))('%s player car stays under the triangle budget', (id) => {
    const cls = VEHICLES.find((v) => v.id === id);
    if (!cls?.liveries[0]) throw new Error(id);
    const v = createVehicleMesh(cls, cls.liveries[0]);
    expect(totalTriangles(v.root)).toBeLessThanOrEqual(PLAYER_TRIS);
  });
});
