import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type Object3D,
} from 'three/webgpu';
import { VEHICLE_FX, type VehicleFx } from '../../content/vehicleFx';

/** Floats per skid segment: two triangles × three vertices × xyz. */
const SEGMENT_FLOATS = 18;

function put(out: Float32Array, i: number, x: number, y: number, z: number): void {
  out[i] = x;
  out[i + 1] = y;
  out[i + 2] = z;
}

/**
 * Writes one flat skid-mark quad from wheel point A to wheel point B (`halfWidth` either side of the line) into
 * `out` at `offset` as two upward-facing triangles. Returns false (nothing written) for a zero-length step.
 */
export function writeSkidSegment(
  out: Float32Array,
  offset: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  halfWidth: number,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return false;
  // Right of the travel direction (seen from above, x right, z towards the viewer).
  const sx = (-dz / len) * halfWidth;
  const sz = (dx / len) * halfWidth;
  // Corners: A-left, A-right, B-right, B-left; triangles (AL, AR, BR) and (AL, BR, BL) face +Y.
  put(out, offset, ax - sx, ay, az - sz);
  put(out, offset + 3, ax + sx, ay, az + sz);
  put(out, offset + 6, bx + sx, by, bz + sz);
  put(out, offset + 9, ax - sx, ay, az - sz);
  put(out, offset + 12, bx + sx, by, bz + sz);
  put(out, offset + 15, bx - sx, by, bz - sz);
  return true;
}

interface Track {
  x: number;
  y: number;
  z: number;
  /** The previous call laid a mark, so the next one continues it. */
  live: boolean;
  /** Fractional puffs owed to this wheel. */
  smokeDebt: number;
}

interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  t: number;
}

/**
 * Pooled tyre effects for the player's cars: dark skid marks laid where a wheel slides (a ring buffer of flat
 * quads in one draw call) and grey tyre smoke puffs (one instanced mesh). Everything is created up front and stays
 * in the scene, so no shader is compiled mid-drive and no garbage is made per frame.
 */
export class TyreFx {
  private readonly tune: VehicleFx;
  private readonly marks: Mesh;
  private readonly markPos: BufferAttribute;
  private readonly markArray: Float32Array;
  private nextSegment = 0;
  private markDirtyFrom = Number.POSITIVE_INFINITY;
  private markDirtyTo = -1;
  private readonly tracks = new Map<number, Track>();
  private readonly smoke: InstancedMesh;
  private readonly puffs: Puff[] = [];
  private nextPuff = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly s = new Vector3();
  private readonly shade = new Color();
  private readonly hidden = new Matrix4().compose(new Vector3(0, -1000, 0), new Quaternion(), new Vector3(0, 0, 0));

  constructor(
    private readonly root: Object3D,
    tune: VehicleFx = VEHICLE_FX,
  ) {
    this.tune = tune;
    const geo = new BufferGeometry();
    this.markArray = new Float32Array(tune.skid.segments * SEGMENT_FLOATS).fill(0);
    for (let i = 1; i < this.markArray.length; i += 3) this.markArray[i] = -1000;
    this.markPos = new BufferAttribute(this.markArray, 3);
    this.markPos.setUsage(DynamicDrawUsage);
    geo.setAttribute('position', this.markPos);
    const normals = new Float32Array(this.markArray.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    geo.setAttribute('normal', new BufferAttribute(normals, 3));
    this.marks = new Mesh(
      geo,
      new MeshBasicMaterial({
        color: 0x0c0c0c,
        transparent: true,
        opacity: tune.skid.opacity,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    this.marks.name = 'skidMarks';
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 1;
    root.add(this.marks);

    this.smoke = new InstancedMesh(
      new IcosahedronGeometry(1, 2),
      new MeshLambertMaterial({ color: 0xd9d6d0, transparent: true, opacity: tune.smoke.opacity, depthWrite: false }),
      tune.smoke.puffs,
    );
    this.smoke.name = 'tyreSmoke';
    this.smoke.frustumCulled = false;
    this.smoke.renderOrder = 2;
    // Per-puff shade (white = the tyre-smoke grey); set up front so the instanced shader never changes mid-drive.
    this.shade.setRGB(1, 1, 1);
    for (let i = 0; i < tune.smoke.puffs; i++) {
      this.puffs.push({ x: 0, y: -1000, z: 0, vx: 0, vz: 0, t: tune.smoke.life });
      this.smoke.setMatrixAt(i, this.hidden);
      this.smoke.setColorAt(i, this.shade);
    }
    root.add(this.smoke);
  }

  /** Segments written so far (wraps; for tests and the debug panel). */
  get segmentsWritten(): number {
    return this.nextSegment;
  }

  /** Live smoke puffs (for tests and the debug panel). */
  get livePuffs(): number {
    let n = 0;
    for (const p of this.puffs) if (p.t < this.tune.smoke.life) n++;
    return n;
  }

  /**
   * Feeds one wheel for this frame: `track` is a stable id for that wheel, (x, y, z) its ground contact point,
   * `skid` its slide intensity 0..1 (0 or no contact ends the mark), (vx, vz) the car's velocity.
   */
  wheel(track: number, x: number, y: number, z: number, skid: number, vx: number, vz: number, dt: number): void {
    let t = this.tracks.get(track);
    if (!t) {
      t = { x, y, z, live: false, smokeDebt: 0 };
      this.tracks.set(track, t);
    }
    const k = this.tune.skid;
    if (skid < k.markThreshold) {
      t.live = false;
    } else if (!t.live) {
      t.live = true;
      t.x = x;
      t.y = y;
      t.z = z;
    } else if (Math.hypot(x - t.x, z - t.z) >= k.segmentLength) {
      const slot = this.nextSegment % k.segments;
      if (
        writeSkidSegment(this.markArray, slot * SEGMENT_FLOATS, t.x, t.y + k.lift, t.z, x, y + k.lift, z, k.width / 2)
      ) {
        this.nextSegment++;
        this.markDirtyFrom = Math.min(this.markDirtyFrom, slot);
        this.markDirtyTo = Math.max(this.markDirtyTo, slot);
      }
      t.x = x;
      t.y = y;
      t.z = z;
    }

    const sm = this.tune.smoke;
    if (skid < sm.threshold) {
      t.smokeDebt = 0;
      return;
    }
    t.smokeDebt += sm.rate * ((skid - sm.threshold) / (1 - sm.threshold)) * dt;
    while (t.smokeDebt >= 1) {
      t.smokeDebt -= 1;
      this.puff(x, y + sm.startSize * 0.6, z, vx, vz, 1);
    }
  }

  /**
   * One smoke puff at (x, y, z) drifting with (vx, vz) (the car's velocity, scaled by `inherit`); `shade` 1 is the
   * light tyre smoke, lower is darker (engine smoke of a failing car). Shares the tyre pool and its draw call.
   */
  puff(x: number, y: number, z: number, vx: number, vz: number, shade: number): void {
    const sm = this.tune.smoke;
    const i = this.nextPuff;
    const p = this.puffs[i] as Puff;
    this.nextPuff = (i + 1) % this.puffs.length;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx * sm.inherit;
    p.vz = vz * sm.inherit;
    p.t = 0;
    this.shade.setRGB(shade, shade, shade);
    this.smoke.setColorAt(i, this.shade);
    if (this.smoke.instanceColor) this.smoke.instanceColor.needsUpdate = true;
  }

  /** Drops a wheel's track for good (its car is gone). */
  releaseTrack(track: number): void {
    this.tracks.delete(track);
  }

  /** Forgets a wheel's open mark (after a teleport, so no streak joins the two places). */
  breakTrack(track: number): void {
    const t = this.tracks.get(track);
    if (t) t.live = false;
  }

  /** Ages the smoke and uploads whatever changed. */
  update(dt: number): void {
    if (this.markDirtyTo >= 0) {
      // The renderer clears the ranges once it has uploaded them; a range still pending (no render since the last
      // update) is widened rather than replaced, so no written segment is skipped.
      const start = this.markDirtyFrom * SEGMENT_FLOATS;
      const end = (this.markDirtyTo + 1) * SEGMENT_FLOATS;
      const pending = this.markPos.updateRanges[0];
      if (pending) {
        const from = Math.min(pending.start, start);
        pending.count = Math.max(pending.start + pending.count, end) - from;
        pending.start = from;
      } else {
        this.markPos.addUpdateRange(start, end - start);
      }
      this.markPos.needsUpdate = true;
      this.markDirtyFrom = Number.POSITIVE_INFINITY;
      this.markDirtyTo = -1;
    }

    const sm = this.tune.smoke;
    const drag = Math.exp(-sm.drag * dt);
    let changed = false;
    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i] as Puff;
      if (p.t >= sm.life) continue;
      p.t += dt;
      changed = true;
      if (p.t >= sm.life) {
        this.smoke.setMatrixAt(i, this.hidden);
        continue;
      }
      const k = p.t / sm.life;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.vx *= drag;
      p.vz *= drag;
      p.y += sm.rise * dt;
      // Grows quickly, then thins out (shrinks) at the end of its life.
      const size = (sm.startSize + (sm.endSize - sm.startSize) * Math.sqrt(k)) * (1 - k * k * k);
      this.v.set(p.x, p.y, p.z);
      this.s.setScalar(Math.max(0, size));
      this.smoke.setMatrixAt(i, this.m.compose(this.v, this.q, this.s));
    }
    if (changed) this.smoke.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.root.remove(this.marks, this.smoke);
    this.marks.geometry.dispose();
    (this.marks.material as MeshBasicMaterial).dispose();
    this.smoke.geometry.dispose();
    (this.smoke.material as MeshLambertMaterial).dispose();
    this.smoke.dispose();
  }
}
