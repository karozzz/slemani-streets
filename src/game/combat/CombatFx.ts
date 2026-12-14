import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  IcosahedronGeometry,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Object3D,
} from 'three/webgpu';
import { CASH_BALANCE } from '../../content/combat';
import { REDUCED_FLASH_SHARE, fxPrefs } from '../a11y';
import type { V3 } from './Ballistics';

const TRACERS = 48;
const TRACER_LIFE = 0.07;
const PUFFS = 40;
const PUFF_LIFE = 0.4;
const FLASHES = 6;
const FLASH_LIFE = 0.05;

interface Timed {
  t: number;
}

/**
 * Pooled gunfire effects (GDD §6.4): tracers, muzzle flashes and impact puffs, plus dropped cash pickups.
 * Every pool has a fixed size and stays in the scene (unused slots collapsed), so no shader is ever compiled
 * mid-fight. No blood or gore anywhere (CLAUDE.md §11).
 */
export class CombatFx {
  private readonly tracerPos: BufferAttribute;
  private readonly tracerCol: BufferAttribute;
  private readonly tracerAge: Timed[] = [];
  private nextTracer = 0;
  private readonly flashes: Array<{ mesh: Mesh; t: number }> = [];
  private nextFlash = 0;
  private readonly puffs: InstancedMesh;
  private readonly puffState: Array<{ x: number; y: number; z: number; t: number; size: number }> = [];
  private nextPuff = 0;
  private readonly cash: InstancedMesh;
  private readonly cashState: Array<{ x: number; y: number; z: number; amount: number; t: number }> = [];
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly s = new Vector3();
  private spin = 0;
  /** Something changed since the last upload (idle frames upload nothing). */
  private tracersDirty = true;
  private cashShown = -1;

  constructor(root: Object3D) {
    const tracerGeo = new BufferGeometry();
    this.tracerPos = new BufferAttribute(new Float32Array(TRACERS * 6).fill(-1000), 3);
    this.tracerCol = new BufferAttribute(new Float32Array(TRACERS * 6), 3);
    this.tracerPos.setUsage(35048);
    this.tracerCol.setUsage(35048);
    tracerGeo.setAttribute('position', this.tracerPos);
    tracerGeo.setAttribute('color', this.tracerCol);
    const tracerMat = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const tracers = new LineSegments(tracerGeo, tracerMat);
    tracers.name = 'tracers';
    tracers.frustumCulled = false;
    root.add(tracers);
    for (let i = 0; i < TRACERS; i++) this.tracerAge.push({ t: TRACER_LIFE });

    const flashGeo = new PlaneGeometry(0.34, 0.34);
    const cross = new PlaneGeometry(0.34, 0.34).rotateY(Math.PI / 2);
    const flashMat = new MeshBasicMaterial({
      color: 0xffc46a,
      transparent: true,
      opacity: 0.95,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });
    for (let i = 0; i < FLASHES; i++) {
      const mesh = new Mesh(flashGeo, flashMat);
      mesh.add(new Mesh(cross, flashMat));
      mesh.frustumCulled = false;
      mesh.position.set(0, -1000, 0);
      root.add(mesh);
      this.flashes.push({ mesh, t: FLASH_LIFE });
    }

    this.puffs = new InstancedMesh(
      new IcosahedronGeometry(0.1, 0),
      new MeshBasicMaterial({ color: 0xb8ae9c, transparent: true, opacity: 0.75, depthWrite: false }),
      PUFFS,
    );
    this.puffs.name = 'impacts';
    this.puffs.frustumCulled = false;
    for (let i = 0; i < PUFFS; i++) this.puffState.push({ x: 0, y: -1000, z: 0, t: PUFF_LIFE, size: 1 });
    root.add(this.puffs);

    this.cash = new InstancedMesh(
      new BoxGeometry(0.17, 0.05, 0.09),
      new MeshStandardMaterial({ color: 0x3f8f4a, emissive: 0x1d4a22, roughness: 0.6 }),
      CASH_BALANCE.max,
    );
    this.cash.name = 'cash';
    this.cash.frustumCulled = false;
    root.add(this.cash);
    // Every pooled instance starts collapsed out of sight; `update` only touches live ones after this.
    this.m.compose(this.v.set(0, -1000, 0), this.q.identity(), this.s.setScalar(0));
    for (let i = 0; i < PUFFS; i++) this.puffs.setMatrixAt(i, this.m);
    for (let i = 0; i < CASH_BALANCE.max; i++) this.cash.setMatrixAt(i, this.m);
    this.update(0);
  }

  tracer(from: V3, to: V3, bright = 1): void {
    const i = this.nextTracer;
    this.nextTracer = (i + 1) % TRACERS;
    // Short streak towards the target end, like a visible round, not a laser.
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz);
    const start = Math.min(0.35, 1.5 / Math.max(len, 0.01));
    this.tracerPos.setXYZ(i * 2, from.x + dx * start, from.y + dy * start, from.z + dz * start);
    this.tracerPos.setXYZ(i * 2 + 1, to.x, to.y, to.z);
    this.tracerCol.setXYZ(i * 2, 0.2 * bright, 0.14 * bright, 0.05 * bright);
    this.tracerCol.setXYZ(i * 2 + 1, 1 * bright, 0.82 * bright, 0.45 * bright);
    (this.tracerAge[i] as Timed).t = 0;
    this.tracersDirty = true;
  }

  muzzleFlash(at: V3, yaw: number): void {
    const f = this.flashes[this.nextFlash] as { mesh: Mesh; t: number };
    this.nextFlash = (this.nextFlash + 1) % FLASHES;
    f.mesh.position.set(at.x, at.y, at.z);
    f.mesh.rotation.set(0, yaw, Math.random() * Math.PI);
    f.mesh.scale.setScalar((0.7 + Math.random() * 0.6) * (fxPrefs.reduceFlashing ? REDUCED_FLASH_SHARE : 1));
    f.t = 0;
  }

  /** Dust puff where a round hit (size 1 = wall/ground, smaller for people). */
  impact(at: V3, size = 1): void {
    const p = this.puffState[this.nextPuff] as { x: number; y: number; z: number; t: number; size: number };
    this.nextPuff = (this.nextPuff + 1) % PUFFS;
    p.x = at.x;
    p.y = at.y;
    p.z = at.z;
    p.t = 0;
    p.size = size;
  }

  /** Drops a cash bundle; the oldest goes when the pool is full. */
  dropCash(x: number, y: number, z: number, amount: number): void {
    if (this.cashState.length >= CASH_BALANCE.max) this.cashState.shift();
    this.cashState.push({ x, y, z, amount, t: 0 });
  }

  /** Picks up every bundle within reach of (x, y, z); returns the total amount. */
  collectCash(x: number, y: number, z: number): number {
    let total = 0;
    for (let i = this.cashState.length - 1; i >= 0; i--) {
      const c = this.cashState[i] as { x: number; y: number; z: number; amount: number };
      if (Math.hypot(c.x - x, c.z - z) < CASH_BALANCE.pickupRadius && Math.abs(c.y - y) < 2) {
        total += c.amount;
        this.cashState.splice(i, 1);
      }
    }
    return total;
  }

  clearCash(): void {
    this.cashState.length = 0;
  }

  update(dt: number): void {
    for (let i = 0; i < TRACERS; i++) {
      const a = this.tracerAge[i] as Timed;
      if (a.t >= TRACER_LIFE) continue;
      a.t += dt;
      if (a.t >= TRACER_LIFE) {
        this.tracerPos.setXYZ(i * 2, 0, -1000, 0);
        this.tracerPos.setXYZ(i * 2 + 1, 0, -1000, 0);
        this.tracersDirty = true;
      }
    }
    if (this.tracersDirty) {
      this.tracerPos.needsUpdate = true;
      this.tracerCol.needsUpdate = true;
      this.tracersDirty = false;
    }

    for (const f of this.flashes) {
      if (f.t >= FLASH_LIFE) continue;
      f.t += dt;
      if (f.t >= FLASH_LIFE) f.mesh.position.set(0, -1000, 0);
    }

    let puffsChanged = false;
    for (let i = 0; i < PUFFS; i++) {
      const p = this.puffState[i] as { x: number; y: number; z: number; t: number; size: number };
      // Collapsed puffs stay collapsed: nothing to write.
      if (p.t >= PUFF_LIFE) continue;
      p.t += dt;
      const k = p.t / PUFF_LIFE;
      const scale = p.t >= PUFF_LIFE ? 0 : p.size * (0.6 + 2.2 * k) * (1 - k * k);
      this.v.set(p.x, p.y + 0.3 * k, p.z);
      this.s.setScalar(scale);
      this.puffs.setMatrixAt(i, this.m.compose(this.v, this.q.identity(), this.s));
      puffsChanged = true;
    }
    if (puffsChanged) this.puffs.instanceMatrix.needsUpdate = true;

    this.spin += dt * 2.5;
    for (let i = this.cashState.length - 1; i >= 0; i--) {
      const c = this.cashState[i] as { t: number };
      c.t += dt;
      if (c.t > CASH_BALANCE.lifeSeconds) this.cashState.splice(i, 1);
    }
    // Spinning bundles need a new matrix every frame; with none on the ground, only the frame they went.
    if (this.cashState.length === 0 && this.cashShown === 0) return;
    for (let i = 0; i < CASH_BALANCE.max; i++) {
      const c = this.cashState[i];
      if (c) {
        this.v.set(c.x, c.y + 0.25 + Math.sin(this.spin * 1.6 + i) * 0.06, c.z);
        this.q.setFromAxisAngle(this.s.set(0, 1, 0), this.spin + i);
        this.s.setScalar(1);
      } else {
        this.v.set(0, -1000, 0);
        this.q.identity();
        this.s.setScalar(0);
      }
      this.cash.setMatrixAt(i, this.m.compose(this.v, this.q, this.s));
    }
    this.cash.instanceMatrix.needsUpdate = true;
    this.cashShown = this.cashState.length;
  }
}
