import { Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { PhotoCamera, newPhotoPose, type GroundFn, type PhotoFocus, type PhotoRayFn } from './photoCamera';
import { composePhoto, downloadCanvas } from './photoCapture';
import type { PhotoShot, PhotoState } from './featureStore';

const DEG = Math.PI / 180;

export interface PhotoHost {
  readonly camera: PerspectiveCamera;
  readonly canvas: HTMLCanvasElement;
  /** Writes the look-at point (the player's head) and returns false when there is no player to photograph. */
  focusPoint(out: PhotoFocus): boolean;
  ground: GroundFn;
  /** Scenery ray test that ignores the player (keeps the camera out of buildings). */
  rayCast: PhotoRayFn;
  /** Renders one frame to the canvas. */
  draw(): void;
}

/**
 * Photo mode on the game side: owns the orbit camera, puts its pose on the game camera just for the draw call (the
 * normal camera rigs never see it, so leaving restores the view exactly) and captures the picture.
 */
export class PhotoSession {
  active = false;
  private readonly cam = new PhotoCamera();
  private readonly focus: PhotoFocus = { x: 0, y: 0, z: 0 };
  private readonly pose = newPhotoPose();
  private readonly savedPos = new Vector3();
  private readonly savedQuat = new Quaternion();
  private readonly look = new Vector3();
  private savedFov = 0;
  private applied = false;

  constructor(private readonly host: PhotoHost) {}

  /** Starts from the current view; false when there is nobody to orbit. */
  enter(): boolean {
    if (!this.host.focusPoint(this.focus)) return false;
    const c = this.host.camera;
    this.cam.reset(this.focus, c.position, c.fov);
    this.active = true;
    return true;
  }

  exit(): void {
    this.active = false;
  }

  rotate(dYaw: number, dPitch: number): void {
    this.cam.rotate(dYaw, dPitch);
  }

  zoom(factor: number): void {
    this.cam.zoom(factor);
  }

  pan(right: number, forward: number, dt: number): void {
    this.cam.pan(right, forward, dt);
  }

  setFov(deg: number): void {
    this.cam.setFov(deg);
  }

  setRoll(deg: number): void {
    this.cam.setRoll(deg * DEG);
  }

  state(hour: number): PhotoState {
    return { fovDeg: this.cam.fovDeg, rollDeg: this.cam.roll / DEG, hour };
  }

  /** Puts the photo pose on the game camera (before drawing). No-op when off. */
  begin(): void {
    if (!this.active || this.applied || !this.host.focusPoint(this.focus)) return;
    const c = this.host.camera;
    this.cam.pose(this.focus, this.host.ground, this.pose, this.host.rayCast);
    const p = this.pose;
    this.savedPos.copy(c.position);
    this.savedQuat.copy(c.quaternion);
    this.savedFov = c.fov;
    c.position.set(p.x, p.y, p.z);
    this.look.set(p.targetX, p.targetY, p.targetZ);
    c.lookAt(this.look);
    if (p.roll !== 0) c.rotateZ(p.roll);
    c.fov = p.fovDeg;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.applied = true;
  }

  /** Gives the game camera back what it had before `begin`. */
  end(): void {
    if (!this.applied) return;
    const c = this.host.camera;
    c.position.copy(this.savedPos);
    c.quaternion.copy(this.savedQuat);
    c.fov = this.savedFov;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.applied = false;
  }

  /** Draws and reads the canvas in the same task, then saves the PNG. False when any step fails. */
  async capture(shot: PhotoShot): Promise<boolean> {
    let composed: HTMLCanvasElement | null;
    try {
      this.host.draw();
      composed = composePhoto(this.host.canvas, shot);
    } catch (err) {
      console.warn('photo capture failed', err);
      return false;
    }
    if (!composed) return false;
    try {
      return await downloadCanvas(composed);
    } catch (err) {
      console.warn('photo download failed', err);
      return false;
    }
  }
}
