/**
 * On-screen (touch) control state. The UI writes it on pointer events; input readers consume it each step.
 * Plain mutable object on purpose: written at input rate, read at the fixed step, never rendered by React.
 */
export interface VirtualControlState {
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  horn: boolean;
  /** On foot: held fire and sprint, aim and crouch toggles. */
  fire: boolean;
  aim: boolean;
  sprint: boolean;
  /** Look drag (px) made on a held button (the Fire button doubles as a look pad); readers consume and zero it. */
  lookX: number;
  lookY: number;
  crouch: boolean;
  /** Edge-triggered actions; readers clear them after use. */
  toggleMode: boolean;
  reset: boolean;
  camera: boolean;
  /** Get in / out of a car. */
  interact: boolean;
  jump: boolean;
  reload: boolean;
  weaponNext: boolean;
  toggleView: boolean;
  /** Weapon wheel: held open by a long press on the weapon button, pointed by dragging (−1..1, rim = 1). */
  wheel: boolean;
  wheelX: number;
  wheelY: number;
  /** The press ended without a choice (the touch was cancelled); readers clear it. */
  wheelCancel: boolean;
}

export const virtualControls: VirtualControlState = {
  steer: 0,
  throttle: 0,
  brake: 0,
  handbrake: false,
  horn: false,
  fire: false,
  aim: false,
  sprint: false,
  lookX: 0,
  lookY: 0,
  crouch: false,
  toggleMode: false,
  reset: false,
  camera: false,
  interact: false,
  jump: false,
  reload: false,
  weaponNext: false,
  toggleView: false,
  wheel: false,
  wheelX: 0,
  wheelY: 0,
  wheelCancel: false,
};

/**
 * Floating move stick (left half of the screen on foot). The touch input writes it; the stick overlay reads it from its
 * own animation frame loop. Plain mutable object for the same reason as `virtualControls`.
 */
export interface MoveStickState {
  active: boolean;
  /** Pushed past the rim: sprinting. */
  sprint: boolean;
  x0: number;
  y0: number;
  x: number;
  y: number;
}

export const moveStick: MoveStickState = { active: false, sprint: false, x0: 0, y0: 0, x: 0, y: 0 };
