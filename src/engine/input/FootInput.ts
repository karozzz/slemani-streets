import { keyBindings } from './bindings';
import { padControls } from './GamepadInput';
import { virtualControls } from './VirtualControls';

/** After a refused pointer lock, clicks fire for this long before capture is tried again (ms). */
const LOCK_RETRY_MS = 1500;

/** Larger pointer-locked moves in one event are treated as glitches (px), as for mouse look. */
const MAX_LOCKED_MOVE = 250;

/** Weapon slot keys, slot 1 first. */
const SLOT_KEYS: readonly string[] = ['Digit1', 'Digit2', 'Digit3', 'Digit4'];

/** Per-step on-foot action buttons (movement and look come from FreeFlyInput's axes and mouse/touch look). */
export interface FootButtons {
  readonly fire: boolean;
  readonly aim: boolean;
  readonly jump: boolean;
  readonly reload: boolean;
  /** Weapon slot key pressed (1–4) or 0. */
  readonly slot: number;
  /** Weapon cycle: −1, 0 or 1. */
  readonly cycle: number;
  /** Switch first / third person (V). */
  readonly toggleView: boolean;
  /** Put the gun away: fists (Q). */
  readonly holster: boolean;
  /** Crouch toggle (C on foot). */
  readonly crouch: boolean;
}

/**
 * On-foot buttons: left mouse fires, right mouse aims, Space jumps, R reloads, 1–4 or the wheel switch weapons,
 * V switches first / third person, Q puts the gun away (fists), C crouches, holding Tab opens the weapon wheel.
 * The first left click on the canvas captures the mouse (pointer lock) so moving it looks around, GTA-style;
 * Escape releases it. Touch buttons write `virtualControls`.
 */
export class FootInput {
  /** Set by the game while the player is on foot (pointer lock and the wheel are only taken then). */
  enabled = false;
  private fireHeld = false;
  /** A click that came and went between two steps: still fires once (a long frame must not swallow it). */
  private firePressed = false;
  private aimHeld = false;
  private readonly pressed = new Set<string>();
  /** The last weapon slot key pressed since the previous step (1–4), or 0. */
  private slotKey = 0;
  private wheel = 0;
  private readonly abort = new AbortController();
  /** The game asked for the mouse back (map, settings, fly): losing the lock then is expected. */
  private releasing = false;
  private locked = false;
  /** When the browser last refused pointer lock (ms); clicks fire instead of retrying for a while. */
  private lockRefusedAt = Number.NEGATIVE_INFINITY;
  /**
   * Called when the browser takes the mouse back on its own — Escape (which browsers swallow while the mouse is
   * captured, so the game never sees that key) or switching windows — so the game can pause.
   */
  onPointerLost: (() => void) | null = null;
  /** Set by the game while the weapon wheel is open: Escape then only closes the wheel. */
  wheelOpen = false;
  private wheelKey = false;
  private wheelCancel = false;
  private wheelDx = 0;
  private wheelDy = 0;

  constructor(private readonly target: HTMLElement) {
    const o = { signal: this.abort.signal };
    target.addEventListener(
      'mousedown',
      (e) => {
        if (e.button === 0) {
          const coarse = matchMedia('(pointer: coarse)').matches;
          const refused = performance.now() - this.lockRefusedAt < LOCK_RETRY_MS;
          const capture =
            this.enabled &&
            !coarse &&
            !refused &&
            document.pointerLockElement !== target &&
            'requestPointerLock' in target;
          // The click that captures the mouse only captures it: it must not also punch or fire (and raise heat).
          // When the browser refuses the capture (just after Esc, or in a frame without pointer lock), clicks fire
          // and drag-look keeps working.
          if (capture) {
            const req: unknown = target.requestPointerLock();
            if (req instanceof Promise) req.catch(() => (this.lockRefusedAt = performance.now()));
          } else {
            this.fireHeld = true;
            if (this.enabled) this.firePressed = true;
          }
        }
        if (e.button === 2) this.aimHeld = true;
      },
      o,
    );
    window.addEventListener(
      'mouseup',
      (e) => {
        if (e.button === 0) this.fireHeld = false;
        if (e.button === 2) this.aimHeld = false;
      },
      o,
    );
    window.addEventListener(
      'blur',
      () => {
        this.fireHeld = false;
        this.firePressed = false;
        this.aimHeld = false;
        // The Tab release happens in another window: the wheel must close without taking a weapon.
        this.wheelKey = false;
        this.wheelCancel = true;
      },
      o,
    );
    window.addEventListener(
      'mousemove',
      (e) => {
        if (!this.wheelOpen || Math.abs(e.movementX) > MAX_LOCKED_MOVE || Math.abs(e.movementY) > MAX_LOCKED_MOVE) {
          return;
        }
        this.wheelDx += e.movementX;
        this.wheelDy += e.movementY;
      },
      o,
    );
    // Capture phase, ahead of the pause menu's Escape and the browser's Tab focus move.
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.code === 'Escape' && this.wheelOpen) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.wheelCancel = true;
          return;
        }
        if (e.code !== 'Tab' || !this.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        this.wheelKey = true;
      },
      { ...o, capture: true },
    );
    window.addEventListener(
      'keyup',
      (e) => {
        if (e.code === 'Tab') this.wheelKey = false;
      },
      o,
    );
    target.addEventListener(
      'wheel',
      (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        this.wheel += Math.sign(e.deltaY);
      },
      { ...o, passive: false },
    );
    document.addEventListener('pointerlockerror', () => (this.lockRefusedAt = performance.now()), o);
    document.addEventListener(
      'pointerlockchange',
      () => {
        const nowLocked = document.pointerLockElement === target;
        const lost = this.locked && !nowLocked && !this.releasing;
        this.locked = nowLocked;
        if (!nowLocked) this.releasing = false;
        if (lost && this.enabled) this.onPointerLost?.();
      },
      o,
    );
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.repeat || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
        this.pressed.add(e.code);
        const slot = SLOT_KEYS.indexOf(e.code);
        if (slot >= 0) this.slotKey = slot + 1;
      },
      o,
    );
  }

  /** Releases the captured mouse (opening the map, entering a car). */
  releasePointer(): void {
    if (document.pointerLockElement !== this.target) return;
    this.releasing = true;
    document.exitPointerLock();
  }

  dispose(): void {
    this.abort.abort();
  }

  /** Tab is held for the weapon wheel. */
  get wheelHeld(): boolean {
    return this.wheelKey;
  }

  /** Mouse movement (px) since the last call while the wheel was open. */
  takeWheelMove(): { x: number; y: number } {
    const m = { x: this.wheelDx, y: this.wheelDy };
    this.wheelDx = 0;
    this.wheelDy = 0;
    return m;
  }

  /** Escape (or leaving the window) asked the wheel to close without a choice since the last call. */
  takeWheelCancel(): boolean {
    const c = this.wheelCancel;
    this.wheelCancel = false;
    return c;
  }

  private took(codes: readonly string[]): boolean {
    let hit = false;
    for (const c of codes) if (this.pressed.delete(c)) hit = true;
    return hit;
  }

  consume(): FootButtons {
    const vc = virtualControls;
    // The last number key pressed wins when several land in one step (a long frame).
    const slot = this.slotKey;
    this.slotKey = 0;
    const cycle = Math.sign(this.wheel) || (vc.weaponNext ? 1 : 0);
    const out: FootButtons = {
      fire: this.fireHeld || this.firePressed || vc.fire || padControls.fire,
      aim: this.aimHeld || vc.aim || padControls.aim,
      jump: this.took(keyBindings.jump) || vc.jump,
      reload: this.took(keyBindings.reload) || vc.reload,
      slot,
      cycle,
      toggleView: this.took(keyBindings.view) || vc.toggleView,
      holster: this.took(keyBindings.fists),
      crouch: this.took(keyBindings.crouch),
    };
    this.firePressed = false;
    vc.toggleView = false;
    this.wheel = 0;
    vc.jump = false;
    vc.reload = false;
    vc.weaponNext = false;
    this.pressed.clear();
    return out;
  }
}
