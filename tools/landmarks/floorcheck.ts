import { Ray, Vector3, DoubleSide } from 'three';
import { LANDMARK_OVERRIDES } from '../../src/content/landmarkModels.ts';
import { Physics } from '../../src/engine/physics/Physics.ts';
import { loadTerrain, placed } from './walkcheck.ts';
import { worldToBlender } from './audit.ts';

/**
 * Collider vs drawn floor over a grid on a landmark's footprint: topmost collider surface (or terrain) against the
 * topmost drawn surface (or terrain), straight down. A walker stands on the first, the player sees the second.
 *
 *     FLOOR="<id> [<id> …] [STEP=6]" npx vitest run tests/unit/floorcheck.run.test.ts
 */
export async function main(ids: readonly string[], step: number): Promise<void> {
  for (const id of ids) {
    const o = LANDMARK_OVERRIDES.find((l) => l.id === id);
    if (!o?.asset) throw new Error(`no hand-made landmark ${id}`);
    const p = await placed(o);
    if (!p.colliderBvh) throw new Error(`${id} has no collider`);
    const b = p.box;
    const ground = loadTerrain(await Physics.create(), b.minX - 5, b.minZ - 5, b.maxX + 5, b.maxZ + 5);
    const ray = new Ray(new Vector3(), new Vector3(0, -1, 0));
    const top = (bvh: NonNullable<typeof p.colliderBvh>, x: number, z: number): number => {
      ray.origin.set(x, 500, z);
      const h = bvh.raycastFirst(ray, DoubleSide);
      return h ? 500 - h.distance : -Infinity;
    };
    const diffs: { x: number; z: number; d: number; draw: number; col: number; up: number }[] = [];
    for (let x = b.minX; x <= b.maxX; x += step)
      for (let z = b.minZ; z <= b.maxZ; z += step) {
        let g: number;
        try {
          g = ground(x, z);
        } catch {
          continue;
        }
        const col = top(p.colliderBvh, x, z);
        const draw = top(p.bvh, x, z);
        if (col === -Infinity && draw === -Infinity) continue;
        const c = Math.max(col, g);
        const d = Math.max(draw, g);
        diffs.push({ x, z, d: c - d, draw: d, col: c, up: d - g });
      }
    // beyond 1.5 m it is a wall, a tower or a roof against ground, not a floor offset
    const maxUp = Number(process.env.FLOOR_MAXUP ?? 1e9); // set to skip gate/tower roofs high above the ground
    const hi = diffs.filter((r) => r.d > 0.1 && r.d < 1.5 && r.up < maxUp);
    const lo = diffs.filter((r) => r.d < -0.1 && r.d > -1.5 && r.up < maxUp);
    console.log(`\n${id}: ${diffs.length} points, collider over drawn >0.1 m: ${hi.length}, under: ${lo.length}`);
    const hist = new Map<string, number>();
    for (const r of diffs) hist.set((Math.round(r.d * 5) / 5).toFixed(1), (hist.get((Math.round(r.d * 5) / 5).toFixed(1)) ?? 0) + 1);
    console.log('  histogram (0.2 m bins):', [...hist].sort((a, c) => +a[0] - +c[0]).map(([k, v]) => `${k}:${v}`).join(' '));
    for (const r of [...hi.sort((a, c) => c.d - a.d).slice(0, Number(process.env.FLOOR_LIST ?? 6)), ...lo.sort((a, c) => a.d - c.d).slice(0, 4)]) {
      const [bx, by] = worldToBlender(p.place, r.x, r.draw, r.z);
      console.log(`  world ${r.x.toFixed(0)}, ${r.z.toFixed(0)} blender ${bx.toFixed(0)}, ${by.toFixed(0)}  collider ${r.col.toFixed(2)} drawn ${r.draw.toFixed(2)}  diff ${r.d.toFixed(2)} (drawn ${r.up.toFixed(1)} m over terrain)`);
    }
  }
}
