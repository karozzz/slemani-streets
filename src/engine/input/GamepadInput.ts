import { virtualControls } from './VirtualControls';

/**
 * Xbox-style controller (Gamepad API "standard" mapping) for play. Held and analog inputs go to `padControls`, which
 * the drive/foot/move readers merge with keyboard and touch; taps reuse the one-shot `virtualControls` flags.
 * Menus (pause, map) keep their keyboard handlers: Menu and View send Escape and M, D-pad down and left send the
 * feature keys B and J, D-pad right changes the car camera, R3 held looks behind while driving, and the front door's gamepad navigation drives the open menu.
 */
export interface PadControls {
  /** Left stick, -1..1 (forward is +moveY). */
  moveX: number;
  moveY: number;
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  horn: boolean;
  fire: boolean;
  aim: boolean;
  sprint: boolean;
  /** Left stick only part way over: walk instead of jog. */
  walk: boolean;
  /** R3 held while driving: the camera looks out of the back window. */
  lookBehind: boolean;
  /** RB held past the wheel hold time: the weapon wheel is open, pointed with the right stick (−1..1). */
  wheel: boolean;
  wheelX: number;
  wheelY: number;
  /** B while the wheel is open: close it without a choice; readers clear it. */
  wheelCancel: boolean;
  /** Seconds RB has been held (a short tap still steps to the next weapon on release). */
  shoulderHeld: number;
}

export const padControls: PadControls = {
  moveX: 0,
  moveY: 0,
  steer: 0,
  throttle: 0,
  brake: 0,
  handbrake: false,
  horn: false,
  fire: false,
  aim: false,
  sprint: false,
  walk: false,
  lookBehind: false,
  wheel: false,
  wheelX: 0,
  wheelY: 0,
  wheelCancel: false,
  shoulderHeld: 0,
};

const IDLE: Readonly<PadControls> = { ...padControls };

/** Standard-mapping button indices. */
export const PAD = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  view: 8,
  menu: 9,
  l3: 10,
  r3: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;

const DEAD_ZONE = 0.15;
/** Steering: a smaller dead zone (the wheel must answer early) and an exponent for fine control near centre. */
const STEER_DEAD_ZONE = 0.08;
const STEER_EXPONENT = 1.6;
/** Left stick tilt below this walks (on foot). */
const WALK_TILT = 0.55;
/** Right stick at full tilt turns the camera this fast; the touch look scale is 0.006 rad per px. */
const LOOK_RAD_PER_S = 3.2;
const TOUCH_LOOK_RAD_PER_PX = 0.006;

/** Radial dead zone, rescaled so the stick still reaches 1, with a squared curve for fine aim near the centre. */
export function stick(x: number, y: number): { x: number; y: number } {
  const len = Math.hypot(x, y);
  if (len < DEAD_ZONE) return { x: 0, y: 0 };
  const scaled = Math.min(1, (len - DEAD_ZONE) / (1 - DEAD_ZONE));
  const k = (scaled * scaled) / len;
  return { x: x * k, y: y * k };
}

/** One axis: dead zone rescaled to reach 1, then `|v|^exponent` with the sign kept. */
export function axisCurve(v: number, dead = STEER_DEAD_ZONE, exponent = STEER_EXPONENT): number {
  const a = Math.abs(v);
  if (a <= dead) return 0;
  return Math.sign(v) * Math.min(1, (a - dead) / (1 - dead)) ** exponent;
}

export interface PadSnapshot {
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  readonly axes: readonly number[];
}

/** Taps routed as keys (`Game` sends the matching key): pause, map, and in play the feature actions (B, J). */
export type MenuPress = 'pause' | 'map' | 'usePlace' | 'list' | null;

/**
 * Pure: one controller reading → control state. `prev` holds last poll's pressed flags (for taps); `play` is false
 * while a menu or the front door is up, which leaves only Menu/View working. RB held for `wheelHoldSeconds` opens
 * the weapon wheel; let go sooner, it steps to the next weapon.
 */
export function applyPad(
  pad: PadSnapshot,
  prev: readonly boolean[],
  dt: number,
  play: boolean,
  out: PadControls,
  wheelHoldSeconds = Number.POSITIVE_INFINITY,
): { menu: MenuPress; sprintLatch: (latched: boolean) => boolean } {
  const held = (i: number): boolean => pad.buttons[i]?.pressed ?? false;
  const tapped = (i: number): boolean => held(i) && !(prev[i] ?? false);
  const value = (i: number): number => pad.buttons[i]?.value ?? 0;
  const menu: MenuPress = tapped(PAD.menu) ? 'pause' : tapped(PAD.view) ? 'map' : null;
  const left = stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
  const right = stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
  if (!play) {
    Object.assign(out, IDLE);
    return { menu, sprintLatch: () => false };
  }
  // D-pad down uses a place (B), D-pad left opens the feature list (J): the same path as their keys.
  const action: MenuPress = menu ?? (tapped(PAD.down) ? 'usePlace' : tapped(PAD.left) ? 'list' : null);
  out.moveX = left.x;
  out.moveY = -left.y;
  out.steer = axisCurve(pad.axes[0] ?? 0);
  const tilt = Math.hypot(left.x, left.y);
  out.walk = tilt > 0 && tilt < WALK_TILT;
  out.lookBehind = held(PAD.r3);
  out.throttle = value(PAD.rt);
  out.brake = value(PAD.lt);
  out.handbrake = held(PAD.a) || held(PAD.rb);
  out.horn = held(PAD.b);
  out.fire = value(PAD.rt) > 0.3;
  out.aim = value(PAD.lt) > 0.3;
  const vc = virtualControls;
  const released = (i: number): boolean => !held(i) && (prev[i] ?? false);
  if (released(PAD.rb) && !out.wheel) vc.weaponNext = true;
  out.shoulderHeld = held(PAD.rb) ? out.shoulderHeld + dt : 0;
  out.wheel = held(PAD.rb) && out.shoulderHeld >= wheelHoldSeconds;
  out.wheelX = out.wheel ? right.x : 0;
  out.wheelY = out.wheel ? right.y : 0;
  // While the wheel is open the right stick points at a weapon instead of turning the camera, and B cancels.
  if (out.wheel && tapped(PAD.b)) out.wheelCancel = true;
  if (!out.wheel && (right.x !== 0 || right.y !== 0)) {
    const px = (LOOK_RAD_PER_S * dt) / TOUCH_LOOK_RAD_PER_PX;
    vc.lookX += right.x * px;
    vc.lookY += right.y * px;
  }
  if (tapped(PAD.y)) vc.interact = true;
  if (tapped(PAD.a)) vc.jump = true;
  if (tapped(PAD.x)) vc.reload = true;
  if (tapped(PAD.b) && !out.wheel) vc.crouch = true;
  if (tapped(PAD.r3)) vc.toggleView = true;
  if (tapped(PAD.right)) vc.camera = true;
  if (tapped(PAD.up)) vc.reset = true;
  const pushed = Math.hypot(left.x, left.y) > 0.3;
  // L3 latches sprint until the stick is let go; LB sprints while held.
  const sprintLatch = (latched: boolean): boolean => (tapped(PAD.l3) || latched) && pushed;
  out.sprint = held(PAD.lb);
  return { menu: action, sprintLatch };
}

/** Polls the first standard-mapped controller once per fixed step. */
export class GamepadInput {
  /** RB hold time (s) that opens the weapon wheel (set by the game from its content). */
  wheelHoldSeconds = Number.POSITIVE_INFINITY;
  private prev: boolean[] = [];
  private sprintLatched = false;

  /** Returns a menu button press for the caller to route (pause / map). */
  poll(dt: number, play: boolean): MenuPress {
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    const pad = pads.find((p) => p?.connected && p.mapping === 'standard');
    if (!pad) {
      if (this.prev.length) Object.assign(padControls, IDLE);
      this.prev = [];
      this.sprintLatched = false;
      return null;
    }
    const { menu, sprintLatch } = applyPad(pad, this.prev, dt, play, padControls, this.wheelHoldSeconds);
    this.sprintLatched = sprintLatch(this.sprintLatched);
    if (this.sprintLatched) padControls.sprint = true;
    this.prev = pad.buttons.map((b) => b.pressed);
    return menu;
  }
}
