/**
 * Pure helpers for the grass tufts: a toroidal slot grid that follows the camera (each world cell keeps the same
 * slot while it stays in the window, so moving only re-scatters the cells that enter), deterministic jitter, and the
 * keep-out raster for roads, sidewalks and buildings. Unit-tested.
 */
import { hash2i } from './terrainTint';

/** Euclidean modulo. */
export function wrap(i: number, size: number): number {
  return ((i % size) + size) % size;
}

/** First cell index of a window of `size` cells (of `cell` metres) centred on `centre`. */
export function windowStart(centre: number, size: number, cell: number): number {
  return Math.floor(centre / cell - size / 2);
}

/** World cell held by slot `slot` when the window starts at cell `start`. */
export function cellForSlot(slot: number, start: number, size: number): number {
  return start + wrap(slot - start, size);
}

/** Jitter of one tuft: position inside its cell and a per-tuft random number, all in [0, 1). */
export interface TuftJitter {
  u: number;
  v: number;
  r: number;
}

/** Deterministic jitter for world cell (i, j), written into `out` (no allocation per tuft). */
export function tuftJitter(i: number, j: number, out: TuftJitter): TuftJitter {
  out.u = hash2i(i, j);
  out.v = hash2i(j + 7919, i - 104729);
  out.r = hash2i(i * 3 + 11, j * 5 - 17);
  return out;
}

/** Window-relative cell indices (row * size + column) ordered from the window centre outwards. */
export function radialOrder(size: number): Uint32Array {
  const c = (size - 1) / 2;
  const cells = Array.from({ length: size * size }, (_, k) => k);
  const d = (k: number): number => ((k % size) - c) ** 2 + (Math.floor(k / size) - c) ** 2;
  cells.sort((a, b) => d(a) - d(b) || a - b);
  return Uint32Array.from(cells);
}

/**
 * Marks every raster cell (of `cell` m, `size` cells per side, first cell at x0, z0) whose centre lies inside an
 * x/z-projected triangle. `xz` holds x, z pairs per vertex; degenerate (vertical) triangles mark nothing.
 */
export function rasterizeTriangles(
  xz: Float32Array,
  index: ArrayLike<number>,
  x0: number,
  z0: number,
  size: number,
  cell: number,
  out: Uint8Array,
): void {
  for (let t = 0; t + 2 < index.length; t += 3) {
    const a = (index[t] ?? 0) * 2;
    const b = (index[t + 1] ?? 0) * 2;
    const c = (index[t + 2] ?? 0) * 2;
    const ax = xz[a] ?? 0;
    const az = xz[a + 1] ?? 0;
    const bx = xz[b] ?? 0;
    const bz = xz[b + 1] ?? 0;
    const cx = xz[c] ?? 0;
    const cz = xz[c + 1] ?? 0;
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (Math.abs(area) < 1e-4) continue;
    const s = area > 0 ? 1 : -1;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / cell));
    const i1 = Math.min(size - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / cell));
    const j1 = Math.min(size - 1, Math.floor((Math.max(az, bz, cz) - z0) / cell));
    for (let j = j0; j <= j1; j++) {
      const pz = z0 + (j + 0.5) * cell;
      for (let i = i0; i <= i1; i++) {
        const px = x0 + (i + 0.5) * cell;
        const e0 = ((bx - ax) * (pz - az) - (bz - az) * (px - ax)) * s;
        const e1 = ((cx - bx) * (pz - bz) - (cz - bz) * (px - bx)) * s;
        const e2 = ((ax - cx) * (pz - cz) - (az - cz) * (px - cx)) * s;
        if (e0 >= 0 && e1 >= 0 && e2 >= 0) out[j * size + i] = 1;
      }
    }
  }
}

/** Grows the marked cells of a square raster by one cell (8-neighbourhood), so tufts keep clear of edges. */
export function dilate(mask: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      if (!mask[j * size + i]) continue;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj >= size) continue;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          if (ii >= 0 && ii < size) out[jj * size + ii] = 1;
        }
      }
    }
  }
  return out;
}
