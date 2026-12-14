import { describe, expect, it } from 'vitest';
import {
  cashChange,
  countUpValue,
  formatCashDelta,
  heatSegmentFills,
  lowHealthLevel,
} from '../../src/ui/hud/hudFeedback';

describe('heatSegmentFills', () => {
  it('lights the first n of five segments', () => {
    expect(heatSegmentFills(0)).toEqual([0, 0, 0, 0, 0]);
    expect(heatSegmentFills(2)).toEqual([1, 1, 0, 0, 0]);
    expect(heatSegmentFills(5)).toEqual([1, 1, 1, 1, 1]);
  });
  it('clamps out-of-range levels', () => {
    expect(heatSegmentFills(9)).toEqual([1, 1, 1, 1, 1]);
    expect(heatSegmentFills(-1)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('cashChange', () => {
  it('ignores the initial value', () => {
    expect(cashChange(null, 500)).toBeNull();
    expect(cashChange(500, null)).toBeNull();
  });
  it('reports signed deltas and skips no-ops', () => {
    expect(cashChange(500, 1500)).toBe(1000);
    expect(cashChange(500, 300)).toBe(-200);
    expect(cashChange(500, 500)).toBeNull();
  });
});

describe('formatCashDelta', () => {
  it('signs gains and losses', () => {
    expect(formatCashDelta(1000, 'en', 'IQD')).toBe('+1,000 IQD');
    expect(formatCashDelta(-200, 'en', 'IQD')).toBe('−200 IQD');
  });
});

describe('countUpValue', () => {
  it('runs from start to target', () => {
    expect(countUpValue(0, 1000, 0)).toBe(0);
    expect(countUpValue(0, 1000, 1)).toBe(1000);
    expect(countUpValue(1000, 0, 2)).toBe(0);
    expect(countUpValue(0, 1000, 0.5)).toBeGreaterThan(500);
  });
});

describe('lowHealthLevel', () => {
  it('uses 30% and 15% thresholds', () => {
    expect(lowHealthLevel(100, 100, false)).toBe(0);
    expect(lowHealthLevel(31, 100, false)).toBe(0);
    expect(lowHealthLevel(30, 100, false)).toBe(1);
    expect(lowHealthLevel(15, 100, false)).toBe(2);
  });
  it('is off while knocked out', () => {
    expect(lowHealthLevel(0, 100, true)).toBe(0);
  });
});
