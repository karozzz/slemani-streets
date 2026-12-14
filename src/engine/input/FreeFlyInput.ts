import { keyBindings } from './bindings';
import { padControls } from './GamepadInput';
import { latch, type LatchMode } from './latch';
import { flingStart, flingStep, followOrigin, routeTouch, stickOutput, TOUCH_TUNING } from './touchMath';
import { moveStick, virtualControls } from './VirtualControls';

/**
 * Free-fly camera input for Milestone 0 (desktop: WASD/QE + mouse drag or pointer lock; touch: left half moves, right half looks).
 * Produces intents only; the camera rig integrates them.
 */
export interface FlyIntent {
  forward: number;
  right: number;
  up: number;
  yawDelta: number;
  pitchDelta: number;
  boost: boolean;
  /** Alt held on the keyboard: walk instead of jog (on foot). */
  walk: boolean;
}

/** Fly-only keys; movement, sprint and walk follow the player's `keyBindings`. */
const FLY_KEYS = {
  up: ['KeyE', 'Space'],
  down: ['KeyQ', 'KeyC'],
} as const;

/**
 * Comfort settings (G19) this reader applies, written from the settings by the UI layer (plain mutable object, like
 * `virtualControls`): inverted look, the swapped touch halves for left-handed play, and keyboard sprint hold / toggle.
 */
export const lookPrefs: { invert: boolean; leftHanded: boolean; sprint: LatchMode } = {
  invert: false,
  leftHanded: false,
  sprint: 'hold',
};

/** Larger pointer-locked moves in one event are treated as glitches (px). */
const MAX_LOCKED_MOVE = 250;

export class FreeFlyInput {
  private readonly down = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  /** Look sensitivity multiplier (settings). */
  sensitivity = 1;
  private dragging = false;
  /** Ignore the first pointer-locked move: Chrome reports a bogus jump to the lock position. */
  private lockSettle = false;
  private lastX = 0;
  private lastY = 0;
  private moveTouch: { id: number; x0: number; y0: number; x: number; y: number } | null = null;
  /** Look finger: last position, its smoothed velocity (px/s) and the time of its last move (ms). */
  private lookTouch: { id: number; x: number; y: number; vx: number; vy: number; t: number } | null = null;
  /** Camera still coasting after a look swipe was let go (px/s); a new look finger stops it. */
  private fling = { vx: 0, vy: 0 };
  private lastConsume = 0;
  private readonly abort = new AbortController();
  /** Keyboard sprint state for the toggle mode, and a fresh Shift press since the last read. */
  private sprintOn = false;
  private sprintPressed = false;

  constructor(private readonly target: HTMLElement) {
    const o = { signal: this.abort.signal };
    window.addEventListener('keydown', (e) => this.onKey(e, true), o);
    window.addEventListener('keyup', (e) => this.onKey(e, false), o);
    window.addEventListener(
      'blur',
      () => {
        this.down.clear();
        this.releaseTouches();
      },
      o,
    );
    // A page hidden mid-drag (call, app switch) may never deliver the touchend: the stick must not stay pushed.
    document.addEventListener('visibilitychange', () => document.hidden && this.releaseTouches(), o);
    target.addEventListener('mousedown', (e) => this.onMouseDown(e), o);
    window.addEventListener('mouseup', () => (this.dragging = false), o);
    window.addEventListener('mousemove', (e) => this.onMouseMove(e), o);
    target.addEventListener('touchstart', (e) => this.onTouch(e), { ...o, passive: false });
    target.addEventListener('touchmove', (e) => this.onTouch(e), { ...o, passive: false });
    target.addEventListener('touchend', (e) => this.onTouchEnd(e), o);
    target.addEventListener('touchcancel', (e) => this.onTouchEnd(e), o);
    target.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    document.addEventListener('pointerlockchange', () => (this.lockSettle = true), o);
  }

  /** Forgets every held key (they count again only once pressed anew). */
  releaseAll(): void {
    this.down.clear();
    this.sprintOn = false;
    this.sprintPressed = false;
  }

  /** Lets go of the move and look fingers and stops any coasting look. */
  releaseTouches(): void {
    this.moveTouch = null;
    this.lookTouch = null;
    this.fling = { vx: 0, vy: 0 };
    moveStick.active = false;
    moveStick.sprint = false;
  }

  dispose(): void {
    this.abort.abort();
    moveStick.active = false;
  }

  /** Typing in a field moves nothing, but a key let go over one (a settings slider) is still released. */
  private onKey(e: KeyboardEvent, isDown: boolean): void {
    const inField =
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLTextAreaElement;
    // Alt is the default walk key: stop the browser moving focus to its menu bar (Windows Firefox does it on the keyup).
    if (!inField && keyBindings.walk.includes(e.code)) e.preventDefault();
    if (!isDown) {
      this.down.delete(e.code);
      return;
    }
    if (inField) return;
    if (!e.repeat && keyBindings.sprint.includes(e.code)) this.sprintPressed = true;
    this.down.add(e.code);
  }

  private onMouseDown(e: MouseEvent): void {
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    if (e.button === 2 && document.pointerLockElement !== this.target) {
      const req: unknown = this.target.requestPointerLock?.();
      // A refused capture (frames, iframes, headless) rejects: the drag-look still works, so it is no page error.
      if (req instanceof Promise) req.catch(() => undefined);
    }
  }

  private onMouseMove(e: MouseEvent): void {
    if (document.pointerLockElement === this.target) {
      // Drop the move right after locking and any implausible spike (a real flick is well under 250 px/event).
      if (this.lockSettle || Math.abs(e.movementX) > MAX_LOCKED_MOVE || Math.abs(e.movementY) > MAX_LOCKED_MOVE) {
        this.lockSettle = false;
        return;
      }
      this.yaw -= e.movementX * 0.0025 * this.sensitivity;
      this.pitch -= e.movementY * 0.0025 * this.sensitivity;
      return;
    }
    if (!this.dragging) return;
    this.yaw -= (e.clientX - this.lastX) * 0.004 * this.sensitivity;
    this.pitch -= (e.clientY - this.lastY) * 0.004 * this.sensitivity;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
  }

  private onTouch(e: TouchEvent): void {
    e.preventDefault();
    const now = performance.now();
    if (e.type === 'touchstart') {
      // A finger whose touchend was lost (system gesture, alert) would block its half for good: drop stale ones.
      const live = new Set(Array.from(e.touches, (t) => t.identifier));
      if (this.moveTouch && !live.has(this.moveTouch.id)) {
        this.moveTouch = null;
        moveStick.active = false;
      }
      if (this.lookTouch && !live.has(this.lookTouch.id)) this.lookTouch = null;
    }
    for (const t of Array.from(e.changedTouches)) {
      if (e.type === 'touchstart') {
        const role = routeTouch(
          t.clientX,
          this.target.clientWidth,
          lookPrefs.leftHanded,
          !!this.moveTouch,
          !!this.lookTouch,
        );
        if (role === 'move') {
          this.moveTouch = { id: t.identifier, x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY };
          Object.assign(moveStick, {
            active: true,
            sprint: false,
            x0: t.clientX,
            y0: t.clientY,
            x: t.clientX,
            y: t.clientY,
          });
        } else if (role === 'look') {
          this.lookTouch = { id: t.identifier, x: t.clientX, y: t.clientY, vx: 0, vy: 0, t: now };
          this.fling = { vx: 0, vy: 0 };
        }
        continue;
      }
      const mt = this.moveTouch;
      const lt = this.lookTouch;
      if (mt && t.identifier === mt.id) {
        mt.x = t.clientX;
        mt.y = t.clientY;
        const o = followOrigin(mt.x0, mt.y0, mt.x, mt.y, TOUCH_TUNING.stick);
        mt.x0 = o.x0;
        mt.y0 = o.y0;
        Object.assign(moveStick, { x0: o.x0, y0: o.y0, x: mt.x, y: mt.y });
      } else if (lt && t.identifier === lt.id) {
        const dx = t.clientX - lt.x;
        const dy = t.clientY - lt.y;
        this.turn(dx, dy);
        const dt = Math.max(1, now - lt.t) / 1000;
        // Smoothed over the last few moves, so one jittery event doesn't decide the fling.
        lt.vx = lt.vx * 0.5 + (dx / dt) * 0.5;
        lt.vy = lt.vy * 0.5 + (dy / dt) * 0.5;
        lt.x = t.clientX;
        lt.y = t.clientY;
        lt.t = now;
      }
    }
  }

  /** Touch look drag of (dx, dy) px. */
  private turn(dx: number, dy: number): void {
    const l = TOUCH_TUNING.look;
    this.yaw -= dx * l.radPerPx * this.sensitivity;
    this.pitch -= dy * l.radPerPx * l.pitchScale * this.sensitivity;
  }

  private onTouchEnd(e: TouchEvent): void {
    const now = performance.now();
    for (const t of Array.from(e.changedTouches)) {
      if (this.moveTouch?.id === t.identifier) {
        this.moveTouch = null;
        moveStick.active = false;
        moveStick.sprint = false;
      }
      const lt = this.lookTouch;
      if (lt?.id === t.identifier) {
        this.lookTouch = null;
        // A cancelled touch (system took it) or a thumb that stopped before lifting doesn't coast.
        const held = now - lt.t > TOUCH_TUNING.look.flingHoldMs;
        if (e.type === 'touchend' && !held) this.fling = flingStart(lt.vx, lt.vy, TOUCH_TUNING.look);
      }
    }
  }

  private axis(pos: readonly string[], neg: readonly string[]): number {
    const p = pos.some((k) => this.down.has(k)) ? 1 : 0;
    const n = neg.some((k) => this.down.has(k)) ? 1 : 0;
    return p - n;
  }

  /** Returns the intent accumulated since the last call. */
  consume(): FlyIntent {
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - this.lastConsume) / 1000));
    this.lastConsume = now;
    if (this.fling.vx !== 0 || this.fling.vy !== 0) {
      const decay = TOUCH_TUNING.look.flingDecay;
      const x = flingStep(this.fling.vx, dt, decay);
      const y = flingStep(this.fling.vy, dt, decay);
      this.turn(x.travel, y.travel);
      // Below a few px/s the coast is invisible: stop it so it doesn't run forever.
      this.fling = Math.hypot(x.v, y.v) < 5 ? { vx: 0, vy: 0 } : { vx: x.v, vy: y.v };
    }
    let forward = this.axis(keyBindings.forward, keyBindings.back);
    let right = this.axis(keyBindings.right, keyBindings.left);
    let stickWalk = false;
    let stickSprint = false;
    if (this.moveTouch) {
      const st = stickOutput(
        this.moveTouch.x - this.moveTouch.x0,
        this.moveTouch.y - this.moveTouch.y0,
        TOUCH_TUNING.stick,
      );
      forward = st.forward;
      right = st.right;
      stickWalk = st.walk;
      stickSprint = st.sprint;
      moveStick.sprint = st.sprint;
    } else if (forward === 0 && right === 0) {
      forward = padControls.moveY;
      right = padControls.moveX;
      stickWalk = padControls.walk;
    }
    // Look dragged on a held touch button (Fire) turns the view like the right-half look area.
    if (virtualControls.lookX !== 0 || virtualControls.lookY !== 0) {
      this.turn(virtualControls.lookX, virtualControls.lookY);
      virtualControls.lookX = 0;
      virtualControls.lookY = 0;
    }
    const held = keyBindings.sprint.some((k) => this.down.has(k));
    // A toggled sprint ends when the player stops, so it never starts again on its own.
    const up = this.axis(FLY_KEYS.up, FLY_KEYS.down);
    const moving = forward !== 0 || right !== 0 || up !== 0;
    this.sprintOn = moving && latch(lookPrefs.sprint, this.sprintOn, this.sprintPressed, held);
    this.sprintPressed = false;
    const intent: FlyIntent = {
      forward,
      right,
      up,
      yawDelta: this.yaw,
      pitchDelta: lookPrefs.invert ? -this.pitch : this.pitch,
      boost: this.sprintOn || stickSprint,
      walk: stickWalk || keyBindings.walk.some((k) => this.down.has(k)),
    };
    this.yaw = 0;
    this.pitch = 0;
    return intent;
  }
}
