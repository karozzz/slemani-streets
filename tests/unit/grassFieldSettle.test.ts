import { describe, expect, it } from 'vitest';
import { GRASS_FIELD, TERRAIN_LOOK, type GrassTier } from '../../src/content/terrain';
import { GrassField, TuftSample, type TuftGroundSource } from '../../src/game/world/GrassField';

/** A small window so a full scan is a few hundred slots. */
const TIER: GrassTier = { radius: 4, cell: 0.5, perFrame: 40 };

function field(source: TuftGroundSource): GrassField {
  return new GrassField(GRASS_FIELD, TERRAIN_LOOK, TIER, source);
}

function counting(result: () => TuftSample): { source: TuftGroundSource; calls: () => number } {
  let n = 0;
  return {
    source: (_x, _z, _r, out) => {
      n++;
      out.h = 1;
      return result();
    },
    calls: () => n,
  };
}

/** Updates until a frame asks the source nothing more; returns the frames it took (capped). */
function settle(f: GrassField, calls: () => number, x: number, z: number): number {
  for (let frame = 1; frame <= 200; frame++) {
    const before = calls();
    f.update(x, z);
    if (calls() === before) return frame;
  }
  return 200;
}

describe('GrassField settling', () => {
  it('fills the window over a few frames, then stops asking the source while the window stays put', () => {
    const s = counting(() => TuftSample.place);
    const f = field(s.source);
    const frames = settle(f, s.calls, 10, 10);
    expect(frames).toBeGreaterThan(2);
    const filled = s.calls();
    for (let i = 0; i < 20; i++) f.update(10, 10);
    expect(s.calls()).toBe(filled);
  });

  it('keeps asking while slots wait for terrain, and places them once it arrives', () => {
    let ready = false;
    const s = counting(() => (ready ? TuftSample.place : TuftSample.pending));
    const f = field(s.source);
    for (let i = 0; i < 40; i++) f.update(10, 10);
    const waiting = s.calls();
    f.update(10, 10);
    expect(s.calls()).toBeGreaterThan(waiting);
    ready = true;
    const frames = settle(f, s.calls, 10, 10);
    expect(frames).toBeLessThan(200);
    const filled = s.calls();
    f.update(10, 10);
    expect(s.calls()).toBe(filled);
  });

  it('scatters again when the window moves to other cells', () => {
    const s = counting(() => TuftSample.place);
    const f = field(s.source);
    settle(f, s.calls, 10, 10);
    const filled = s.calls();
    f.update(10.1, 10.1);
    expect(s.calls()).toBe(filled);
    f.update(14, 10);
    expect(s.calls()).toBeGreaterThan(filled);
  });

  it('starts over after a tier change', () => {
    const s = counting(() => TuftSample.place);
    const f = field(s.source);
    settle(f, s.calls, 10, 10);
    const filled = s.calls();
    f.setTier({ radius: 3, cell: 0.5, perFrame: 40 });
    f.update(10, 10);
    expect(s.calls()).toBeGreaterThan(filled);
  });

  it('scatters a chunk again after invalidate, and only that chunk', () => {
    let result: TuftSample = TuftSample.place;
    const asked: Array<[number, number]> = [];
    const f = field((x, z, _r, out) => {
      asked.push([x, z]);
      out.h = 1;
      return result;
    });
    settle(f, () => asked.length, 10, 10);
    const filled = asked.length;
    f.update(10, 10);
    expect(asked.length).toBe(filled);

    // The ground under the square [9, 11) x [9, 11) changes (greybox replaced by the real chunk).
    asked.length = 0;
    result = TuftSample.none;
    f.invalidate(9, 9, 2);
    for (let i = 0; i < 20; i++) f.update(10, 10);
    expect(asked.length).toBeGreaterThan(0);
    for (const [x, z] of asked) {
      expect(x).toBeGreaterThanOrEqual(9);
      expect(x).toBeLessThan(11);
      expect(z).toBeGreaterThanOrEqual(9);
      expect(z).toBeLessThan(11);
    }
    const again = asked.length;
    f.update(10, 10);
    expect(asked.length).toBe(again);
  });
});
