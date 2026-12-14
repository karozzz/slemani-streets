import { describe, expect, it } from 'vitest';
import { FACADE_LOOK, FacadeLookSchema } from '../../src/content/facades';

type Rgb = readonly [number, number, number];

function toSrgb(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** HSL saturation of a linear RGB colour as it appears on screen (sRGB-encoded). */
function saturation(linear: Rgb): number {
  const [r, g, b] = linear.map(toSrgb) as [number, number, number];
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const l = (hi + lo) / 2;
  const d = hi - lo;
  return d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
}

function meanSaturation(colors: readonly Rgb[]): number {
  return colors.reduce((sum, c) => sum + saturation(c), 0) / colors.length;
}

/**
 * Mean HSL saturation of the original sign palette (pure red / blue / green / amber / magenta / orange / teal
 * boards), measured on the palette as committed in 541e904f before the facade-look pass.
 */
const OLD_SIGN_MEAN_SATURATION = 0.5593737009976796;

describe('facade look keys', () => {
  it('parses the shipped look through the schema', () => {
    expect(() => FacadeLookSchema.parse(FACADE_LOOK)).not.toThrow();
  });

  it('keeps sign share strictly between none and all bays', () => {
    expect(FACADE_LOOK.signShare).toBeGreaterThan(0);
    expect(FACADE_LOOK.signShare).toBeLessThan(1);
    expect(FACADE_LOOK.signShare).toBeGreaterThan(0.4);
    expect(FACADE_LOOK.signShare).toBeLessThan(0.7);
  });

  it('keeps window reflectance below a mirror and above the old dead-glass level', () => {
    expect(FACADE_LOOK.windowFresnelBase).toBeLessThan(1);
    expect(FACADE_LOOK.windowFresnelBase).toBeGreaterThan(0.22);
    expect(FACADE_LOOK.windowReflectivity).toBeGreaterThan(0.55);
    expect(FACADE_LOOK.windowReflectivity).toBeLessThanOrEqual(1);
    const normalIncidence = FACADE_LOOK.windowFresnelBase * FACADE_LOOK.windowReflectivity;
    expect(normalIncidence).toBeLessThan(0.5);
    const grazing = (FACADE_LOOK.windowFresnelBase + FACADE_LOOK.windowFresnelGrazing) * FACADE_LOOK.windowReflectivity;
    expect(grazing).toBeLessThan(1);
  });

  it('keeps office glass less reflective than a mirror', () => {
    const panel = FACADE_LOOK.windowFresnelBase * FACADE_LOOK.panelReflectivity;
    expect(panel).toBeLessThan(0.3);
    expect(FACADE_LOOK.panelReflectivity).toBeLessThanOrEqual(FACADE_LOOK.windowReflectivity);
  });

  it('uses coarse goods cells, a mild pane tilt and a sky-leaning ground cap', () => {
    expect(FACADE_LOOK.goodsCell).toBeGreaterThanOrEqual(0.25);
    expect(FACADE_LOOK.goodsContrast).toBeLessThan(0.6);
    expect(FACADE_LOOK.paneTilt).toBeGreaterThan(0);
    expect(FACADE_LOOK.paneTilt).toBeLessThanOrEqual(0.5);
    expect(FACADE_LOOK.paneGroundMax).toBeLessThan(0.5);
    // Largest upward pane tilt plus the full floor lift stays a nudge, not a flip of the reflection.
    const maxLift =
      (1 - FACADE_LOOK.paneTiltPivot) * FACADE_LOOK.paneTilt + FACADE_LOOK.paneLiftFloors * FACADE_LOOK.paneFloorLift;
    expect(maxLift).toBeLessThan(0.5);
    expect(FACADE_LOOK.paneSkyBand).toBeLessThanOrEqual(0.5);
  });

  it('keeps the plain strip of sign-less bays a muted, darker wall tone', () => {
    expect(FACADE_LOOK.signlessShade).toBeGreaterThan(0.5);
    expect(FACADE_LOOK.signlessShade).toBeLessThan(1);
    expect(FACADE_LOOK.signlessHousing).toBeGreaterThan(0);
  });

  it('rejects out-of-range sign and window keys', () => {
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, signShare: 1 })).toThrow();
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, signShare: 0 })).toThrow();
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, windowFresnelBase: 1 })).toThrow();
  });
});

describe('sign palette', () => {
  it('is at least 20% less saturated than the original palette', () => {
    const mean = meanSaturation(FACADE_LOOK.signs);
    expect(mean).toBeLessThanOrEqual(OLD_SIGN_MEAN_SATURATION * 0.8);
  });

  it('keeps hue variety and a light and a dark board for lettering contrast', () => {
    expect(FACADE_LOOK.signs.length).toBeGreaterThanOrEqual(8);
    const lums = FACADE_LOOK.signs.map((c) => 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2]);
    expect(Math.max(...lums)).toBeGreaterThan(0.8);
    expect(Math.min(...lums)).toBeLessThan(0.15);
    const saturated = FACADE_LOOK.signs.filter((c) => saturation(c) > 0.25);
    expect(saturated.length).toBeGreaterThanOrEqual(6);
  });
});

describe('awning look', () => {
  it('keeps awnings on a minority of shop bays, including the open boost', () => {
    expect(FACADE_LOOK.awningShare).toBeGreaterThan(0.2);
    expect(FACADE_LOOK.awningShare + FACADE_LOOK.awningOpenBoost).toBeLessThan(0.6);
  });

  it('keeps the canopy geometry plausible and the palette faded', () => {
    expect(FACADE_LOOK.awningHeight).toBeGreaterThanOrEqual(0.4);
    expect(FACADE_LOOK.awningHeight).toBeLessThanOrEqual(0.8);
    expect(FACADE_LOOK.awningOut / FACADE_LOOK.awningHeight).toBeLessThan(FACADE_LOOK.bumpMaxSlope);
    expect(FACADE_LOOK.awnings.length).toBeGreaterThanOrEqual(5);
    expect(meanSaturation(FACADE_LOOK.awnings)).toBeLessThan(0.7);
  });

  it('rejects out-of-range awning keys', () => {
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, awningShare: 1 })).toThrow();
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, awningHeight: 2 })).toThrow();
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, awningStripeWidth: 0 })).toThrow();
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, awningShadowStrength: 1.5 })).toThrow();
  });
});

describe('room interior look', () => {
  const room = FACADE_LOOK.room;

  it('uses a plausible room depth, a varied palette and darker floors than ceilings', () => {
    expect(room.depth).toBeGreaterThanOrEqual(3);
    expect(room.depth).toBeLessThanOrEqual(4);
    expect(room.walls.length).toBeGreaterThanOrEqual(6);
    expect(room.ceilingShade).toBeGreaterThan(room.backShade);
    expect(room.floorShade).toBeLessThan(room.backShade);
    expect(room.curtainFullShare + room.curtainBothShare).toBeLessThanOrEqual(1);
  });

  it('rejects out-of-range room keys', () => {
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, room: { ...room, depth: 10 } })).toThrow();
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, room: { ...room, fade: [90, 30] } })).toThrow();
    expect(() =>
      FacadeLookSchema.parse({ ...FACADE_LOOK, room: { ...room, curtainFullShare: 0.8, curtainBothShare: 0.5 } }),
    ).toThrow();
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, room: { ...room, litBoost: 0.5 } })).toThrow();
    expect(() => FacadeLookSchema.parse({ ...FACADE_LOOK, room: { ...room, walls: [[0.5, 0.5, 0.5]] } })).toThrow();
  });
});
