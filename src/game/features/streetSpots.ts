import {
  BufferAttribute,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  RingGeometry,
  Vector3,
  type BufferGeometry,
  type Object3D,
} from 'three/webgpu';
import type { GameHost } from './host';
import { PLACE_INTERVAL, placeNear, type Placeable } from './placement';

/** A geometry with one flat vertex colour (merged with others into one instanced body). */
export function tinted(geo: BufferGeometry, hex: string, x = 0, y = 0, z = 0): BufferGeometry {
  const flat = geo.index ? geo.toNonIndexed() : geo;
  for (const name of Object.keys(flat.attributes))
    if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name);
  flat.translate(x, y, z);
  const c = new Color(hex);
  const n = flat.getAttribute('position').count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) data.set([c.r, c.g, c.b], i * 3);
  flat.setAttribute('color', new BufferAttribute(data, 3));
  return flat;
}

export interface SpotTuning {
  readonly snapRadius: number;
  readonly drawDistance: number;
}

const HIDDEN = new Matrix4().makeTranslation(0, -500, 0);

/**
 * Fixed street spots of one feature (food stalls, home doors): lat/lon guesses snapped to the pavement once their
 * area has streamed in, drawn as one instanced body plus one instanced ground ring (two draw calls), within
 * `drawDistance` only. A spot inside a quiet zone is never placed, so nothing there can be used.
 */
export class StreetSpots {
  readonly items: Placeable[];
  private readonly root = new Group();
  private readonly body: InstancedMesh;
  private readonly rings: InstancedMesh;
  private readonly material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0 });
  private readonly ringMaterial = new MeshBasicMaterial({ transparent: true, opacity: 0.6, depthWrite: false });
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private placeIn = 0;
  private readonly quiet: boolean[];

  constructor(
    private readonly host: GameHost,
    parent: Object3D,
    name: string,
    spots: ReadonlyArray<{ readonly lat: number; readonly lon: number }>,
    bodyGeometry: BufferGeometry,
    private readonly tuning: SpotTuning,
    ringColor: string,
  ) {
    this.items = spots.map((s) => ({ guess: host.toWorld(s.lat, s.lon), x: 0, y: 0, z: 0, placed: false }));
    this.quiet = this.items.map((it) => host.quietAt(it.guess.x, it.guess.z));
    const count = Math.max(1, spots.length);
    this.body = this.instanced(bodyGeometry, this.material, count);
    const ring = new RingGeometry(0.9, 1.15, 40);
    ring.rotateX(-Math.PI / 2);
    this.rings = this.instanced(ring, this.ringMaterial, count);
    const c = new Color(ringColor);
    // The node material decides on instance colours when it first builds; create them before the first draw.
    for (let i = 0; i < count; i++) this.rings.setColorAt(i, c);
    this.rings.instanceColor?.setUsage(DynamicDrawUsage);
    this.root.name = name;
    parent.add(this.root);
  }

  private instanced(geo: BufferGeometry, material: MeshStandardMaterial | MeshBasicMaterial, count: number) {
    const mesh = new InstancedMesh(geo, material, count);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, HIDDEN);
    mesh.frustumCulled = false;
    this.root.add(mesh);
    return mesh;
  }

  /** Places spots near the player and shows those within the draw distance (twice a second, not every step). */
  step(dt: number, px: number, pz: number): void {
    this.placeIn -= dt;
    if (this.placeIn > 0) return;
    this.placeIn = PLACE_INTERVAL;
    const t = this.tuning;
    placeNear(
      this.items,
      this.host,
      px,
      pz,
      t.drawDistance + t.snapRadius,
      t.snapRadius,
      (i) => this.quiet[i] === true,
    );
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (!it) continue;
      if (it.placed && this.host.quietAt(it.x, it.z)) {
        // Snapped into a quiet zone's margin: drop it for good.
        it.placed = false;
        this.quiet[i] = true;
      }
      const shown = it.placed && Math.hypot(it.x - px, it.z - pz) <= t.drawDistance;
      if (shown) {
        this.p.set(it.x, it.y, it.z);
        this.m.compose(this.p, this.q, this.one);
        this.body.setMatrixAt(i, this.m);
        this.p.y += 0.05;
        this.m.compose(this.p, this.q, this.one);
        this.rings.setMatrixAt(i, this.m);
      } else {
        this.body.setMatrixAt(i, HIDDEN);
        this.rings.setMatrixAt(i, HIDDEN);
      }
    }
    this.body.instanceMatrix.needsUpdate = true;
    this.rings.instanceMatrix.needsUpdate = true;
  }

  /** Re-tints one spot's ground ring (a home that became yours). */
  setRingColor(i: number, color: Color): void {
    this.rings.setColorAt(i, color);
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
  }

  /** The placed spot within `reach` (m, horizontal; feet within 2.5 m of its height) of (x, y, z), or -1. */
  at(x: number, y: number, z: number, reach: number): number {
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it?.placed && Math.abs(it.y - y) < 2.5 && Math.hypot(it.x - x, it.z - z) <= reach) return i;
    }
    return -1;
  }

  /** Where a spot is: its snapped point once placed, its guess before. */
  where(i: number): { x: number; z: number } | null {
    const it = this.items[i];
    if (!it || this.quiet[i]) return null;
    return it.placed ? { x: it.x, z: it.z } : { x: it.guess.x, z: it.guess.z };
  }

  /** The usable spot closest to (x, z), or -1. */
  nearest(x: number, z: number): number {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < this.items.length; i++) {
      const p = this.where(i);
      if (!p) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  dispose(): void {
    this.body.geometry.dispose();
    this.rings.geometry.dispose();
    this.material.dispose();
    this.ringMaterial.dispose();
    this.root.removeFromParent();
  }
}
