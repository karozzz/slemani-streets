import { describe, expect, it } from 'vitest';
import { CAMERA_TUNING, CameraTuningSchema } from '../../src/content/camera';
import { HAZE, LIGHTING, LightingSchema, SUN_DIRECTION, shadowTexel } from '../../src/content/lighting';
import { TIERS, type TierId } from '../../src/engine/render/QualityTiers';
import { TIME_OF_DAY } from '../../src/content/timeOfDay';
import { cloudMaskAt, skyColorAt, type SkyLook } from '../../src/game/world/Sky';
import { createState, evaluate } from '../../src/game/world/TimeOfDay';

const dir = (x: number, y: number, z: number): { x: number; y: number; z: number } => ({ x, y, z });
const luma = (c: readonly number[]): number => 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);

describe('lighting content', () => {
  it('parses and has a unit sun direction', () => {
    expect(() => LightingSchema.parse(LIGHTING)).not.toThrow();
    expect(() => CameraTuningSchema.parse(CAMERA_TUNING)).not.toThrow();
    expect(Math.hypot(...SUN_DIRECTION)).toBeCloseTo(1, 6);
    expect(SUN_DIRECTION[1]).toBeGreaterThan(0.5);
  });

  it('rejects shadow cascades that do not ascend, and cascades beyond the view distance', () => {
    const shadow = { ...LIGHTING.shadow, cascades: { ...LIGHTING.shadow.cascades, high: [90, 22, 350] } };
    expect(() => LightingSchema.parse({ ...LIGHTING, shadow })).toThrow();
    for (const id of ['high', 'medium'] as const) {
      expect(LIGHTING.shadow.cascades[id].at(-1) ?? 0).toBeLessThanOrEqual(TIERS[id].viewDistance);
    }
  });

  it('keeps at least one near cascade with every caster', () => {
    expect(LIGHTING.shadow.bigCastersFromCascade).toBeGreaterThanOrEqual(1);
    expect(LIGHTING.shadow.bigCastersFromCascade).toBeLessThan(LIGHTING.shadow.cascades.high.length);
  });

  it('rejects an unknown tone mapping', () => {
    expect(() => LightingSchema.parse({ ...LIGHTING, toneMapping: 'filmic' })).toThrow();
  });

  it('keeps shadow normal bias near 0.4 texel for every tier with shadows', () => {
    for (const id of ['high', 'medium', 'low'] as const satisfies readonly TierId[]) {
      const size = TIERS[id].shadowMapSize;
      if (size === 0) continue;
      const texel = shadowTexel(size, LIGHTING.shadow.halfExtent);
      const ratio = LIGHTING.shadow[id].normalBias / texel;
      expect(ratio).toBeGreaterThan(0.3);
      expect(ratio).toBeLessThan(0.5);
    }
  });

  it('carries the sky environment light on the top tier only, never negative', () => {
    const k = LIGHTING.environmentIntensity;
    expect(k.high).toBeGreaterThan(0);
    expect(k.medium).toBeGreaterThanOrEqual(0);
    expect(k.low).toBeGreaterThanOrEqual(0);
    expect(() => LightingSchema.parse({ ...LIGHTING, environmentIntensity: { ...k, high: -1 } })).toThrow();
  });

  it('uses a larger shadow box when flying and a hysteresis band that does not invert', () => {
    expect(LIGHTING.shadow.flyHalfExtent).toBeGreaterThan(LIGHTING.shadow.halfExtent);
    expect(LIGHTING.shadow.flyExitAltitude).toBeLessThan(LIGHTING.shadow.flyEnterAltitude);
  });
});

describe('skyColorAt', () => {
  it('is the haze (fog) colour at the horizon, so there is no seam', () => {
    const c = skyColorAt(dir(0, 0, -1));
    for (let i = 0; i < 3; i++) expect(c[i]).toBeCloseTo((HAZE[i] ?? 0) + sunAddition(0, 0, -1)[i]!, 6);
    const away = skyColorAt(dir(-SUN_DIRECTION[0], 0, -SUN_DIRECTION[2]));
    for (let i = 0; i < 3; i++) expect(away[i]).toBeCloseTo(HAZE[i] ?? 0, 3);
  });

  it('approaches the zenith colour straight up, away from the sun glow', () => {
    const c = skyColorAt(dir(0, 1, 0));
    const z = LIGHTING.sky.zenith;
    for (let i = 0; i < 3; i++) expect(Math.abs(c[i]! - z[i]!)).toBeLessThan(0.05);
    expect(c[2]).toBeGreaterThan(c[0]);
  });

  it('gets bluer with height and brighter toward the sun', () => {
    const low = skyColorAt(dir(0.9, 0.1, 0.43));
    const high = skyColorAt(dir(0.5, 0.8, -0.3));
    expect(high[0]).toBeLessThan(low[0]);
    const [sx, sy, sz] = SUN_DIRECTION;
    const nearSun = skyColorAt(dir(sx, sy, sz));
    const offSun = skyColorAt(dir(-sx, sy, -sz));
    expect(luma(nearSun)).toBeGreaterThan(luma(offSun) + 1);
  });

  it('is the dimmed horizon colour below the horizon', () => {
    const c = skyColorAt(dir(0, -0.5, -0.5));
    for (let i = 0; i < 3; i++) expect(c[i]).toBeCloseTo((HAZE[i] ?? 0) * LIGHTING.sky.belowHorizon, 6);
  });
});

describe('skyColorAt at night', () => {
  const st = evaluate(TIME_OF_DAY, 0, createState());
  const look: SkyLook = {
    zenith: st.zenith,
    horizon: st.horizon,
    haze: st.haze,
    glow: st.glow,
    sunDir: st.sunDir,
    sunDisc: 0,
  };

  it('is darker than the day sky overhead and near the horizon', () => {
    for (const d of [dir(0, 1, 0), dir(0, 0.3, -0.95), dir(0, 0.01, -1)]) {
      expect(luma(skyColorAt(d, look))).toBeLessThan(luma(skyColorAt(d)));
    }
  });

  it('is the haze colour plus the glow at the horizon', () => {
    const d = dir(0, 0, -1);
    const c = skyColorAt(d, look);
    const sd = look.sunDir;
    const dot = Math.max(0, d.x * sd[0] + d.y * sd[1] + d.z * sd[2]);
    const s = LIGHTING.sky;
    const g = Math.pow(dot, s.haloPower) * s.haloStrength;
    for (let i = 0; i < 3; i++) expect(c[i]).toBeCloseTo(look.haze[i]! + g * look.glow[i]!, 6);
  });

  it('is the dimmed haze below the horizon', () => {
    const c = skyColorAt(dir(0.3, -0.4, 0.5), look);
    for (let i = 0; i < 3; i++) expect(c[i]).toBeCloseTo(look.haze[i]! * LIGHTING.sky.belowHorizon, 9);
  });
});

function sunAddition(x: number, y: number, z: number): number[] {
  const s = LIGHTING.sky;
  const d = Math.max(0, x * SUN_DIRECTION[0] + y * SUN_DIRECTION[1] + z * SUN_DIRECTION[2]);
  const glow = Math.pow(d, s.haloPower) * s.haloStrength + Math.pow(d, s.discPower) * s.discStrength;
  return s.glowColor.map((g) => g * glow);
}

describe('clouds', () => {
  const clouds = LIGHTING.clouds;

  it('parses and has ordered fade bounds and fewer octaves on lower tiers', () => {
    expect(() => LightingSchema.parse(LIGHTING)).not.toThrow();
    expect(clouds.horizonFadeEnd).toBeGreaterThan(clouds.horizonFadeStart);
    expect(clouds.octaves.low).toBeLessThanOrEqual(clouds.octaves.medium);
    expect(clouds.octaves.medium).toBeLessThanOrEqual(clouds.octaves.high);
  });

  it('rejects out-of-range cloud numbers', () => {
    expect(() => LightingSchema.parse({ ...LIGHTING, clouds: { ...clouds, coverage: 1.5 } })).toThrow();
    expect(() =>
      LightingSchema.parse({ ...LIGHTING, clouds: { ...clouds, octaves: { ...clouds.octaves, low: 0 } } }),
    ).toThrow();
    expect(() => LightingSchema.parse({ ...LIGHTING, clouds: { ...clouds, opacity: -0.1 } })).toThrow();
    expect(() =>
      LightingSchema.parse({ ...LIGHTING, clouds: { ...clouds, horizonFadeStart: 0.5, horizonFadeEnd: 0.2 } }),
    ).toThrow();
  });

  it('vanishes at and below the horizon and is full overhead', () => {
    expect(cloudMaskAt(-0.5)).toBe(0);
    expect(cloudMaskAt(0)).toBe(0);
    expect(cloudMaskAt(1)).toBe(1);
    let prev = 0;
    for (let y = 0; y <= 1; y += 0.05) {
      const m = cloudMaskAt(y);
      expect(m).toBeGreaterThanOrEqual(prev);
      prev = m;
    }
  });

  it('keeps a deeper blue zenith than the horizon', () => {
    const zenith = skyColorAt(dir(0, 1, 0));
    expect(zenith[2]).toBeGreaterThan(zenith[0] * 2);
  });
});
