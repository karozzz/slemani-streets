/**
 * Keyboard and gamepad navigation for the front door (ADR-032). Arrow keys move focus between the controls of a
 * container (flipped left/right in right-to-left languages); a gamepad is translated into the same keys, so every
 * screen that works with a keyboard works with a controller.
 */
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('[inert]') && el.getClientRects().length > 0,
  );
}

/** Text fields and sliders keep their own arrow keys. */
function ownsArrows(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'button';
  return el.isContentEditable;
}

/** Moves focus by `step` among the container's controls (wrapping). Returns the newly focused element. */
export function moveFocus(root: HTMLElement, step: number): HTMLElement | null {
  const list = focusables(root);
  if (list.length === 0) return null;
  const at = list.indexOf(document.activeElement as HTMLElement);
  const next = list[at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length] ?? null;
  next?.focus();
  return next;
}

/**
 * Arrow-key handler for a container: Up/Down always step; Left/Right step too (mirrored in RTL), except inside
 * text fields and sliders. Returns true when it handled the key.
 */
export function handleArrowKey(root: HTMLElement, e: KeyboardEvent): boolean {
  if (e.altKey || e.ctrlKey || e.metaKey) return false;
  const target = e.target instanceof Element ? e.target : null;
  const slider = target instanceof HTMLInputElement && target.type === 'range';
  const rtl = getComputedStyle(root).direction === 'rtl';
  let step: number;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (slider || target instanceof HTMLTextAreaElement) return false;
    step = e.key === 'ArrowDown' ? 1 : -1;
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    if (ownsArrows(target)) return false;
    step = (e.key === 'ArrowRight') !== rtl ? 1 : -1;
  } else return false;
  e.preventDefault();
  return moveFocus(root, step) !== null;
}

/** Gamepad buttons (standard mapping) → keys. */
const PAD_KEYS: ReadonlyArray<readonly [number, string]> = [
  [12, 'ArrowUp'],
  [13, 'ArrowDown'],
  [14, 'ArrowLeft'],
  [15, 'ArrowRight'],
  [0, 'Enter'],
  [1, 'Escape'],
];
const STICK_DEAD = 0.55;
const REPEAT_FIRST_MS = 380;
const REPEAT_MS = 140;

function dispatchKey(key: string): void {
  const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  const init = { key, code: key, bubbles: true, cancelable: true };
  const down = new KeyboardEvent('keydown', init);
  const unhandled = target.dispatchEvent(down);
  // A (Enter) presses the focused control, like a keyboard Enter would.
  if (key === 'Enter' && unhandled && target instanceof HTMLElement && target !== document.body) target.click();
  target.dispatchEvent(new KeyboardEvent('keyup', init));
}

/**
 * Polls connected gamepads while `active()` holds and turns the d-pad / left stick / A / B into key presses (with
 * key repeat while held). Returns a stop function.
 */
export function startGamepadNav(active: () => boolean): () => void {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return () => undefined;
  const held = new Map<string, number>();
  let raf = 0;
  const poll = (now: number): void => {
    raf = requestAnimationFrame(poll);
    if (!active()) {
      held.clear();
      return;
    }
    const down = new Set<string>();
    for (const pad of navigator.getGamepads()) {
      if (!pad || pad.mapping !== 'standard') continue;
      for (const [i, key] of PAD_KEYS) if (pad.buttons[i]?.pressed) down.add(key);
      const x = pad.axes[0] ?? 0;
      const y = pad.axes[1] ?? 0;
      if (y < -STICK_DEAD) down.add('ArrowUp');
      if (y > STICK_DEAD) down.add('ArrowDown');
      if (x < -STICK_DEAD) down.add('ArrowLeft');
      if (x > STICK_DEAD) down.add('ArrowRight');
    }
    for (const key of [...held.keys()]) if (!down.has(key)) held.delete(key);
    for (const key of down) {
      const next = held.get(key);
      if (next === undefined) {
        held.set(key, now + REPEAT_FIRST_MS);
        dispatchKey(key);
      } else if (now >= next && key.startsWith('Arrow')) {
        held.set(key, now + REPEAT_MS);
        dispatchKey(key);
      }
    }
  };
  raf = requestAnimationFrame(poll);
  return () => cancelAnimationFrame(raf);
}
