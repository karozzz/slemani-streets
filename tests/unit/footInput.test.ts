import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FootInput } from '../../src/engine/input/FootInput';

/** Minimal browser stand-ins: FootInput only needs event targets, matchMedia and the pointer-lock fields. */
class FakeTarget extends EventTarget {
  locksRequested = 0;
  requestPointerLock(): void {
    this.locksRequested++;
  }
}

function click(target: EventTarget, type: 'mousedown' | 'mouseup', button = 0): void {
  target.dispatchEvent(Object.assign(new Event(type), { button }));
}

describe('FootInput: quick clicks', () => {
  let target: FakeTarget;
  let input: FootInput;
  let page: EventTarget;

  beforeEach(() => {
    target = new FakeTarget();
    page = new EventTarget();
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', Object.assign(new EventTarget(), { pointerLockElement: null }));
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    input = new FootInput(target as unknown as HTMLElement);
  });

  afterEach(() => {
    input.dispose();
    vi.unstubAllGlobals();
  });

  /** Pretend the mouse is already captured, so a click fires instead of capturing. */
  function capture(): void {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { pointerLockElement: target }));
  }

  it('sees a click that began and ended between two steps, once', () => {
    input.enabled = true;
    capture();
    click(target, 'mousedown');
    click(page, 'mouseup');
    expect(input.consume().fire).toBe(true);
    expect(input.consume().fire).toBe(false);
  });

  it('keeps firing while the button stays down', () => {
    input.enabled = true;
    capture();
    click(target, 'mousedown');
    expect(input.consume().fire).toBe(true);
    expect(input.consume().fire).toBe(true);
    click(page, 'mouseup');
    expect(input.consume().fire).toBe(false);
  });

  it('does not fire on the click that captures the mouse', () => {
    input.enabled = true;
    click(target, 'mousedown');
    click(page, 'mouseup');
    expect(target.locksRequested).toBe(1);
    expect(input.consume().fire).toBe(false);
  });

  it('ignores clicks made while not on foot, so none is waiting when the player steps out', () => {
    click(target, 'mousedown');
    click(page, 'mouseup');
    input.enabled = true;
    expect(input.consume().fire).toBe(false);
  });
});
