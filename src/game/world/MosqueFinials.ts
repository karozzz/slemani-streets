import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Vector3,
  Color,
  type Object3D,
} from 'three/webgpu';
import { FACADE_STYLE_SCALE, FacadeStyleId } from '../../content/facades';
import { ALEM, alemLayout, alemRodLength, alemYaw, type AlemSpec } from '../../content/landmarkModels';
import { buildAlemMesh, mergeAlems, type AlemMeshData } from './alemGeometry';
import { dropMaskedTriangles } from './LandmarkFootprint';
import { disposeObject } from '../../engine/render/disposeObject';

/** Baked materials whose meshes may hold a finial (chunk buildings + props). */
const BAKED_MATERIALS = new Set(['buildings']);

/** A baked finial found in a mesh: where it stands and how tall the old one was. */
export interface Finial {
  readonly x: number;
  readonly z: number;
  /** Lowest y of the old finial (world). */
  readonly baseY: number;
  /** Height of the old finial (world metres). */
  readonly height: number;
}

export interface FinialScan {
  readonly finials: Finial[];
  /** 1 = vertex belongs to a detected finial. */
  readonly mask: Uint8Array;
}

/**
 * Finds the old baked finials in a mesh: prop-style vertices coloured like the alem's gold, grouped by proximity in
 * plan, keeping groups tall enough to be a rod + ball (the flag-mast ball is a short group and stays). `world` holds
 * world positions (xyz triplets), `colour` rgb triplets, `styles` the facade style id per vertex.
 */
export function detectFinials(
  world: ArrayLike<number>,
  colour: ArrayLike<number>,
  styles: ArrayLike<number>,
  spec: AlemSpec = ALEM,
): FinialScan {
  const n = Math.floor(world.length / 3);
  const mask = new Uint8Array(n);
  const tol = spec.detect.colourTolerance;
  const [gr, gg, gb] = spec.colour;
  const cand: number[] = [];
  for (let i = 0; i < n; i++) {
    if (Math.round(styles[i] as number) !== FacadeStyleId.plainProp) continue;
    if (
      Math.abs((colour[i * 3] as number) - gr) > tol ||
      Math.abs((colour[i * 3 + 1] as number) - gg) > tol ||
      Math.abs((colour[i * 3 + 2] as number) - gb) > tol
    ) {
      continue;
    }
    cand.push(i);
  }
  const finials: Finial[] = [];
  if (cand.length === 0) return { finials, mask };

  const cell = spec.detect.mergeRadius;
  const grid = new Map<string, number[]>();
  const keyOf = (x: number, z: number): string => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  cand.forEach((v, k) => {
    const key = keyOf(world[v * 3] as number, world[v * 3 + 2] as number);
    const list = grid.get(key);
    if (list) list.push(k);
    else grid.set(key, [k]);
  });
  const seen = new Uint8Array(cand.length);
  const r2 = cell * cell;
  for (let start = 0; start < cand.length; start++) {
    if (seen[start]) continue;
    seen[start] = 1;
    const members: number[] = [];
    const stack = [start];
    while (stack.length > 0) {
      const k = stack.pop() as number;
      const v = cand[k] as number;
      members.push(v);
      const x = world[v * 3] as number;
      const z = world[v * 3 + 2] as number;
      const cx = Math.floor(x / cell);
      const cz = Math.floor(z / cell);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const list = grid.get(`${cx + dx},${cz + dz}`);
          if (!list) continue;
          for (const j of list) {
            if (seen[j]) continue;
            const u = cand[j] as number;
            const ex = (world[u * 3] as number) - x;
            const ez = (world[u * 3 + 2] as number) - z;
            if (ex * ex + ez * ez > r2) continue;
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const v of members) {
      const x = world[v * 3] as number;
      const y = world[v * 3 + 1] as number;
      const z = world[v * 3 + 2] as number;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    if (maxY - minY < spec.detect.minHeight) continue;
    for (const v of members) mask[v] = 1;
    finials.push({ x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, baseY: minY, height: maxY - minY });
  }
  return { finials, mask };
}

/**
 * Mosque finials (culture rule): the baked gold rod + flat disc reads as a cross from afar. As each chunk loads its
 * baked finial triangles are dropped (once, by rewriting the index buffer) and an alem is placed instead: a rod
 * with stacked spheres under an upward-horned crescent facing the qibla. All of a chunk's alems are one merged
 * static mesh built from a single template, so there is no per-frame work and no extra shader variants. Future bakes
 * emit the same alem (tools/city/09-landmarks.ts); the detector then finds the new one, which is replaced by an
 * identical copy.
 */
export class MosqueFinials {
  readonly root = new Group();
  private readonly template: AlemMeshData;
  private readonly material: MeshStandardNodeMaterial;
  private readonly meshes = new Map<string, Mesh>();
  private readonly placed = new Map<string, readonly Finial[]>();
  private readonly m = new Matrix4();
  private readonly v = new Vector3();
  private replacedCount = 0;
  private droppedTriangles = 0;

  constructor(private readonly spec: AlemSpec = ALEM) {
    this.root.name = 'mosque_finials';
    this.root.matrixAutoUpdate = false;
    this.template = buildAlemMesh(alemLayout(1, spec), alemYaw(spec), spec.rod.sides);
    const gold = new Color(...spec.colour);
    this.material = new MeshStandardNodeMaterial({
      color: gold,
      metalness: spec.metalness,
      roughness: spec.roughness,
      emissive: gold.clone().multiplyScalar(spec.emissive),
    });
    this.material.name = 'alem';
  }

  /** Finials replaced and baked triangles dropped so far (probes and the debug panel). */
  get stats(): { finials: number; trianglesDropped: number } {
    return { finials: this.replacedCount, trianglesDropped: this.droppedTriangles };
  }

  /** Where the old finials stood in the chunks currently loaded (probes). */
  get locations(): Finial[] {
    return Array.from(this.placed.values()).flat();
  }

  /** Call when a chunk's meshes are in the scene, before building colliders from them. */
  chunkReady(key: string, group: Object3D): void {
    this.chunkRemoved(key);
    const found: Finial[] = [];
    group.updateMatrixWorld(true);
    group.traverse((o) => {
      if (!(o instanceof Mesh) || Array.isArray(o.material) || !BAKED_MATERIALS.has(o.material.name)) return;
      const g = o.geometry;
      const index = g.getIndex();
      const pos = g.getAttribute('position') as BufferAttribute | undefined;
      const color = g.getAttribute('color') as BufferAttribute | undefined;
      const facade = g.getAttribute('_facade') as BufferAttribute | undefined;
      if (!index || !pos || !color || !facade) return;
      const scan = this.scan(o, pos, color, facade);
      if (scan.finials.length === 0) return;
      const kept = dropMaskedTriangles(index.array, scan.mask);
      if (!kept) return;
      this.droppedTriangles += (index.count - kept.length) / 3;
      g.setIndex(new BufferAttribute(kept, 1));
      found.push(...scan.finials);
    });
    if (found.length === 0) return;
    this.replacedCount += found.length;
    const data = mergeAlems(
      this.template,
      found.map((f) => ({ x: f.x, y: f.baseY, z: f.z, scale: alemRodLength(f.height, this.spec) })),
    );
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(data.position, 3));
    geometry.setAttribute('normal', new BufferAttribute(data.normal, 3));
    geometry.setIndex(new BufferAttribute(data.index, 1));
    geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, this.material);
    mesh.name = `alems_${key}`;
    mesh.matrixAutoUpdate = false;
    this.meshes.set(key, mesh);
    this.placed.set(key, found);
    this.root.add(mesh);
  }

  chunkRemoved(key: string): void {
    const mesh = this.meshes.get(key);
    if (!mesh) return;
    this.root.remove(mesh);
    disposeObject(mesh, { materials: false });
    this.meshes.delete(key);
    this.placed.delete(key);
  }

  dispose(): void {
    for (const key of Array.from(this.meshes.keys())) this.chunkRemoved(key);
    this.material.dispose();
  }

  /** Cheap pre-pass: most chunks have no gold prop vertex at all and skip the copies below. */
  private anyGoldProp(color: BufferAttribute, facade: BufferAttribute): boolean {
    const tol = this.spec.detect.colourTolerance;
    const [gr, gg, gb] = this.spec.colour;
    for (let i = 0; i < color.count; i++) {
      if (Math.round(facade.getY(i) * FACADE_STYLE_SCALE) !== FacadeStyleId.plainProp) continue;
      if (
        Math.abs(color.getX(i) - gr) > tol ||
        Math.abs(color.getY(i) - gg) > tol ||
        Math.abs(color.getZ(i) - gb) > tol
      ) {
        continue;
      }
      return true;
    }
    return false;
  }

  private scan(o: Mesh, pos: BufferAttribute, color: BufferAttribute, facade: BufferAttribute): FinialScan {
    const n = pos.count;
    if (!this.anyGoldProp(color, facade)) return { finials: [], mask: new Uint8Array(0) };
    const colour = new Float32Array(n * 3);
    const styles = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      colour[i * 3] = color.getX(i);
      colour[i * 3 + 1] = color.getY(i);
      colour[i * 3 + 2] = color.getZ(i);
      styles[i] = facade.getY(i) * FACADE_STYLE_SCALE;
    }
    const world = new Float32Array(n * 3);
    this.m.copy(o.matrixWorld);
    for (let i = 0; i < n; i++) {
      this.v.fromBufferAttribute(pos, i).applyMatrix4(this.m);
      world[i * 3] = this.v.x;
      world[i * 3 + 1] = this.v.y;
      world[i * 3 + 2] = this.v.z;
    }
    return detectFinials(world, colour, styles, this.spec);
  }
}
