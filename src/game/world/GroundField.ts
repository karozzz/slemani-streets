import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGFormat, Vector2 } from 'three/webgpu';
import { texture, uniform } from 'three/tsl';
import { GRIME } from '../../content/surfaceTextures';

/** Height sampler of the static world: the floor, wall top or roof under (x, z), or null off the colliders. */
export type HeightAt = (x: number, z: number) => number | null;

/**
 * Turns a grid of top-down hit heights (n × n, row-major, x fastest) into the two channels the grime shader reads:
 * R = the floor level around each cell (minimum over `reach` cells, so a wall cell takes the alley floor beside it),
 * G = how much higher the tallest thing within `reach` cells stands above this cell (0..1 over `wallHeight` m: a
 * floor cell next to a wall reads 1, an open square 0). Pure, for the unit test.
 */
export function groundChannels(h: Float32Array, n: number, reach: number, wallHeight: number): Float32Array {
  const out = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const own = h[j * n + i] ?? 0;
      let lo = own;
      let hi = own;
      for (let dj = -reach; dj <= reach; dj++) {
        const jj = Math.min(n - 1, Math.max(0, j + dj));
        for (let di = -reach; di <= reach; di++) {
          const v = h[jj * n + Math.min(n - 1, Math.max(0, i + di))] ?? own;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      out[(j * n + i) * 2] = lo;
      out[(j * n + i) * 2 + 1] = Math.min(1, (hi - own) / wallHeight);
    }
  }
  return out;
}

/**
 * World-space ground field for the grime of ADR-045: a window of `GRIME.cells`² cells around the player, filled by
 * downward ray casts a slice per frame and re-centred when the player has walked a quarter of it. No UVs and no baked
 * data, so it works on any collider: landmarks, baked buildings, terrain.
 */
class GroundField {
  readonly size = GRIME.cells * GRIME.cell;
  /** World x/z of the window's min corner, as the shader reads it. */
  readonly origin = uniform(new Vector2(-1e6, -1e6));
  private readonly data = new Uint16Array(GRIME.cells * GRIME.cells * 2);
  readonly texture = new DataTexture(this.data, GRIME.cells, GRIME.cells, RGFormat, HalfFloatType);
  readonly node = texture(this.texture);
  private readonly heights = new Float32Array(GRIME.cells * GRIME.cells);
  private next: { x0: number; z0: number; i: number } | null = null;
  private centre: { x: number; z: number } | null = null;

  constructor() {
    this.texture.magFilter = LinearFilter;
    this.texture.minFilter = LinearFilter;
  }

  /** Re-centres when needed and casts up to `GRIME.raysPerFrame` rays of the pending refill. */
  update(x: number, z: number, heightAt: HeightAt): void {
    const c = this.centre;
    if (this.next === null && (c === null || Math.hypot(x - c.x, z - c.z) > this.size / 4)) {
      this.centre = { x, z };
      this.next = { x0: x - this.size / 2, z0: z - this.size / 2, i: 0 };
    }
    const job = this.next;
    if (job === null) return;
    const n = GRIME.cells;
    const end = Math.min(n * n, job.i + GRIME.raysPerFrame);
    const stop = performance.now() + GRIME.rayBudgetMs;
    const first = job.i;
    for (; job.i < end; job.i++) {
      // Every 64 rays of this frame (so each frame still makes progress): the clock costs more than a ray.
      if (job.i > first && (job.i - first) % 64 === 0 && performance.now() > stop) break;
      const gx = job.x0 + ((job.i % n) + 0.5) * GRIME.cell;
      const gz = job.z0 + (Math.floor(job.i / n) + 0.5) * GRIME.cell;
      this.heights[job.i] = heightAt(gx, gz) ?? -1000;
    }
    if (job.i < n * n) return;
    const ch = groundChannels(this.heights, n, GRIME.reach, GRIME.wallHeight);
    for (let k = 0; k < ch.length; k++) this.data[k] = DataUtils.toHalfFloat(ch[k] ?? 0);
    this.texture.needsUpdate = true;
    this.origin.value.set(job.x0, job.z0);
    this.next = null;
  }
}

/** The one field the textured materials sample (module state, like the night uniforms). */
export const groundField = new GroundField();
