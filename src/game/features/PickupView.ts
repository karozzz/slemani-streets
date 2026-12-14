import {
  BoxGeometry,
  BufferAttribute,
  Color,
  CylinderGeometry,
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
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PICKUP_TUNING, type PickupKind } from '../../content/pickups';
import type { PickupState } from './pickupField';

/** Look of each pickup kind (original, plain shapes; no protected emblems). */
const COLORS = {
  saucer: '#efe9dc',
  tea: '#b5461b',
  glass: '#f3e6c8',
  kit: '#2f8f46',
  leaf: '#ffffff',
  vest: '#4f5b3c',
  strap: '#2d3324',
} as const;

const RING_COLORS: Readonly<Record<PickupKind, string>> = { tea: '#f2b33d', firstAid: '#6fbf7f', armour: '#8fb0d8' };

function colored(geo: BufferGeometry, hex: string): BufferGeometry {
  const flat = geo.index ? geo.toNonIndexed() : geo;
  for (const name of Object.keys(flat.attributes))
    if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name);
  const c = new Color(hex);
  const n = flat.getAttribute('position').count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) data.set([c.r, c.g, c.b], i * 3);
  flat.setAttribute('color', new BufferAttribute(data, 3));
  return flat;
}

function at(geo: BufferGeometry, x: number, y: number, z: number, rz = 0): BufferGeometry {
  if (rz !== 0) geo.rotateZ(rz);
  geo.translate(x, y, z);
  return geo;
}

/** Tulip-style tea glass on a saucer, shown at ×2.4 so it reads from a few metres. */
function teaGeometry(): BufferGeometry {
  const parts = [
    colored(at(new CylinderGeometry(0.2, 0.18, 0.03, 18), 0, 0, 0), COLORS.saucer),
    colored(at(new CylinderGeometry(0.1, 0.075, 0.2, 14), 0, 0.12, 0), COLORS.tea),
    colored(at(new CylinderGeometry(0.11, 0.1, 0.05, 14), 0, 0.245, 0), COLORS.glass),
  ];
  return mergeGeometries(parts) ?? parts[0];
}

/** Green kit with a white diamond "leaf" on both faces and a handle. */
function kitGeometry(): BufferGeometry {
  const parts = [
    colored(new BoxGeometry(0.42, 0.3, 0.18), COLORS.kit),
    colored(at(new BoxGeometry(0.12, 0.12, 0.19), 0, 0, 0, Math.PI / 4), COLORS.leaf),
    colored(at(new BoxGeometry(0.16, 0.04, 0.05), 0, 0.17, 0), COLORS.strap),
  ];
  return mergeGeometries(parts) ?? parts[0];
}

/** Plain vest: body, two shoulder straps, a darker pocket band. */
function vestGeometry(): BufferGeometry {
  const parts = [
    colored(new BoxGeometry(0.42, 0.46, 0.16), COLORS.vest),
    colored(at(new BoxGeometry(0.09, 0.14, 0.15), -0.13, 0.29, 0), COLORS.vest),
    colored(at(new BoxGeometry(0.09, 0.14, 0.15), 0.13, 0.29, 0), COLORS.vest),
    colored(at(new BoxGeometry(0.43, 0.08, 0.17), 0, -0.08, 0), COLORS.strap),
  ];
  return mergeGeometries(parts) ?? parts[0];
}

const KINDS: readonly PickupKind[] = ['tea', 'firstAid', 'armour'];
const SCALE: Readonly<Record<PickupKind, number>> = { tea: 2.4, firstAid: 1.25, armour: 1.2 };

/**
 * Draws the pickups: one instanced mesh per kind plus one instanced ground ring (tinted per kind). Only available
 * pickups within `drawDistance` are drawn; they spin and bob. No per-frame allocations.
 */
export class PickupView {
  readonly root = new Group();
  private readonly meshes: Record<PickupKind, InstancedMesh>;
  private readonly rings: InstancedMesh;
  private readonly material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0 });
  private readonly ringMaterial = new MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false });
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly s = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly ringColors: Record<PickupKind, Color> = {
    tea: new Color(RING_COLORS.tea),
    firstAid: new Color(RING_COLORS.firstAid),
    armour: new Color(RING_COLORS.armour),
  };
  private time = 0;
  private readonly counts: Record<PickupKind, number> = { tea: 0, firstAid: 0, armour: 0 };

  constructor(parent: Object3D, counts: Readonly<Record<PickupKind, number>>) {
    const geos: Record<PickupKind, BufferGeometry> = {
      tea: teaGeometry(),
      firstAid: kitGeometry(),
      armour: vestGeometry(),
    };
    const total = counts.tea + counts.firstAid + counts.armour;
    this.meshes = {
      tea: this.instanced(geos.tea, this.material, Math.max(1, counts.tea)),
      firstAid: this.instanced(geos.firstAid, this.material, Math.max(1, counts.firstAid)),
      armour: this.instanced(geos.armour, this.material, Math.max(1, counts.armour)),
    };
    const ring = new RingGeometry(0.55, 0.75, 32);
    ring.rotateX(-Math.PI / 2);
    this.rings = this.instanced(ring, this.ringMaterial, Math.max(1, total));
    // The node material decides on instance colours when it first builds; create them before the first draw.
    for (let i = 0; i < this.rings.instanceMatrix.count; i++) this.rings.setColorAt(i, this.ringColors.tea);
    this.rings.instanceColor?.setUsage(DynamicDrawUsage);
    this.root.name = 'pickups';
    parent.add(this.root);
  }

  private instanced(
    geo: BufferGeometry,
    material: MeshStandardMaterial | MeshBasicMaterial,
    count: number,
  ): InstancedMesh {
    const mesh = new InstancedMesh(geo, material, count);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.count = 0;
    mesh.frustumCulled = false;
    this.root.add(mesh);
    return mesh;
  }

  update(dt: number, items: readonly PickupState[], px: number, pz: number): void {
    this.time += dt;
    const t = PICKUP_TUNING;
    const counts = this.counts;
    counts.tea = 0;
    counts.firstAid = 0;
    counts.armour = 0;
    let rings = 0;
    for (const it of items) {
      if (!it.placed || it.away > 0) continue;
      if (Math.hypot(it.x - px, it.z - pz) > t.drawDistance) continue;
      const kind = it.spot.kind;
      const phase = (it.x + it.z) * 0.37;
      this.q.setFromAxisAngle(this.up, this.time * t.spin + phase);
      this.p.set(it.x, it.y + t.lift + Math.sin(this.time * 2.2 + phase) * t.bob, it.z);
      const k = SCALE[kind];
      this.s.set(k, k, k);
      this.m.compose(this.p, this.q, this.s);
      const mesh = this.meshes[kind];
      mesh.setMatrixAt(counts[kind]++, this.m);
      this.q.identity();
      this.p.set(it.x, it.y + 0.04, it.z);
      this.s.set(1, 1, 1);
      this.m.compose(this.p, this.q, this.s);
      this.rings.setMatrixAt(rings, this.m);
      this.rings.setColorAt(rings, this.ringColors[kind]);
      rings++;
    }
    for (const kind of KINDS) {
      const mesh = this.meshes[kind];
      mesh.count = counts[kind];
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.rings.count = rings;
    this.rings.instanceMatrix.needsUpdate = true;
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    for (const kind of KINDS) this.meshes[kind].geometry.dispose();
    this.rings.geometry.dispose();
    this.material.dispose();
    this.ringMaterial.dispose();
    this.root.removeFromParent();
  }
}
