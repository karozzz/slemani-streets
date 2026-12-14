import { describe, expect, it } from 'vitest';
import { isIosBrowser, needsRotate } from '../../src/ui/screens/screenMode';

describe('needsRotate (G07)', () => {
  it('asks an upright phone to turn', () => {
    expect(needsRotate(375, 812, true)).toBe(true);
    expect(needsRotate(375, 667, true)).toBe(true);
  });
  it('lets a sideways phone play', () => {
    expect(needsRotate(812, 375, true)).toBe(false);
    expect(needsRotate(667, 375, true)).toBe(false);
  });
  it('never asks a mouse screen, however narrow', () => {
    expect(needsRotate(375, 812, false)).toBe(false);
  });
  it('lets an upright tablet play', () => {
    expect(needsRotate(768, 1024, true)).toBe(false);
  });
  it('a square screen plays', () => {
    expect(needsRotate(500, 500, true)).toBe(false);
  });
});

describe('isIosBrowser', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
  const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
  it('an iPhone in Safari gets the Add to Home Screen line', () => {
    expect(isIosBrowser(iphone, 5, false)).toBe(true);
  });
  it('an iPad reporting a Mac with touch counts', () => {
    expect(isIosBrowser(ipad, 5, false)).toBe(true);
  });
  it('a real Mac does not', () => {
    expect(isIosBrowser(ipad, 0, false)).toBe(false);
  });
  it('already installed: nothing to offer', () => {
    expect(isIosBrowser(iphone, 5, true)).toBe(false);
  });
});
