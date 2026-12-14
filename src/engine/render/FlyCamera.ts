import { Euler, Vector3, type PerspectiveCamera } from 'three/webgpu';
import type { FlyIntent } from '../input/FreeFlyInput';

/** Free-fly camera rig: integrates fly intents at the fixed step, interpolates for rendering. */
export class FlyCamera {
  readonly position = new Vector3();
  private readonly prev = new Vector3();
  yaw = 0;
  pitch = -0.2;
  speed = 40;
  minHeightAboveGround = 1.7;
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly tmp = new Vector3();

  constructor(private readonly camera: PerspectiveCamera) {}

  set(x: number, y: number, z: number, yaw: number, pitch: number): void {
    this.position.set(x, y, z);
    this.prev.copy(this.position);
    this.yaw = yaw;
    this.pitch = pitch;
  }

  step(dt: number, intent: FlyIntent, groundAt: (x: number, z: number) => number | null): void {
    this.prev.copy(this.position);
    this.yaw += intent.yawDelta;
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + intent.pitchDelta));
    this.euler.set(this.pitch, this.yaw, 0);
    const speed = this.speed * (intent.boost ? 4 : 1) * dt;
    this.tmp.set(intent.right, 0, -intent.forward).applyEuler(this.euler).multiplyScalar(speed);
    this.position.add(this.tmp);
    this.position.y += intent.up * speed;
    const g = groundAt(this.position.x, this.position.z);
    if (g !== null && this.position.y < g + this.minHeightAboveGround) this.position.y = g + this.minHeightAboveGround;
  }

  apply(alpha: number): void {
    this.camera.position.lerpVectors(this.prev, this.position, alpha);
    this.euler.set(this.pitch, this.yaw, 0);
    this.camera.quaternion.setFromEuler(this.euler);
  }
}
