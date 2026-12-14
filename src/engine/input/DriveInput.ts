import { keyBindings as k } from './bindings';
import { padControls } from './GamepadInput';
import { virtualControls } from './VirtualControls';

/** Per-step driving intent. */
export interface DriveIntent {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  horn: boolean;
  /** Switch to / from the free-fly camera (G). */
  toggleMode: boolean;
  /** Get in / out of a car (F or E). */
  interact: boolean;
  reset: boolean;
  cameraNext: boolean;
  /** Held: the chase camera looks out of the back (pad R3). */
  lookBehind: boolean;
}

/** Keyboard steering ramps so tapping A/D gives small corrections (arcade feel). */
export function rampSteer(current: number, target: number, dt: number, rate = 3.2, returnRate = 5): number {
  const r = target === 0 || Math.sign(target) !== Math.sign(current) ? returnRate : rate;
  const d = target - current;
  const step = r * dt;
  return Math.abs(d) <= step ? target : current + Math.sign(d) * step;
}

/** Keys the browser acts on itself (buttons activate on Space, menus scroll on arrows) when a UI element has focus. */
function isNavigationKey(code: string): boolean {
  return code === 'Space' || code.startsWith('Arrow');
}

/** Text fields keep every key, so typing never drives the car. */
function isTextEntry(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest('input, select, textarea, [contenteditable=""], [contenteditable="true"]') !== null;
}

/** Buttons, links and anything inside the React overlay (#ui): with a menu open, Space and arrows belong to them. */
function isUiElement(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest('#ui, button, a, summary, [role="button"]') !== null;
}

/** Keyboard + touch + controller driving input. */
export class DriveInput {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  /** Keys forgotten by `releaseAll` while still physically held; OS auto-repeat must not bring them back. */
  private readonly suppressed = new Set<string>();
  private keySteer = 0;
  private readonly abort = new AbortController();
  /**
   * Set by the game: a menu or screen owns the keyboard (title, pause menu, map, phone…). Only then do Space and the
   * arrows go to a focused button; in play a HUD button that kept focus after a click must not take the handbrake.
   */
  menuOpen: () => boolean = () => true;

  constructor() {
    const o = { signal: this.abort.signal };
    window.addEventListener(
      'keydown',
      (e) => {
        if (isTextEntry(e.target)) return;
        if (isNavigationKey(e.code) && isUiElement(e.target) && this.menuOpen()) return;
        if (isNavigationKey(e.code)) e.preventDefault();
        if (e.repeat && this.suppressed.has(e.code)) return;
        this.suppressed.delete(e.code);
        if (!e.repeat) this.pressed.add(e.code);
        this.down.add(e.code);
      },
      o,
    );
    window.addEventListener(
      'keyup',
      (e) => {
        this.down.delete(e.code);
        this.suppressed.delete(e.code);
      },
      o,
    );
    window.addEventListener(
      'blur',
      () => {
        this.down.clear();
        this.suppressed.clear();
      },
      o,
    );
  }

  /** Forgets every held key (they count again only once released and pressed anew). */
  releaseAll(): void {
    for (const code of this.down) this.suppressed.add(code);
    this.down.clear();
  }

  dispose(): void {
    this.abort.abort();
  }

  private any(codes: readonly string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  private took(codes: readonly string[]): boolean {
    let hit = false;
    for (const c of codes) if (this.pressed.delete(c)) hit = true;
    return hit;
  }

  consume(dt: number): DriveIntent {
    const right = this.any(k.right) ? 1 : 0;
    const left = this.any(k.left) ? 1 : 0;
    this.keySteer = rampSteer(this.keySteer, right - left, dt);
    const vc = virtualControls;
    const intent: DriveIntent = {
      throttle: Math.max(this.any(k.forward) ? 1 : 0, vc.throttle, padControls.throttle),
      brake: Math.max(this.any(k.back) ? 1 : 0, vc.brake, padControls.brake),
      steer:
        Math.abs(vc.steer) > 0.01 ? vc.steer : Math.abs(padControls.steer) > 0.01 ? padControls.steer : this.keySteer,
      handbrake: this.any(k.handbrake) || vc.handbrake || padControls.handbrake,
      horn: this.any(k.horn) || vc.horn || padControls.horn,
      toggleMode: this.took(['KeyG']) || vc.toggleMode,
      interact: this.took(k.interact) || vc.interact,
      reset: this.took(k.resetCar) || vc.reset,
      cameraNext: this.took(k.camera) || vc.camera,
      lookBehind: padControls.lookBehind,
    };
    vc.toggleMode = false;
    vc.interact = false;
    vc.reset = false;
    vc.camera = false;
    this.pressed.clear();
    return intent;
  }
}
