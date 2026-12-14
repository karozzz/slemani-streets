import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveInput } from '../../src/engine/input/DriveInput';

interface FakeKey {
  code: string;
  repeat: boolean;
  target: EventTarget | null;
  preventDefault: () => void;
}

type Handler = (e: FakeKey) => void;

/** Element stand-in: `closest` answers true for the selectors it was built to match. */
class FakeElement extends EventTarget {
  constructor(private readonly matches: readonly string[]) {
    super();
  }
  closest(selector: string): FakeElement | null {
    return this.matches.some((m) => selector.includes(m)) ? this : null;
  }
}

describe('DriveInput keyboard', () => {
  const handlers = new Map<string, Handler>();
  let input: DriveInput;

  function key(type: 'keydown' | 'keyup', code: string, opts: Partial<FakeKey> = {}): FakeKey {
    const e: FakeKey = { code, repeat: false, target: null, preventDefault: vi.fn(), ...opts };
    handlers.get(type)?.(e);
    return e;
  }

  const throttle = (): number => input.consume(1 / 60).throttle;

  beforeEach(() => {
    handlers.clear();
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: Handler) => handlers.set(type, fn),
    });
    vi.stubGlobal('Element', FakeElement);
    input = new DriveInput();
  });

  afterEach(() => {
    input.dispose();
    vi.unstubAllGlobals();
  });

  it('holds a key from keydown to keyup', () => {
    key('keydown', 'KeyW');
    expect(throttle()).toBe(1);
    key('keyup', 'KeyW');
    expect(throttle()).toBe(0);
  });

  it('keeps a released key forgotten while the OS auto-repeats it, until it is let go and pressed again', () => {
    key('keydown', 'KeyW');
    input.releaseAll();
    expect(throttle()).toBe(0);
    key('keydown', 'KeyW', { repeat: true });
    key('keydown', 'KeyW', { repeat: true });
    expect(throttle()).toBe(0);
    key('keyup', 'KeyW');
    key('keydown', 'KeyW');
    expect(throttle()).toBe(1);
  });

  it('counts a fresh press after releaseAll even without an intervening keyup', () => {
    key('keydown', 'KeyW');
    input.releaseAll();
    key('keydown', 'KeyW');
    expect(throttle()).toBe(1);
  });

  it('does not suppress keys that were not held at releaseAll', () => {
    input.releaseAll();
    key('keydown', 'KeyS', { repeat: true });
    expect(input.consume(1 / 60).brake).toBe(1);
  });

  it('still blocks the page default of Space and arrows over the canvas', () => {
    expect(key('keydown', 'Space').preventDefault).toHaveBeenCalled();
    expect(key('keydown', 'ArrowDown').preventDefault).toHaveBeenCalled();
    expect(key('keydown', 'KeyW').preventDefault).not.toHaveBeenCalled();
  });

  it('leaves Space and arrows to focused buttons and the UI overlay while a menu is open', () => {
    const button = new FakeElement(['button']);
    const e = key('keydown', 'Space', { target: button });
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(input.consume(1 / 60).handbrake).toBe(false);
    const inUi = new FakeElement(['#ui']);
    expect(key('keydown', 'ArrowDown', { target: inUi }).preventDefault).not.toHaveBeenCalled();
    expect(input.consume(1 / 60).brake).toBe(0);
  });

  it('in play, Space on a HUD button that kept focus is the handbrake, not a click', () => {
    input.menuOpen = () => false;
    const e = key('keydown', 'Space', { target: new FakeElement(['button', '#ui']) });
    expect(e.preventDefault).toHaveBeenCalled();
    expect(input.consume(1 / 60).handbrake).toBe(true);
  });

  it('still drives with letter keys while a HUD button keeps focus', () => {
    key('keydown', 'KeyW', { target: new FakeElement(['button', '#ui']) });
    expect(throttle()).toBe(1);
  });

  it('ignores keys typed into text fields', () => {
    key('keydown', 'KeyW', { target: new FakeElement(['input']) });
    expect(throttle()).toBe(0);
  });

  it('releases a key on keyup whatever element has focus then', () => {
    key('keydown', 'KeyW');
    key('keyup', 'KeyW', { target: new FakeElement(['input', 'select']) });
    expect(throttle()).toBe(0);
  });
});
