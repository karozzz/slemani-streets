import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  LineBasicMaterial,
  LineSegments,
  type Object3D,
} from 'three/webgpu';
import { FEEDBACK_FX, type FeedbackFx } from '../../content/feedbackFx';
import { REDUCED_FLASH_SHARE, fxPrefs } from '../a11y';

interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
  life: number;
}

/** Pooled spark bursts: short bright additive streaks that fall under gravity and fade (a ring of `cap` sparks). */
export class Sparks {
  readonly mesh: LineSegments<BufferGeometry, LineBasicMaterial>;
  private readonly pool: Spark[] = [];
  private readonly pos: BufferAttribute;
  private readonly col: BufferAttribute;
  private next = 0;

  constructor(
    root: Object3D,
    private readonly fx: FeedbackFx['sparks'] = FEEDBACK_FX.sparks,
    private readonly rnd: () => number = Math.random,
  ) {
    const n = fx.cap;
    for (let i = 0; i < n; i++) this.pool.push({ x: 0, y: -1000, z: 0, vx: 0, vy: 0, vz: 0, t: 1, life: 0 });
    const geo = new BufferGeometry();
    this.pos = new BufferAttribute(new Float32Array(n * 6).fill(-1000), 3).setUsage(DynamicDrawUsage);
    this.col = new BufferAttribute(new Float32Array(n * 6), 3).setUsage(DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('color', this.col);
    this.mesh = new LineSegments(
      geo,
      new LineBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false }),
    );
    this.mesh.name = 'sparks';
    this.mesh.frustumCulled = false;
    root.add(this.mesh);
  }

  /** Sparks still alive. */
  get live(): number {
    let n = 0;
    for (const s of this.pool) if (s.t < s.life) n++;
    return n;
  }

  /** Throws `count` sparks from (x, y, z), hemisphere up and out, speed scaled by `strength` (0-1). */
  burst(x: number, y: number, z: number, count: number, strength: number): void {
    const f = this.fx;
    const n = fxPrefs.reduceFlashing ? Math.ceil(count * REDUCED_FLASH_SHARE) : count;
    for (let k = 0; k < Math.min(n, f.cap); k++) {
      const s = this.pool[this.next] as Spark;
      this.next = (this.next + 1) % f.cap;
      const a = this.rnd() * Math.PI * 2;
      const up = 0.2 + this.rnd() * 0.8;
      const v = f.speed * (0.35 + 0.65 * strength) * (0.4 + 0.6 * this.rnd());
      const flat = Math.sqrt(1 - up * up);
      s.x = x;
      s.y = y;
      s.z = z;
      s.vx = Math.cos(a) * flat * v;
      s.vy = up * v;
      s.vz = Math.sin(a) * flat * v;
      s.t = 0;
      s.life = f.minLife + (f.maxLife - f.minLife) * this.rnd();
    }
  }

  update(dt: number): void {
    const f = this.fx;
    const p = this.pos.array as Float32Array;
    const c = this.col.array as Float32Array;
    let any = false;
    // Indexed, not `entries()`: that allocates an iterator and a pair per spark every frame.
    for (let i = 0; i < this.pool.length; i++) {
      const s = this.pool[i] as Spark;
      if (s.t >= s.life) {
        if (p[i * 6 + 1] !== -1000) {
          p.fill(-1000, i * 6, i * 6 + 6);
          any = true;
        }
        continue;
      }
      any = true;
      s.t += dt;
      s.vy -= f.gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      // Hot white-orange head, dim red tail; both fade to black (invisible under additive blending).
      const heat = Math.max(0, 1 - s.t / s.life);
      const o = i * 6;
      p[o] = s.x;
      p[o + 1] = s.y;
      p[o + 2] = s.z;
      p[o + 3] = s.x - s.vx * f.streak;
      p[o + 4] = s.y - s.vy * f.streak;
      p[o + 5] = s.z - s.vz * f.streak;
      c[o] = 2.2 * heat;
      c[o + 1] = 1.5 * heat;
      c[o + 2] = 0.6 * heat;
      c[o + 3] = 0.8 * heat;
      c[o + 4] = 0.2 * heat;
    }
    if (any) {
      this.pos.needsUpdate = true;
      this.col.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
