import { insideFootprint, type XZ } from '../geo/polygon';
import type { PropRecord } from './ChunkFormat';
import type { PropTree } from './treeSpecies';

/** An area (world x–z outline + margin) whose baked prop instances are left out whole (ADR-041). */
export interface PropClearing {
  readonly polygon: readonly XZ[];
  readonly margin: number;
}

/** The records whose base point (chunk origin `x0`, `z0` + offset) is outside every clearing. Pure; unit-tested. */
export function clearPropRecords(
  records: readonly PropRecord[],
  clearings: readonly PropClearing[],
  x0: number,
  z0: number,
): readonly PropRecord[] {
  if (clearings.length === 0) return records;
  return records.filter((r) => !clearings.some((c) => insideFootprint(x0 + r.x, z0 + r.z, c.polygon, c.margin)));
}

/** Float attributes of one prop library mesh (unit scale, origin at its base). */
export interface PropSource {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly color: Float32Array | null;
  readonly colorSize: number;
  readonly facade: Float32Array | null;
  readonly index: Uint32Array;
  /** Tree library entries: a species mesh, or a generic baked tree that is re-typed to a species at decode. */
  readonly tree?: PropTree;
}

export interface MergedProps {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  /** RGBA per vertex, or null when no library mesh has colours. */
  readonly color: Float32Array | null;
  readonly facade: Float32Array | null;
  readonly index: Uint32Array;
}

/**
 * Bakes prop instances (yaw + uniform scale + translation) into one vertex/index set. Pure; unit-tested.
 * Records whose type has no library mesh are skipped; returns null when nothing remains.
 */
export function mergePropInstances(
  library: ReadonlyArray<PropSource | null>,
  records: readonly PropRecord[],
  x0: number,
  z0: number,
): MergedProps | null {
  let verts = 0;
  let indices = 0;
  let hasColor = false;
  let hasFacade = false;
  for (const r of records) {
    const src = library[r.type];
    if (!src) continue;
    verts += src.position.length / 3;
    indices += src.index.length;
    hasColor ||= src.color !== null;
    hasFacade ||= src.facade !== null;
  }
  if (verts === 0) return null;
  const position = new Float32Array(verts * 3);
  const normal = new Float32Array(verts * 3);
  const color = hasColor ? new Float32Array(verts * 4).fill(1) : null;
  const facade = hasFacade ? new Float32Array(verts * 4) : null;
  const index = new Uint32Array(indices);
  let v = 0;
  let k = 0;
  for (const r of records) {
    const src = library[r.type];
    if (!src) continue;
    // Same rotation as Quaternion.setFromAxisAngle(+Y, yaw): x' = x cos + z sin, z' = -x sin + z cos.
    const c = Math.cos(r.yaw);
    const s = Math.sin(r.yaw);
    const tx = x0 + r.x;
    const tz = z0 + r.z;
    const n = src.position.length / 3;
    for (let i = 0; i < n; i++) {
      const px = (src.position[i * 3] ?? 0) * r.scale;
      const py = (src.position[i * 3 + 1] ?? 0) * r.scale;
      const pz = (src.position[i * 3 + 2] ?? 0) * r.scale;
      const o = (v + i) * 3;
      position[o] = tx + px * c + pz * s;
      position[o + 1] = r.y + py;
      position[o + 2] = tz - px * s + pz * c;
      const nx = src.normal[i * 3] ?? 0;
      const nz = src.normal[i * 3 + 2] ?? 0;
      normal[o] = nx * c + nz * s;
      normal[o + 1] = src.normal[i * 3 + 1] ?? 0;
      normal[o + 2] = -nx * s + nz * c;
      if (color && src.color) {
        for (let ch = 0; ch < src.colorSize && ch < 4; ch++)
          color[(v + i) * 4 + ch] = src.color[i * src.colorSize + ch] ?? 1;
      }
      if (facade && src.facade) for (let ch = 0; ch < 4; ch++) facade[(v + i) * 4 + ch] = src.facade[i * 4 + ch] ?? 0;
    }
    for (let i = 0; i < src.index.length; i++) index[k + i] = (src.index[i] ?? 0) + v;
    v += n;
    k += src.index.length;
  }
  return { position, normal, color, facade, index };
}
