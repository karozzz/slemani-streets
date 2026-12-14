import type * as RAPIER from '@dimforge/rapier3d';
import { PASS_CAR_BARRIERS, type Physics } from './Physics';

export interface CharacterShape {
  /** Capsule radius (m). */
  readonly radius: number;
  /** Total standing height (m), feet to head. */
  readonly height: number;
}

/** Stronger than real gravity: on-foot jumps feel snappy instead of floaty. */
const GRAVITY = 9.81 * 1.7;
const MAX_FALL_SPEED = 40;
/** Curbs and steps up to this height are climbed without jumping. */
const STEP_HEIGHT = 0.38;
/** A contact normal this close to up (cos of the angle, ~45 degrees) is ground for the stall retry in `move`. */
const GROUND_NORMAL_Y = 0.7;

/** The stand-up probe is slimmed and lifted by these (m) so the floor and walls it merely touches don't block it. */
const PROBE_SKIN = 0.03;
const PROBE_LIFT = 0.04;

/**
 * A walking character (player or police officer) on Rapier's kinematic character controller: a capsule that
 * slides along walls, climbs curbs and steps, snaps to the ground going downhill, and falls with gravity.
 * Positions are the feet (bottom of the capsule).
 */
export class CharacterBody {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController;
  /** Current total capsule height (m): `shape.height` unless `setHeight` shrank it. */
  private height: number;
  private vy = 0;
  private onGround = false;
  readonly feet = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly physics: Physics,
    x: number,
    y: number,
    z: number,
    readonly shape: CharacterShape = { radius: 0.3, height: 1.75 },
  ) {
    const R = physics.rapier;
    this.height = shape.height;
    this.body = physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + shape.height / 2, z),
    );
    this.collider = physics.world.createCollider(
      R.ColliderDesc.capsule(shape.height / 2 - shape.radius, shape.radius),
      this.body,
    );
    this.controller = physics.world.createCharacterController(0.02);
    this.controller.enableAutostep(STEP_HEIGHT, 0.15, false);
    this.controller.enableSnapToGround(0.4);
    this.controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((40 * Math.PI) / 180);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.feet.x = x;
    this.feet.y = y;
    this.feet.z = z;
  }

  get grounded(): boolean {
    return this.onGround;
  }

  get verticalSpeed(): number {
    return this.vy;
  }

  /**
   * Moves with horizontal velocity (vx, vz) m/s for `dt` seconds, applying gravity; `jump` (when grounded) sets the
   * upward speed (`airJump` allows it while airborne, for coyote time and jump buffering decided by the caller).
   * Call before the physics step; the body reaches the new position on that step.
   */
  move(dt: number, vx: number, vz: number, jump: boolean, jumpSpeed: number, airJump = false): void {
    if ((this.onGround || airJump) && jump) this.vy = jumpSpeed;
    else if (this.onGround && this.vy < 0) this.vy = -1;
    this.vy = Math.max(-MAX_FALL_SPEED, this.vy - GRAVITY * dt);
    this.controller.computeColliderMovement(
      this.collider,
      { x: vx * dt, y: this.vy * dt, z: vz * dt },
      this.physics.rapier.QueryFilterFlags.EXCLUDE_SENSORS,
      PASS_CAR_BARRIERS,
    );
    let m = this.controller.computedMovement();
    this.onGround = this.controller.computedGrounded();
    // Rapier's controller now and then stops at its first ground contact (normal straight up, ~1 mm in) and drops the
    // rest of the step instead of sliding along the ground: a lost step every metre or so, seen as a stutter. When only
    // ground was touched and most of the step is missing, move again horizontally; walls still stop the body.
    const wantX = vx * dt;
    const wantZ = vz * dt;
    if (this.onGround && Math.hypot(m.x, m.z) < 0.5 * Math.hypot(wantX, wantZ) && this.groundStall()) {
      const dy = m.y;
      this.controller.computeColliderMovement(
        this.collider,
        { x: wantX, y: 0, z: wantZ },
        this.physics.rapier.QueryFilterFlags.EXCLUDE_SENSORS,
        PASS_CAR_BARRIERS,
      );
      const m2 = this.controller.computedMovement();
      m = { x: m2.x, y: m2.y + dy, z: m2.z };
    }
    if (this.onGround && this.vy < 0) this.vy = 0;
    // Hit a ceiling while rising: stop going up.
    if (this.vy > 0 && m.y < this.vy * dt * 0.5) this.vy = 0;
    const t = this.body.translation();
    const nx = t.x + m.x;
    const ny = t.y + m.y;
    const nz = t.z + m.z;
    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    this.feet.x = nx;
    this.feet.y = ny - this.height / 2;
    this.feet.z = nz;
  }

  /**
   * Rapier's stall: every contact of the step is static ground (normal within ~45 degrees of up, on a collider with
   * no body or a fixed one), yet most of the horizontal step was left unapplied.
   */
  private groundStall(): boolean {
    const n = this.controller.numComputedCollisions();
    for (let i = 0; i < n; i++) {
      const c = this.controller.computedCollision(i);
      if (!c || c.normal1.y < GROUND_NORMAL_Y) return false;
      const body = c.collider?.parent();
      if (body && !body.isFixed()) return false;
    }
    return n > 0;
  }

  /** Puts the character's feet at (x, y, z) immediately. */
  teleport(x: number, y: number, z: number): void {
    this.body.setTranslation({ x, y: y + this.height / 2, z }, true);
    this.body.setNextKinematicTranslation({ x, y: y + this.height / 2, z });
    this.vy = 0;
    this.onGround = false;
    this.feet.x = x;
    this.feet.y = y;
    this.feet.z = z;
  }

  /**
   * Swaps the capsule to a new total height (m) keeping the feet where they are (crouching shrinks it from the top).
   * Callers that grow it again should check `canStand` first.
   */
  setHeight(height: number): void {
    if (height === this.height) return;
    const t = this.body.translation();
    const y = t.y + (height - this.height) / 2;
    this.height = height;
    this.collider.setHalfHeight(Math.max(0, height / 2 - this.shape.radius));
    this.body.setTranslation({ x: t.x, y, z: t.z }, true);
    this.body.setNextKinematicTranslation({ x: t.x, y, z: t.z });
  }

  /** True when a capsule of `fullHeight` fits at the current feet position (nothing solid overlaps it). */
  canStand(fullHeight: number): boolean {
    const R = this.physics.rapier;
    const r = this.shape.radius - PROBE_SKIN;
    const h = fullHeight - 2 * PROBE_LIFT;
    const probe = new R.Capsule(Math.max(0, h / 2 - r), r);
    let blocked = false;
    this.physics.world.intersectionsWithShape(
      { x: this.feet.x, y: this.feet.y + PROBE_LIFT + h / 2, z: this.feet.z },
      { x: 0, y: 0, z: 0, w: 1 },
      probe,
      () => {
        blocked = true;
        return false;
      },
      R.QueryFilterFlags.EXCLUDE_SENSORS,
      PASS_CAR_BARRIERS,
      undefined,
      this.body,
    );
    return !blocked;
  }

  /** Disabled characters (player in a car) don't collide or block rays. */
  setEnabled(enabled: boolean): void {
    this.body.setEnabled(enabled);
  }

  dispose(): void {
    this.physics.world.removeCharacterController(this.controller);
    this.physics.world.removeRigidBody(this.body);
  }
}
