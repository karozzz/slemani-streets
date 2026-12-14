import { Mesh, type BufferAttribute, type Group } from 'three/webgpu';
import type { Physics } from '../../engine/physics/Physics';
import { ROAD_COLLIDER } from '../../content/propColliders';
import { extractColliderMesh, type ColliderPart } from './colliderMesh';

/** Collider parts per chunk, built separately so one build never stalls a frame for long. */
const PARTS = ['buildings', 'sidewalks', 'roads'] as const;
type PartName = (typeof PARTS)[number];

interface Tracked {
  readonly group: Group;
  readonly cx: number;
  readonly cz: number;
}

/** Creates triangle-mesh colliders for building walls, sidewalks and raised road sheets in chunks near the focus point; removes far ones. */
export class BuildingColliders {
  private readonly chunks = new Map<string, Tracked>();
  private timer = 0;

  constructor(
    private readonly physics: Physics,
    private readonly chunkSize: number,
    private readonly groundAt: (x: number, z: number) => number | null,
    private readonly addRadius = 320,
    private readonly removeRadius = 480,
  ) {}

  chunkReady(key: string, group: Group): void {
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    this.chunks.set(key, { group, cx, cz });
  }

  chunkRemoved(key: string): void {
    this.chunks.delete(key);
    this.remove(key);
  }

  /** Builds every missing collider within `radius` at once (behind the fast-travel fade). */
  prime(x: number, z: number, radius = 220): void {
    for (const [key, c] of this.chunks) {
      if (this.distance(c, x, z) >= radius) continue;
      for (const part of PARTS) if (!this.physics.hasStaticMesh(partKey(key, part))) this.build(key, part);
    }
  }

  /** Builds at most one collider part (the nearest missing one) per call to keep frame cost bounded. */
  update(dt: number, x: number, z: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.08;
    let best: string | null = null;
    let bestPart: PartName = 'buildings';
    let bestD = Infinity;
    for (const [key, c] of this.chunks) {
      const d = this.distance(c, x, z);
      if (d > this.removeRadius) {
        this.remove(key);
        continue;
      }
      if (d >= this.addRadius || d >= bestD) continue;
      for (const part of PARTS) {
        if (this.physics.hasStaticMesh(partKey(key, part))) continue;
        best = key;
        bestPart = part;
        bestD = d;
        break;
      }
    }
    if (best) this.build(best, bestPart);
  }

  private distance(c: Tracked, x: number, z: number): number {
    return Math.hypot((c.cx + 0.5) * this.chunkSize - x, (c.cz + 0.5) * this.chunkSize - z);
  }

  private remove(key: string): void {
    for (const part of PARTS) this.physics.removeStaticMesh(partKey(key, part));
  }

  private build(key: string, part: PartName): void {
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    const parts: ColliderPart[] = [];
    chunk.group.traverse((o) => {
      if (!(o instanceof Mesh) || o.name !== part) return;
      const index = o.geometry.getIndex();
      if (!index) return;
      o.updateMatrixWorld(true);
      parts.push({
        position: o.geometry.getAttribute('position') as BufferAttribute,
        normal: (o.geometry.getAttribute('normal') as BufferAttribute | undefined) ?? null,
        index,
        matrix: o.matrixWorld.elements,
        // Building walls only (roofs are out of reach); sidewalks keep tops and curbs so cars bump over curbs.
        keepAll: part !== 'buildings',
        ...(part === 'roads' ? { liftedOver: { groundAt: this.groundAt, ...ROAD_COLLIDER } } : {}),
      });
    });
    const { vertices, indices } = extractColliderMesh(parts);
    // An empty part (a park without buildings) is recorded too, so it isn't rebuilt every update.
    this.physics.addStaticMesh(partKey(key, part), vertices, indices);
  }
}

function partKey(chunk: string, part: PartName): string {
  return `${chunk}:${part}`;
}
