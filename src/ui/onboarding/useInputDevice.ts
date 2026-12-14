import { useSyncExternalStore } from 'react';

export type InputDevice = 'keyboard' | 'touch' | 'gamepad';

/** Mouse events that follow a touch within this window are the browser's compatibility events, not a mouse. */
const TOUCH_MOUSE_GUARD_MS = 800;
const PAD_POLL_MS = 100;
const PAD_AXIS_THRESHOLD = 0.5;

function initialDevice(): InputDevice {
  try {
    return matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard';
  } catch {
    return 'keyboard';
  }
}

let current: InputDevice = initialDevice();
let lastTouchAt = -Infinity;
const listeners = new Set<() => void>();
let detach: (() => void) | null = null;

function set(next: InputDevice): void {
  if (next === current) return;
  current = next;
  for (const listener of Array.from(listeners)) listener();
}

function connectedPad(): Gamepad | undefined {
  if (typeof navigator.getGamepads !== 'function') return undefined;
  for (const pad of navigator.getGamepads()) if (pad?.connected) return pad;
  return undefined;
}

function padActive(): boolean {
  const pad = connectedPad();
  if (!pad) return false;
  return pad.buttons.some((b) => b.pressed) || pad.axes.some((a) => Math.abs(a) > PAD_AXIS_THRESHOLD);
}

function attach(): () => void {
  const abort = new AbortController();
  const o = { signal: abort.signal };
  let padTimer: number | null = null;
  const syncPadPolling = (): void => {
    const want = connectedPad() !== undefined;
    if (want && padTimer === null) {
      padTimer = window.setInterval(() => {
        if (padActive()) set('gamepad');
      }, PAD_POLL_MS);
    } else if (!want && padTimer !== null) {
      window.clearInterval(padTimer);
      padTimer = null;
    }
  };
  window.addEventListener('keydown', () => set('keyboard'), o);
  window.addEventListener(
    'mousemove',
    (e) => {
      if ((e.movementX !== 0 || e.movementY !== 0) && performance.now() - lastTouchAt > TOUCH_MOUSE_GUARD_MS) {
        set('keyboard');
      }
    },
    o,
  );
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch') {
        lastTouchAt = performance.now();
        set('touch');
      }
    },
    o,
  );
  window.addEventListener('gamepadconnected', syncPadPolling, o);
  window.addEventListener('gamepaddisconnected', syncPadPolling, o);
  syncPadPolling();
  return () => {
    abort.abort();
    if (padTimer !== null) window.clearInterval(padTimer);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) detach = attach();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      detach?.();
      detach = null;
    }
  };
}

/** The input device the player used last (touch, keyboard + mouse, or gamepad); changes only on a real switch. */
export function useInputDevice(): InputDevice {
  return useSyncExternalStore(subscribe, () => current);
}
