import { afterEach, describe, expect, it, vi } from 'vitest';
import { FreeFlyInput } from '../../src/engine/input/FreeFlyInput';

describe('FreeFlyInput: refused pointer lock', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not leave an unhandled rejection when the browser refuses the capture', async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => void unhandled.push(reason);
    process.on('unhandledRejection', record);
    const target = Object.assign(new EventTarget(), {
      requestPointerLock: () =>
        Promise.reject(new Error('The root document of this element is not valid for pointer lock.')),
    });
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { pointerLockElement: null, hidden: false }));
    const input = new FreeFlyInput(target as unknown as HTMLElement);
    target.dispatchEvent(Object.assign(new Event('mousedown'), { button: 2, clientX: 0, clientY: 0 }));
    await new Promise((r) => setTimeout(r, 20));
    process.off('unhandledRejection', record);
    input.dispose();
    expect(unhandled).toEqual([]);
  });
});
