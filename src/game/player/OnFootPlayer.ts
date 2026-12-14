import {
  Euler,
  Matrix4,
  Quaternion,
  Vector3,
  type Camera,
  type Group,
  type MeshStandardNodeMaterial,
  type Object3D,
} from 'three/webgpu';
import { CAMERA_TUNING } from '../../content/camera';
import { FOOT_ANIMATION } from '../../content/footAnimation';
import { FOOT_MOVEMENT } from '../../content/footMovement';
import { PLAYER_BALANCE, PLAYER_LOOK, type Look, type WeaponId } from '../../content/combat';
import { CharacterBody } from '../../engine/physics/CharacterBody';
import type { Physics } from '../../engine/physics/Physics';
import { disposeObject } from '../../engine/render/disposeObject';
import { packColor } from '../../engine/render/InstanceBatch';
import { MUZZLE_OFFSET, createWeaponMeshes } from '../factories/createWeaponMesh';
import { DEFAULT_CHARACTER, baseOutfit, type Character } from '../../content/character';
import { playerLook, realisticFor } from '../../content/realisticHumans';
import {
  buildRealisticRig,
  createRealisticPlayerMaterial,
  type RealisticModel,
  type RealisticPlayerMaterial,
} from '../factories/realisticHumans';
import { characterColors, characterLook } from './appearance';
import { JumpAssist, easeStepLag, stepFootVelocity, turnRateForSpeed, type Vel2 } from './footMotion';
import { FootAnimator, type ArmPose, type FootInput, type WeaponHold } from './footAnimator';
import { advanceExit, exitYaw, lerpExit } from './footExit';
import { ViewModel } from './viewModel';
import { WeaponSwap } from './weaponSwap';
import { applyFootPose, buildPlayerRig, createPlayerMaterial, type PlayerRig } from './playerRig';

/** Movement intent for one step, relative to the camera. */
export interface FootIntent {
  readonly forward: number;
  readonly right: number;
  readonly sprint: boolean;
  readonly jump: boolean;
}

/** What the hands hold for a weapon: bare fists, a pistol, or a long gun. */
function holdOf(weapon: WeaponId | null): WeaponHold {
  if (!weapon) return 'none';
  if (weapon === 'fists') return 'fists';
  return weapon === 'pistol' ? 'pistol' : 'long';
}

/** Packed colour slots for a look (skin, hair, top, bottom, shoes, accent, headwear). */
export function lookColors(l: Look): number[] {
  const c = (v: readonly [number, number, number]): number => packColor(v[0], v[1], v[2]);
  return [c(l.skin), c(l.hair), c(l.top), c(l.bottom), c(l.shoes), c(l.accent), c(l.headwear), 0];
}

/** Where the player is parked when not on foot: under the terrain, still drawn so shaders stay compiled. */
const HIDDEN_Y = -500;
/** Frames the parked (hidden) body is still drawn so its shaders are compiled before the player first gets out. */
const WARM_FRAMES = 3;
/** Lowered gun: pitch (rad, negative = down) of a weapon carried in the hand. */
const CARRY_PITCH = -0.55;
const WORLD_UP = new Vector3(0, 1, 0);
/** Yaw rate smoothing (1/s). */
const YAW_RATE_EASE = 18;

/**
 * The protagonist on foot: a Rapier character capsule, a skinned skeleton body driven by a procedural pose solver
 * (`FootAnimator`) and the gun in the right hand. Simulated at the fixed step, interpolated when rendered.
 */
export class OnFootPlayer {
  readonly character: CharacterBody;
  private rig: PlayerRig;
  private readonly material: MeshStandardNodeMaterial;
  /** Realistic bodies (ADR-045, `?chars=real`); empty = the procedural body for every outfit. */
  private realistic: { readonly model: RealisticModel; readonly material: RealisticPlayerMaterial }[] = [];
  private look: Character | null = null;
  private readonly animator = new FootAnimator();
  private readonly input: FootInput = {
    speed: 0,
    forwardSpeed: 0,
    rightSpeed: 0,
    yawRate: 0,
    grounded: true,
    verticalSpeed: 0,
    landings: 0,
    landSpeed: 0,
    crouched: false,
    sprinting: false,
    armPose: 'none',
    aimPitch: 0,
    downTime: -1,
    hold: 'none',
    punch: -1,
    lookYaw: 0,
    lookPitch: 0,
    exit: -1,
    swap: -1,
  };
  /** Weapon swap timeline, the weapon seen on the previous frame, and whether there was one (false after a teleport). */
  private readonly swap = new WeaponSwap();
  private lastWeapon: WeaponId | null = null;
  private weaponKnown = false;
  private readonly handPos = new Vector3();
  private readonly leftHandPos = new Vector3();
  private readonly carryBack = new Vector3();
  private readonly carryRight = new Vector3();
  private readonly carryUp = new Vector3();
  private readonly basis = new Matrix4();
  private readonly aimEuler = new Euler();
  private readonly carryQuat = new Quaternion();
  private readonly aimQuat = new Quaternion();
  /** Seconds into the current punch, or −1. */
  private punchT = -1;
  private punching = false;
  private yawRate = 0;
  private lastYaw = 0;
  /** Yaw at the start of the last fixed step, and the interpolated yaw drawn this frame. */
  private prevYaw = 0;
  private renderYaw = 0;
  /** Frames drawn while parked out of sight (see `render`). */
  private parkedFrames = 0;
  private readonly guns: Record<WeaponId, Group>;
  /** The guns as a list, so the per-frame loop doesn't allocate. */
  private readonly gunList: ReadonlyArray<readonly [WeaponId, Group]>;
  private readonly root: Object3D;
  private readonly prev = new Vector3();
  private readonly cur = new Vector3();
  readonly renderFeet = new Vector3();
  yaw = 0;
  private speed = 0;
  /** Simulated horizontal velocity (m/s): accelerates towards the commanded pace. */
  private readonly motion: Vel2 = { x: 0, z: 0 };
  private readonly jumpAssist = new JumpAssist(FOOT_MOVEMENT.coyoteTime, FOOT_MOVEMENT.jumpBuffer);
  active = false;
  /** Crouch wanted (C). Stays true while there is no room to stand; `step` reconciles it with the capsule. */
  crouched = false;
  /** True while crouch was released but a low ceiling keeps the player down. */
  standBlocked = false;
  private capsuleCrouched = false;
  /** Seconds since knocked out, or −1. */
  downTime = -1;
  /** The third-person camera is inside the head's space (tight corner): body and gun are not drawn. */
  hiddenByCamera = false;
  private readonly muzzleLocal = new Vector3();
  private readonly viewOffset = new Vector3();
  private readonly viewModel = new ViewModel();
  private readonly viewEuler = new Euler();
  private readonly viewQuat = new Quaternion();
  private viewWasOn = false;
  /** Actual horizontal velocity over the last fixed step (m/s), from the capsule's displacement (walls stop it). */
  readonly velocity = { x: 0, z: 0 };
  /** Landings so far (counts up each time the capsule touches down after being airborne). */
  landings = 0;
  /** Downward speed (m/s, positive) at the most recent landing. */
  lastLandSpeed = 0;
  private stepDt = 0;
  /** Drawn height minus capsule height (m) at the previous and current fixed step: a stair snap being eased out. */
  private prevStepLag = 0;
  private stepLag = 0;
  private wasGrounded = true;
  /** Grounded before and after the last fixed step: a height change then is a stair snap or a slope, not a fall. */
  private snapCandidate = false;
  private fallSpeed = 0;
  /** Step-out of a car: progress (0..1) or −1, the seat it starts from, and whether the player moved to cut it short. */
  private exitProgress = -1;
  private exitCancelled = false;
  private exitSeatYaw = 0;
  private readonly exitSeat = new Vector3();
  private readonly exitPos = new Vector3();

  constructor(physics: Physics, root: Object3D) {
    this.root = root;
    this.material = createPlayerMaterial();
    this.character = new CharacterBody(physics, 0, HIDDEN_Y, 0);
    this.character.setEnabled(false);
    this.rig = buildPlayerRig(PLAYER_LOOK.outfit, {}, lookColors(PLAYER_LOOK), this.material);
    this.animator.shoulderGap = this.rig.shoulderGap;
    this.animator.legLimit = this.rig.legLimit;
    this.animator.hipGap = this.rig.hipGap;
    root.add(this.rig.mesh);
    this.guns = createWeaponMeshes();
    this.gunList = Object.entries(this.guns) as Array<[WeaponId, Group]>;
    for (const g of Object.values(this.guns)) {
      g.position.set(0, HIDDEN_Y, 0);
      root.add(g);
    }
    this.place(0, HIDDEN_Y, 0, 0);
  }

  /** Dresses the player as a saved character (rebuilds the model when outfit, hair or moustache change). */
  setLook(c: Character): void {
    this.look = c;
    const old = this.rig;
    const spec = realisticFor(c.outfit);
    const real = spec && this.realistic.find((r) => r.model.id === spec.id);
    real?.material.setColors(characterColors(c));
    real?.material.wear();
    this.rig = real
      ? buildRealisticRig(real.model, real.material.material, playerLook(spec, c))
      : buildPlayerRig(baseOutfit(c.outfit), characterLook(c), characterColors(c), this.material);
    this.animator.shoulderGap = this.rig.shoulderGap;
    this.animator.legLimit = this.rig.legLimit;
    this.animator.hipGap = this.rig.hipGap;
    this.rig.mesh.position.copy(old.mesh.position);
    this.rig.mesh.rotation.y = old.mesh.rotation.y;
    this.rig.mesh.visible = old.mesh.visible;
    this.root.add(this.rig.mesh);
    this.root.remove(old.mesh);
    old.dispose();
  }

  /**
   * Switch `?chars=real` (ADR-045): outfits with a realistic model wear it from now on, tinted with the creator's
   * colours; the others (tracksuit) keep the procedural body.
   */
  useRealistic(models: readonly RealisticModel[]): void {
    const fresh = models.filter((m) => !this.realistic.some((r) => r.model.id === m.id));
    if (fresh.length === 0) return;
    // Models already worn keep their material, so the second batch (the rest of the cast) never rebuilds the body.
    this.realistic = [
      ...this.realistic,
      ...fresh.map((model) => ({ model, material: createRealisticPlayerMaterial(model) })),
    ];
    this.setLook(this.look ?? DEFAULT_CHARACTER);
  }

  /** True once the saved outfit's realistic body is worn (probe: no procedural-to-realistic pop after the HUD). */
  get wearsRealistic(): boolean {
    const spec = realisticFor((this.look ?? DEFAULT_CHARACTER).outfit);
    return spec !== undefined && this.realistic.some((r) => r.model.id === spec.id);
  }

  get position(): Vector3 {
    return this.cur;
  }

  get moving(): boolean {
    return this.speed > 0.5;
  }

  /** The animated gait's phase (rad, growing; a foot lands at π/2 + kπ). */
  get gaitPhase(): number {
    return this.animator.pose.phase;
  }

  get horizontalSpeed(): number {
    return this.speed;
  }

  /** Shows the player at (x, y, z) on foot, or hides it (in a car / flying) when `active` is false. */
  setActive(active: boolean, x = 0, y = HIDDEN_Y, z = 0, yaw = this.yaw): void {
    this.active = active;
    this.character.setEnabled(active);
    this.downTime = -1;
    this.exitProgress = -1;
    this.place(active ? x : 0, active ? y : HIDDEN_Y, active ? z : 0, yaw);
  }

  /**
   * Plays the step-out animation (render only): the body starts seated at (seatX, seatY, seatZ) facing `seatYaw` and
   * swings out to where the capsule already stands. Call right after `setActive(true, ...)`.
   */
  playExit(seatX: number, seatY: number, seatZ: number, seatYaw: number): void {
    this.exitSeat.set(seatX, seatY, seatZ);
    this.exitSeatYaw = seatYaw;
    this.exitProgress = 0;
    this.exitCancelled = false;
  }

  private place(x: number, y: number, z: number, yaw: number): void {
    this.exitProgress = -1;
    this.character.setHeight(FOOT_MOVEMENT.standHeight);
    this.capsuleCrouched = false;
    this.standBlocked = false;
    this.swap.cancel();
    this.weaponKnown = false;
    this.character.teleport(x, y, z);
    this.cur.set(x, y, z);
    this.prev.copy(this.cur);
    this.renderFeet.copy(this.cur);
    this.yaw = yaw;
    this.prevYaw = yaw;
    this.renderYaw = yaw;
    this.lastYaw = yaw;
    this.yawRate = 0;
    this.animator.reset();
    this.speed = 0;
    this.motion.x = 0;
    this.motion.z = 0;
    this.jumpAssist.reset();
    this.velocity.x = 0;
    this.velocity.z = 0;
    this.stepDt = 0;
    this.prevStepLag = 0;
    this.stepLag = 0;
    this.wasGrounded = true;
    this.snapCandidate = false;
    this.fallSpeed = 0;
  }

  /**
   * One fixed step. With `faceCamera` (aiming, weapon raised, first person) the body turns to the camera yaw at a
   * bounded rate (strafing); otherwise it turns towards where it walks. `aimSlow` (aim button held) selects the slow
   * aim-walk pace; facing the camera alone never slows the player.
   */
  step(dt: number, intent: FootIntent, cameraYaw: number, faceCamera: boolean, aimSlow: boolean): void {
    this.prev.copy(this.cur);
    this.prevYaw = this.yaw;
    this.stepDt = 0;
    if (!this.active) return;
    this.stepDt = dt;
    const b = PLAYER_BALANCE;
    let f = intent.forward;
    let r = intent.right;
    const down = this.downTime >= 0;
    if (down) {
      f = 0;
      r = 0;
    }
    if (this.exitProgress >= 0 && (f !== 0 || r !== 0 || intent.jump)) this.exitCancelled = true;
    const len = Math.hypot(f, r);
    if (len > 1) {
      f /= len;
      r /= len;
    }
    // Jumping out of a crouch just stands up (not while knocked out).
    const crouchedBefore = this.crouched;
    if (intent.jump && crouchedBefore && !down) this.crouched = false;
    this.reconcileCrouch();
    const pace = this.capsuleCrouched
      ? b.crouchSpeed
      : aimSlow
        ? b.aimWalkSpeed
        : intent.sprint
          ? b.sprintSpeed
          : b.runSpeed;
    // Camera-relative: forward is (−sin yaw, −cos yaw), right is (cos yaw, −sin yaw).
    const s = Math.sin(cameraYaw);
    const c = Math.cos(cameraYaw);
    const tx = (-s * f + c * r) * pace;
    const tz = (-c * f - s * r) * pace;
    stepFootVelocity(this.motion, tx, tz, dt, this.character.grounded, FOOT_MOVEMENT);
    const vx = this.motion.x;
    const vz = this.motion.z;
    // Knocked out: no jump, not even one pressed just before going down.
    if (down) this.jumpAssist.reset();
    const pressed = intent.jump && !down && !crouchedBefore;
    const jump = this.jumpAssist.step(dt, this.character.grounded, pressed);
    this.fallSpeed = Math.max(0, -this.character.verticalSpeed);
    this.character.move(dt, vx, vz, jump, b.jumpSpeed, true);
    const grounded = this.character.grounded;
    if (grounded && !this.wasGrounded) {
      this.landings++;
      this.lastLandSpeed = this.fallSpeed;
    }
    this.snapCandidate = this.wasGrounded && grounded;
    this.wasGrounded = grounded;
    const target = faceCamera ? cameraYaw : Math.hypot(vx, vz) > 0.3 ? Math.atan2(-vx, -vz) : this.yaw;
    let d = target - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.speed = Math.hypot(vx, vz);
    const rate = faceCamera ? CAMERA_TUNING.faceTurnRate : turnRateForSpeed(this.speed, FOOT_MOVEMENT);
    this.yaw += Math.sign(d) * Math.min(Math.abs(d), rate * dt);
    if (this.downTime >= 0) this.downTime += dt;
  }

  /** Shrinks the capsule when crouching; stands up only when there is room, otherwise the player stays crouched. */
  private reconcileCrouch(): void {
    if (this.crouched && !this.capsuleCrouched) {
      this.character.setHeight(FOOT_MOVEMENT.crouchHeight);
      this.capsuleCrouched = true;
    } else if (!this.crouched && this.capsuleCrouched) {
      if (this.character.canStand(FOOT_MOVEMENT.standHeight)) {
        this.character.setHeight(FOOT_MOVEMENT.standHeight);
        this.capsuleCrouched = false;
        this.standBlocked = false;
      } else {
        this.crouched = true;
        this.standBlocked = true;
      }
    } else this.standBlocked = false;
  }

  /** After the physics step: the capsule's new feet position becomes the interpolation target. */
  afterPhysics(): void {
    if (!this.active) return;
    this.cur.set(this.character.feet.x, this.character.feet.y, this.character.feet.z);
    this.prevStepLag = this.stepLag;
    if (this.stepDt > 0) {
      this.velocity.x = (this.cur.x - this.prev.x) / this.stepDt;
      this.velocity.z = (this.cur.z - this.prev.z) / this.stepDt;
      const m = FOOT_MOVEMENT;
      const dy = this.cur.y - this.prev.y;
      const run = Math.hypot(this.cur.x - this.prev.x, this.cur.z - this.prev.z);
      const snapped = this.snapCandidate && Math.abs(dy) > 0.02 + run * m.stepSnapGrade;
      this.stepLag = easeStepLag(this.stepLag, snapped ? dy : 0, this.stepDt, m.stepEaseRate, m.stepLagMax);
    }
  }

  /** Body yaw drawn this frame (interpolated between fixed steps, like the feet). */
  get renderedYaw(): number {
    return this.renderYaw;
  }

  /** Interpolated feet position for this frame (call before the camera and `render`). */
  interpolate(alpha: number): Vector3 {
    const d = this.yaw - this.prevYaw;
    this.renderYaw = this.prevYaw + Math.atan2(Math.sin(d), Math.cos(d)) * alpha;
    this.renderFeet.lerpVectors(this.prev, this.cur, alpha);
    this.renderFeet.y += this.prevStepLag + (this.stepLag - this.prevStepLag) * alpha;
    return this.renderFeet;
  }

  /**
   * Draws the interpolated player with `weapon` in hand (raised while `aimPose`). With `eye` (first person) the
   * body is hidden and the gun is held in front of that camera instead (`sights`: aim button held, so the gun is
   * centred; otherwise it rides at the hip). `aimPitch` (rad, + = up) tilts the aim.
   */
  render(
    dt: number,
    weapon: WeaponId | null,
    pose: ArmPose,
    eye: Camera | null = null,
    aimPitch = 0,
    cameraYaw: number | null = null,
    sights = false,
  ): void {
    const mesh = this.rig.mesh;
    // Parked (in a car, flying): drawn under the map for a few frames so its shaders compile, then skipped.
    if (!this.active && this.parkedFrames >= WARM_FRAMES) {
      mesh.visible = false;
      for (const [, g] of this.gunList) g.visible = false;
      return;
    }
    this.parkedFrames = this.active ? 0 : this.parkedFrames + 1;
    const p = this.renderFeet;
    const aimPose = pose !== 'none' && this.downTime < 0;
    if (!this.active || this.downTime >= 0) this.swap.cancel();
    else if (this.weaponKnown && weapon !== this.lastWeapon) this.swap.change(this.lastWeapon, weapon);
    this.lastWeapon = weapon;
    this.weaponKnown = true;
    this.swap.update(dt, aimPose);
    // The gun in hand: the old one while it lowers, the new one once it raises.
    const shown = this.swap.shown(weapon);
    this.solve(dt, shown, pose, aimPitch, cameraYaw, this.swap.level);
    if (this.downTime >= 0) this.exitProgress = -1;
    if (this.exitProgress >= 0) {
      this.exitProgress = advanceExit(this.exitProgress, dt, this.exitCancelled, FOOT_ANIMATION.exit);
      if (this.exitProgress >= 1) this.exitProgress = -1;
    }
    if (this.exitProgress >= 0) {
      const x = FOOT_ANIMATION.exit;
      mesh.position.copy(lerpExit(this.exitPos, this.exitSeat, p, this.exitProgress));
      mesh.rotation.y = exitYaw(this.exitSeatYaw, this.renderYaw, this.exitProgress, x.doorTurn);
    } else {
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.y = this.renderYaw;
    }
    mesh.visible = !this.hiddenByCamera && !(eye && this.downTime < 0);
    applyFootPose(this.rig, this.animator.pose);
    mesh.updateMatrixWorld(true);
    this.rig.bones.handR.getWorldPosition(this.handPos);
    const gunAim = this.animator.pose.gunAim;
    const long = holdOf(shown) === 'long';
    if (long) this.rig.bones.handL.getWorldPosition(this.leftHandPos);
    const carryPitch = CARRY_PITCH + (FOOT_ANIMATION.swap.gunPitch - CARRY_PITCH) * this.animator.pose.swap;

    let viewActive = false;
    for (const [id, g] of this.gunList) {
      const show = this.active && id === shown && id !== 'fists' && this.downTime < 0 && !this.hiddenByCamera;
      g.visible = true;
      if (!show) {
        g.position.set(p.x, HIDDEN_Y, p.z);
        continue;
      }
      if (eye) {
        // View model: lower right at the hip, centred under the crosshair when aiming.
        const vm = this.viewModel.update(dt, {
          weapon: id,
          aiming: sights && aimPose,
          speed: this.speed,
          yaw: this.viewEuler.setFromQuaternion(eye.quaternion, 'YXZ').y,
          pitch: this.viewEuler.x,
          landings: this.landings,
          landSpeed: this.lastLandSpeed,
          swap: this.swap.level,
        });
        this.viewOffset.set(vm.x, vm.y, vm.z);
        g.position.copy(this.viewOffset).applyQuaternion(eye.quaternion).add(eye.position);
        this.viewQuat.setFromEuler(this.viewEuler.set(vm.pitch, vm.yaw, vm.roll, 'YXZ'));
        g.quaternion.copy(eye.quaternion).multiply(this.viewQuat);
        viewActive = true;
        continue;
      }
      g.position.copy(this.handPos);
      this.aimQuat.setFromEuler(this.aimEuler.set(aimPitch, this.renderYaw, 0, 'YXZ'));
      if (long) this.carryFromHands();
      else this.carryQuat.setFromEuler(this.aimEuler.set(carryPitch, this.renderYaw, 0, 'YXZ'));
      g.quaternion.copy(this.carryQuat).slerp(this.aimQuat, aimPose ? gunAim : 0);
    }
    if (this.viewWasOn && !viewActive) this.viewModel.reset();
    this.viewWasOn = viewActive;
  }

  /** A shot was fired: the first-person gun kicks back (`degrees` is the camera kick). */
  kick(degrees: number): void {
    this.viewModel.kick(degrees);
  }

  /** A long gun carried low: the grip is at the right hand and the barrel points at the left hand (on the foregrip). */
  private carryFromHands(): void {
    const back = this.carryBack.subVectors(this.handPos, this.leftHandPos);
    if (back.lengthSq() < 1e-8) back.set(Math.sin(this.renderYaw), 0, Math.cos(this.renderYaw));
    back.normalize();
    // The gun's +Z runs from the foregrip back to the grip; its up stays as close to the world's as that allows.
    const right = this.carryRight.crossVectors(WORLD_UP, back);
    if (right.lengthSq() < 1e-8) right.set(Math.cos(this.renderYaw), 0, -Math.sin(this.renderYaw));
    right.normalize();
    this.carryUp.crossVectors(back, right);
    this.basis.makeBasis(right, this.carryUp, back);
    this.carryQuat.setFromRotationMatrix(this.basis);
  }

  /** Feeds the telemetry to the pose solver (body-frame velocity, yaw rate, landings, crouch, aim, hold, look). */
  private solve(
    dt: number,
    weapon: WeaponId | null,
    pose: ArmPose,
    aimPitch: number,
    cameraYaw: number | null,
    swap: number,
  ): void {
    const inp = this.input;
    if (dt > 1e-4) {
      let dy = this.renderYaw - this.lastYaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yawRate += (dy / dt - this.yawRate) * (1 - Math.exp(-YAW_RATE_EASE * dt));
    }
    this.lastYaw = this.renderYaw;
    const s = Math.sin(this.renderYaw);
    const c = Math.cos(this.renderYaw);
    // Forward is (−sin yaw, −cos yaw), right is (cos yaw, −sin yaw).
    inp.forwardSpeed = -s * this.velocity.x - c * this.velocity.z;
    inp.rightSpeed = c * this.velocity.x - s * this.velocity.z;
    inp.speed = Math.hypot(this.velocity.x, this.velocity.z);
    inp.yawRate = this.yawRate;
    inp.grounded = this.character.grounded;
    inp.verticalSpeed = this.character.verticalSpeed;
    inp.landings = this.landings;
    inp.landSpeed = this.lastLandSpeed;
    inp.crouched = this.crouched;
    inp.sprinting = inp.speed > (PLAYER_BALANCE.runSpeed + PLAYER_BALANCE.sprintSpeed) / 2;
    inp.armPose = this.downTime < 0 ? pose : 'none';
    inp.aimPitch = aimPitch;
    inp.downTime = this.downTime;
    inp.hold = holdOf(weapon);
    inp.punch = this.stepPunch(dt, inp.hold === 'fists' && inp.armPose === 'oneHand');
    inp.lookYaw =
      cameraYaw === null ? 0 : Math.atan2(Math.sin(cameraYaw - this.renderYaw), Math.cos(cameraYaw - this.renderYaw));
    inp.lookPitch = aimPitch;
    inp.exit = this.exitProgress;
    inp.swap = swap;
    this.animator.update(inp, dt);
  }

  /** Punch progress (0..1) from the rising edge of "fists thrown"; −1 between punches. */
  private stepPunch(dt: number, thrown: boolean): number {
    const duration = FOOT_ANIMATION.fists.punchDuration;
    if (thrown && !this.punching) this.punchT = 0;
    else if (this.punchT >= 0) this.punchT += dt;
    this.punching = thrown;
    if (this.punchT >= duration) this.punchT = -1;
    return this.punchT < 0 ? -1 : this.punchT / duration;
  }

  /** World position of the current gun's muzzle (falls back to the chest without a gun). */
  muzzle(weapon: WeaponId | null, out: Vector3): Vector3 {
    const g = weapon ? this.guns[weapon] : null;
    if (!g || g.position.y < HIDDEN_Y + 10) return out.set(this.cur.x, this.cur.y + 1.35, this.cur.z);
    this.muzzleLocal.set(0, 0.055, -(weapon ? MUZZLE_OFFSET[weapon] : 0));
    g.updateMatrixWorld();
    return out.copy(this.muzzleLocal).applyMatrix4(g.matrixWorld);
  }

  dispose(): void {
    this.root.remove(this.rig.mesh);
    this.rig.dispose();
    this.material.dispose();
    for (const r of this.realistic) r.material.material.dispose();
    for (const g of Object.values(this.guns)) {
      this.root.remove(g);
      disposeObject(g, { materials: true });
    }
    this.character.dispose();
  }
}
