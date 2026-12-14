import { describe, expect, it } from 'vitest';
import { exitStep } from '../../src/game/vehicles/exitRequest';
import { CAR_EXIT } from '../../src/content/vehicles';

describe('getting out of a moving car', () => {
  it('brakes first, steps out once slow, and the throttle calls it off', () => {
    expect(exitStep(20, 0, CAR_EXIT.walkOutSpeed)).toBe('brake');
    expect(exitStep(-8, 0, CAR_EXIT.walkOutSpeed)).toBe('brake');
    expect(exitStep(1, 0, CAR_EXIT.walkOutSpeed)).toBe('exit');
    expect(exitStep(20, 1, CAR_EXIT.walkOutSpeed)).toBe('cancel');
  });
});
