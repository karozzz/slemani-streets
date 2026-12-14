import type { RigidBody } from '@dimforge/rapier3d';
import { Group, InstancedMesh, Matrix4, Quaternion, Vector3, Color, type Material } from 'three/webgpu';
import type { StreetDressingConfig } from '../../content/streetDressing';
import { DEBRIS_GROUPS, type Physics } from '../../engine/physics/Physics';
import type { NoWeaponZone } from '../combat/noWeaponZones';
import type { DressingColliders } from '../systems/DressingColliders';
import type { Rgb } from './dressingPlacement';
import type { LightPropInstances, StandingProp } from './LightPropInstances';
import { LIGHT_KINDS, LIGHT_SIZE, type LightKind } from './streetClutter';

/** The car as the knock check sees it: centre, ground velocity (m/s) and half footprint (m). */
export interface CarFootprint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vz: number;
  readonly halfWidth: number;
  readonly halfLength: number;
}

interface Piece {
  readonly body: RigidBody;
  readonly kind: LightKind;
  readonly tint: Rgb;
  age: number;
}

const HIDDEN = new Matrix4().makeScale(0, 0, 0);
/** Largest light prop half footprint (m): pads the knock check's bounding circle. */
const MAX_HALF = Math.max(...LIGHT_KINDS.map((k) => Math.max(LIGHT_SIZE[k][0], LIGHT_SIZE[k][1])));

/**
 * Knocks light props over (docs/street-dressing.md, "Clutter"): a car above `knock.minKmh` about to reach a prop
 * hides its instance, switches its static collider off and throws a short-lived dynamic Rapier box in its place,
 * drawn by one small InstancedMesh per kind. Slower cars and people on foot just meet the static collider. The prop
 * comes back when its chunk is rebuilt. Nothing in a quiet zone is ever knocked.
 */
export class LightPropDebris {
  readonly root = new Group();
  private readonly meshes = new Map<LightKind, InstancedMesh>();
  private readonly pieces: Piece[] = [];
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly s = new Vector3(1, 1, 1);
  private readonly drop = new Matrix4();
  private readonly c = new Color();
  private readonly near: StandingProp[] = [];

  constructor(
    private readonly physics: Physics,
    private readonly lights: LightPropInstances,
    private readonly colliders: DressingColliders,
    material: Material,
    private readonly cfg: StreetDressingConfig['clutter']['knock'],
    private readonly avoid: readonly NoWeaponZone[],
  ) {
    this.root.name = 'dressing_debris';
    for (const kind of LIGHT_KINDS) {
      const mesh = new InstancedMesh(lights.geometry(kind), material, cfg.maxDebris);
      mesh.name = `debris_${kind}`;
      mesh.frustumCulled = false;
      for (let i = 0; i < cfg.maxDebris; i++) mesh.setColorAt(i, this.c.setRGB(1, 1, 1));
      mesh.count = 0;
      this.meshes.set(kind, mesh);
      this.root.add(mesh);
    }
  }

  get count(): number {
    return this.pieces.length;
  }

  /** Knocks over every standing prop the car is about to hit; call before the physics step. Returns how many. */
  knock(car: CarFootprint): number {
    const speed = Math.hypot(car.vx, car.vz);
    if (speed * 3.6 < this.cfg.minKmh) return 0;
    const fx = car.vx / speed;
    const fz = car.vz / speed;
    const ahead = car.halfLength + speed * this.cfg.lookAhead;
    const hits: StandingProp[] = [];
    const reach = Math.hypot(Math.max(ahead, car.halfLength) + MAX_HALF, car.halfWidth + MAX_HALF);
    for (const s of this.lights.standingNear(car.x, car.z, reach, this.near)) {
      const { prop } = s;
      const [hA, hL, h] = LIGHT_SIZE[prop.kind];
      const r = Math.max(hA, hL);
      const dx = prop.x - car.x;
      const dz = prop.z - car.z;
      const along = dx * fx + dz * fz;
      if (along < -car.halfLength - r || along > ahead + r) continue;
      if (Math.abs(dz * fx - dx * fz) > car.halfWidth + r) continue;
      if (prop.y > car.y + 2 || prop.y + h < car.y - 2) continue;
      if (this.avoid.some((zone) => Math.hypot(prop.x - zone.x, prop.z - zone.z) < zone.r)) continue;
      hits.push(s);
    }
    for (const { key, i, prop } of hits) {
      this.lights.hide(key, i);
      this.colliders.disable(key, i);
      if (this.pieces.length >= this.cfg.maxDebris) this.despawn(0);
      const [hA, hL, h] = LIGHT_SIZE[prop.kind];
      const R = this.physics.rapier;
      const body = this.physics.world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(prop.x, prop.y + h / 2 + 0.02, prop.z)
          .setRotation({ x: 0, y: Math.sin(prop.yaw / 2), z: 0, w: Math.cos(prop.yaw / 2) })
          .setLinvel(car.vx * this.cfg.carry, this.cfg.lift, car.vz * this.cfg.carry)
          // Tumbles forward: about up × travel direction.
          .setAngvel({ x: fz * this.cfg.spin, y: 0, z: -fx * this.cfg.spin })
          .setLinearDamping(0.2)
          .setAngularDamping(0.8),
      );
      this.physics.world.createCollider(
        R.ColliderDesc.cuboid(hA, h / 2, hL)
          .setDensity(this.cfg.density)
          .setFriction(0.6)
          .setRestitution(0.2)
          .setCollisionGroups(DEBRIS_GROUPS),
        body,
      );
      this.pieces.push({ body, kind: prop.kind, tint: prop.tint, age: 0 });
    }
    return hits.length;
  }

  /** Ages and draws the tumbling props; call after the physics step. */
  update(dt: number): void {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i] as Piece;
      piece.age += dt;
      if (piece.age >= this.cfg.lifetime) this.despawn(i);
    }
    const used = new Map<LightKind, number>();
    for (const piece of this.pieces) {
      const mesh = this.meshes.get(piece.kind);
      if (!mesh) continue;
      const n = used.get(piece.kind) ?? 0;
      used.set(piece.kind, n + 1);
      const t = piece.body.translation();
      const r = piece.body.rotation();
      this.q.set(r.x, r.y, r.z, r.w);
      // The model stands on its origin; the body sits at the box centre.
      this.m.compose(this.p.set(t.x, t.y, t.z), this.q, this.s);
      this.drop.makeTranslation(0, -LIGHT_SIZE[piece.kind][2] / 2, 0);
      mesh.setMatrixAt(n, this.m.multiply(this.drop));
      mesh.setColorAt(n, this.c.setRGB(...piece.tint));
    }
    for (const [kind, mesh] of this.meshes) {
      const n = used.get(kind) ?? 0;
      for (let i = n; i < mesh.count; i++) mesh.setMatrixAt(i, HIDDEN);
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    while (this.pieces.length > 0) this.despawn(0);
    // The geometry belongs to LightPropInstances.
    for (const mesh of this.meshes.values()) mesh.dispose();
  }

  private despawn(i: number): void {
    const [piece] = this.pieces.splice(i, 1);
    if (piece) this.physics.world.removeRigidBody(piece.body);
  }
}
