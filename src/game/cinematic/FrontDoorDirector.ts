import { FRONT_DOOR } from '../../content/frontDoor';
import { approach, blendPose, blendShot, easeInOut, orbitPose, portraitPose, type Pose, type Vec3 } from './shots';

/** What the director is filming. `glide` hands the camera over to the game's own (live) camera. */
export type Shot = 'none' | 'title' | 'studio' | 'establish' | 'glide';

export type DirectorEvent = 'establishDone' | 'glideDone';

/**
 * The front door's camera (ADR-032): owns the shot timeline and returns the pose the game should render with each
 * frame, or null when the game's own camera is in charge. Holds no three.js objects, so it is easy to test.
 */
export class FrontDoorDirector {
  shot: Shot = 'none';
  private time = 0;
  private center: Vec3 = { x: 0, y: 0, z: 0 };
  private heading = 0;
  private reducedMotion = false;
  // Studio.
  private feet: Vec3 = { x: 0, y: 0, z: 0 };
  private yaw = 0;
  private turn = 0;
  private turnGoal = 0;
  private zoom = 0;
  private zoomGoal = 0;
  // Glide.
  private from: Pose | null = null;
  private duration = 1;
  private last: Pose | null = null;

  get active(): boolean {
    return this.shot !== 'none';
  }

  setReducedMotion(on: boolean): void {
    this.reducedMotion = on;
  }

  /** The slow flyover behind the title menu, circling `center`. */
  title(center: Vec3): void {
    this.shot = 'title';
    this.center = { ...center };
    this.heading = FRONT_DOOR.title.startHeading;
    this.time = 0;
  }

  /** The character studio: the camera faces the character (`setSubject` every frame). */
  studio(): void {
    this.shot = 'studio';
    this.turn = this.turnGoal = 0;
    this.zoom = this.zoomGoal = 0;
  }

  /** Studio: where the character stands and the way they face (three.js yaw). */
  setSubject(feet: Vec3, yaw: number): void {
    this.feet.x = feet.x;
    this.feet.y = feet.y;
    this.feet.z = feet.z;
    this.yaw = yaw;
  }

  /** Studio: 0 = whole body, 1 = face. */
  setZoom(k: number): void {
    this.zoomGoal = Math.min(1, Math.max(0, k));
  }

  get zoomLevel(): number {
    return this.zoomGoal;
  }

  /** Studio: turns the view around the character (drag), in radians. */
  addTurn(radians: number): void {
    this.turnGoal += radians;
  }

  /** Back to the front view the short way round (dragging may have wound up several whole turns). */
  resetView(): void {
    const turns = Math.round(this.turn / (Math.PI * 2));
    this.turn -= turns * Math.PI * 2;
    this.turnGoal = 0;
    this.zoomGoal = 0;
  }

  /** The intro's establishing shot: high over `center`, drifting slowly; ends with `establishDone`. */
  establish(center: Vec3, headingDeg: number): void {
    this.shot = 'establish';
    this.center = { ...center };
    this.heading = headingDeg;
    this.time = 0;
  }

  /** Glides from the current pose to the game's live camera over `seconds`; ends with `glideDone`. */
  glide(seconds: number): void {
    this.from = this.last;
    this.shot = this.from ? 'glide' : 'none';
    this.duration = Math.max(0.01, seconds);
    this.time = 0;
  }

  stop(): void {
    this.shot = 'none';
    this.from = null;
  }

  /**
   * Advances the timeline. `live` is the pose the game's camera would have this frame (used by the glide),
   * `aspect` the view's, `shift` the studio's sideways framing (fraction of the width, + = character to the right).
   */
  update(dt: number, live: Pose, aspect: number, shift: number, events: DirectorEvent[]): Pose | null {
    this.time += dt;
    let pose: Pose | null = null;
    switch (this.shot) {
      case 'none':
        break;
      case 'title': {
        const t = FRONT_DOOR.title;
        this.heading += (this.reducedMotion ? t.reducedSpeed : t.speed) * dt;
        pose = orbitPose(this.center, t, this.heading, this.reducedMotion ? 0 : this.time, 55);
        break;
      }
      case 'studio': {
        const s = FRONT_DOOR.studio;
        this.turn = approach(this.turn, this.turnGoal, s.ease, dt);
        this.zoom = approach(this.zoom, this.zoomGoal, s.ease, dt);
        const shot = blendShot(s.body, s.face, easeInOut(this.zoom));
        pose = portraitPose(this.feet, this.yaw, this.turn, shot, aspect, shift * (1 - this.zoom * 0.5));
        break;
      }
      case 'establish': {
        const e = FRONT_DOOR.intro;
        const drift = this.reducedMotion ? 0 : e.drift;
        const orbit = { radius: e.distance, height: e.height, pitch: e.pitch, bob: 0, bobPeriod: 1 };
        pose = orbitPose(this.center, orbit, this.heading + drift * this.time, 0, 50);
        if (this.time >= e.establish) events.push('establishDone');
        break;
      }
      case 'glide': {
        const k = easeInOut(this.time / this.duration);
        pose = this.from ? blendPose(this.from, live, k) : null;
        if (this.time >= this.duration) {
          this.stop();
          pose = null;
          events.push('glideDone');
        }
        break;
      }
    }
    this.last = pose ?? live;
    return pose;
  }
}
