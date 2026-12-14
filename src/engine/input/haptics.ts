/**
 * Short buzzes on phones that can (Chromium on Android; Safari on iPhone has no `navigator.vibrate`, so it is a quiet
 * no-op there, as on desktops). Off with the "Vibration" setting.
 */
/** `tap`: the faint tick confirming a touch action button (enter, exit, jump). */
export type HapticKind = 'hit' | 'crash' | 'pickup' | 'tap';

const PATTERNS: Readonly<Record<HapticKind, number | readonly number[]>> = {
  hit: 40,
  crash: [70, 40, 50],
  pickup: 15,
  tap: 8,
};
/** Controller rumble per kind (ms, strong / weak motor 0..1), sent through `vibrationActuator` where the pad has one. */
export const RUMBLE: Readonly<Record<HapticKind, { duration: number; strong: number; weak: number }>> = {
  hit: { duration: 120, strong: 0.6, weak: 0.4 },
  crash: { duration: 260, strong: 1, weak: 0.7 },
  pickup: { duration: 60, strong: 0, weak: 0.5 },
  tap: { duration: 30, strong: 0, weak: 0.25 },
};

/** Buzzes closer together than this (ms) are dropped, so a burst of hits doesn't become one long rattle. */
const MIN_GAP_MS = 150;

export const haptics = {
  enabled: true,
  lastAt: Number.NEGATIVE_INFINITY,
};

/** One short buzz of `kind`; false when nothing was sent (off, unsupported, too soon or refused by the browser). */
export function buzz(kind: HapticKind, now: number = performance.now()): boolean {
  if (!haptics.enabled || typeof navigator === 'undefined') return false;
  // A button tick is answer to a finger, not a burst: it never blocks the hit or crash buzz that may follow.
  if (kind !== 'tap') {
    if (now - haptics.lastAt < MIN_GAP_MS) return false;
    haptics.lastAt = now;
  }
  const rumbled = rumble(kind);
  if (typeof navigator.vibrate !== 'function') return rumbled;
  const p = PATTERNS[kind];
  // The browser refuses before the first tap on the page (user activation) and returns false; nothing to do then.
  return navigator.vibrate(typeof p === 'number' ? p : [...p]) || rumbled;
}

/** Rumbles every connected pad that can; true when one was asked to. */
function rumble(kind: HapticKind): boolean {
  if (typeof navigator.getGamepads !== 'function') return false;
  const r = RUMBLE[kind];
  let sent = false;
  for (const pad of navigator.getGamepads()) {
    const act = pad?.connected ? pad.vibrationActuator : null;
    if (!act) continue;
    sent = true;
    act
      .playEffect('dual-rumble', { duration: r.duration, strongMagnitude: r.strong, weakMagnitude: r.weak })
      .catch((err: unknown) => console.warn('pad rumble refused', err));
  }
  return sent;
}
