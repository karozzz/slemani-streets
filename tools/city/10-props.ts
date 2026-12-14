import { GroundClass } from '../../src/engine/streaming/ChunkFormat.ts';
import { CHUNK_SIZE } from './00-config.ts';
import type { Features } from './04-normalize.ts';
import type { Ground, GroundRaster } from './05-terrain.ts';
import { buildOccupancy } from './08-infill.ts';
import { hash32, type Rect, type XZ } from './lib/geom.ts';

/** Step 10 — street furniture & vegetation instances (street lamps along arterials, trees in parks and on streets). */

export interface PropInstance {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
  readonly variant: number;
}

export interface PropChunks {
  readonly lamps: Map<string, PropInstance[]>;
  readonly trees: Map<string, PropInstance[]>;
}

const LAMP_ROADS = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
const TREE_ROADS = new Set(['primary', 'secondary', 'tertiary', 'residential']);
const SIDEWALK: Record<string, number> = { trunk: 3, primary: 3, secondary: 3, tertiary: 2.5, residential: 1.8 };
const MAX_TREES_PER_CHUNK = 260;
const MAX_PROPS_PER_CHUNK = 1200;

function push(map: Map<string, PropInstance[]>, p: PropInstance, keep: (cx: number, cz: number) => boolean): void {
  const cx = Math.floor(p.x / CHUNK_SIZE);
  const cz = Math.floor(p.z / CHUNK_SIZE);
  if (!keep(cx, cz)) return;
  const key = `${cx}_${cz}`;
  const list = map.get(key) ?? [];
  if (list.length >= MAX_PROPS_PER_CHUNK) return;
  list.push(p);
  map.set(key, list);
}

export function buildProps(
  features: Features,
  ground: Ground,
  raster: GroundRaster,
  bounds: Rect,
  keep: (cx: number, cz: number) => boolean,
  log: (m: string) => void,
): PropChunks {
  const lamps = new Map<string, PropInstance[]>();
  const trees = new Map<string, PropInstance[]>();
  const occ = buildOccupancy(features, bounds, false);
  let lampCount = 0;
  let streetTrees = 0;
  let parkTrees = 0;

  for (const road of features.roads) {
    if (road.subclass !== null || road.tunnel) continue;
    const doLamps = LAMP_ROADS.has(road.cls);
    const doTrees = TREE_ROADS.has(road.cls);
    if (!doLamps && !doTrees) continue;
    let rnd = hash32(`p_${road.id}`);
    const next = (): number => {
      rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0;
      return rnd / 4294967296;
    };
    const sw = SIDEWALK[road.cls] ?? 1.5;
    let carry = 0;
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i] as XZ;
      const b = road.points[i + 1] as XZ;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1) continue;
      const tx = (b[0] - a[0]) / len;
      const tz = (b[1] - a[1]) / len;
      let s = carry;
      const step = doLamps ? 30 : 14;
      while (s < len) {
        for (const side of [1, -1]) {
          const nx = -tz * side;
          const nz = tx * side;
          if (doLamps && (i > 0 || s > 10) && (i < road.points.length - 2 || s < len - 10)) {
            const off = road.width / 2 + 0.45;
            const x = a[0] + tx * s + nx * off;
            const z = a[1] + tz * s + nz * off;
            push(lamps, { x, y: ground.height(x, z) + 0.25, z, yaw: Math.atan2(-nx, -nz), scale: 1, variant: 0 }, keep);
            lampCount++;
          }
          if (doTrees && next() < (road.cls === 'residential' ? 0.18 : 0.35)) {
            const off = road.width / 2 + sw + 1.8;
            const x = a[0] + tx * (s + 6) + nx * off;
            const z = a[1] + tz * (s + 6) + nz * off;
            if (occ.isFreeAt(x, z)) {
              push(
                trees,
                {
                  x,
                  y: ground.height(x, z),
                  z,
                  yaw: next() * 6.28,
                  scale: 0.7 + next() * 0.5,
                  variant: Math.floor(next() * 3),
                },
                keep,
              );
              streetTrees++;
            }
          }
        }
        s += step;
      }
      carry = s - len;
    }
  }

  // Park / woodland trees from the ground-class raster (grass ≈ every 10 m, trees ≈ every 6 m, jittered).
  const r = raster;
  for (const [cls, spacing, chance] of [
    [GroundClass.grass, 10, 0.6],
    [GroundClass.trees, 6, 0.8],
  ] as const) {
    const step = Math.max(1, Math.round(spacing / r.cell));
    let rnd = hash32(`trees_${cls}`);
    const next = (): number => {
      rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0;
      return rnd / 4294967296;
    };
    for (let row = 0; row < r.rows; row += step) {
      for (let col = 0; col < r.cols; col += step) {
        if (r.classes[row * r.cols + col] !== cls || next() > chance) continue;
        const px = r.x0 + (col + (next() - 0.5) * step * 0.8) * r.cell;
        const pz = r.z0 + (row + (next() - 0.5) * step * 0.8) * r.cell;
        if (!occ.isFreeAt(px, pz)) continue;
        const key = `${Math.floor(px / CHUNK_SIZE)}_${Math.floor(pz / CHUNK_SIZE)}`;
        if ((trees.get(key)?.length ?? 0) >= MAX_TREES_PER_CHUNK) continue;
        push(
          trees,
          {
            x: px,
            y: ground.height(px, pz),
            z: pz,
            yaw: next() * 6.28,
            scale: 0.8 + next() * 0.7,
            variant: Math.floor(next() * 3),
          },
          keep,
        );
        parkTrees++;
      }
    }
  }
  log(`10 props: ${lampCount} street lamps, ${streetTrees} street trees, ${parkTrees} park trees`);
  return { lamps, trees };
}
