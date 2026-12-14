import { afterEach, describe, expect, it, vi } from 'vitest';
import { TIME_OF_DAY, TimeOfDaySchema, type TimeOfDayConfig } from '../../src/content/timeOfDay';
import {
  GameClock,
  celestialDirection,
  createState,
  declination,
  elevationDeg,
  evaluate,
  hourCurve,
  keyPair,
  moonDirection,
  nightFactor,
  parseHour,
  sunDirection,
  wrapHour,
} from '../../src/game/world/TimeOfDay';
import { DEFAULT_SETTINGS, SettingsSchema, loadSettings } from '../../src/game/state/Settings';

const CFG = TIME_OF_DAY;
const DEG = Math.PI / 180;

function raw(): Record<string, unknown> {
  return structuredClone(CFG) as unknown as Record<string, unknown>;
}

function norm(v: readonly number[]): number {
  return Math.hypot(v[0] as number, v[1] as number, v[2] as number);
}

function sunElevationAt(hour: number): number {
  return elevationDeg(sunDirection(CFG, hour));
}

/** First hour in [from, to] (step 1 min) where the sun elevation crosses zero in the given direction. */
function crossing(from: number, to: number, rising: boolean): number {
  for (let h = from; h < to; h += 1 / 60) {
    const a = sunElevationAt(h);
    const b = sunElevationAt(h + 1 / 60);
    if (rising ? a < 0 && b >= 0 : a >= 0 && b < 0) return h;
  }
  return Number.NaN;
}

describe('time of day content', () => {
  it('parses and has keys strictly ascending by elevation', () => {
    expect(() => TimeOfDaySchema.parse(raw())).not.toThrow();
    for (let i = 1; i < CFG.keys.length; i++) {
      expect(CFG.keys[i]!.elevation).toBeGreaterThan(CFG.keys[i - 1]!.elevation);
    }
  });

  it('spans deep night to a high sun', () => {
    expect(CFG.keys[0]!.elevation).toBeLessThanOrEqual(-18);
    expect(CFG.keys[CFG.keys.length - 1]!.elevation).toBeGreaterThanOrEqual(60);
  });

  it('exposes the night more than the day at every night key', () => {
    const day = CFG.keys[CFG.keys.length - 1]!;
    for (const k of CFG.keys.filter((key) => key.elevation < 0)) {
      expect(k.exposure).toBeGreaterThan(day.exposure);
    }
  });

  it('keeps the night readable and the sky glowing at the horizon', () => {
    for (const k of CFG.keys.filter((key) => key.elevation <= -12)) {
      expect(k.exposure * k.hemiIntensity).toBeGreaterThan(0.5);
      const zenithLum = k.zenith[0] + k.zenith[1] + k.zenith[2];
      const horizonLum = k.horizon[0] + k.horizon[1] + k.horizon[2];
      expect(zenithLum).toBeLessThan(horizonLum);
    }
  });

  it('rejects bad values', () => {
    const neg = raw();
    const keys = neg.keys as Array<Record<string, unknown>>;
    keys[0]!.sunIntensity = -1;
    expect(TimeOfDaySchema.safeParse(neg).success).toBe(false);

    const hour = raw();
    hour.windowShare = [
      [25, 0.5],
      [3, 0.1],
    ];
    expect(TimeOfDaySchema.safeParse(hour).success).toBe(false);

    const share = raw();
    share.shopShare = [
      [1, 1.5],
      [3, 0.1],
    ];
    expect(TimeOfDaySchema.safeParse(share).success).toBe(false);
  });
});

describe('sun path', () => {
  it('peaks near 90 - latitude + declination at solar noon, due south', () => {
    const expected = 90 - CFG.latitude + declination(CFG.dayOfYear) / DEG;
    const d = sunDirection(CFG, CFG.solarNoonHour);
    expect(elevationDeg(d)).toBeCloseTo(expected, 0);
    expect(Math.abs(elevationDeg(d) - expected)).toBeLessThan(0.5);
    expect(d[2]).toBeGreaterThan(0);
    expect(Math.abs(d[0])).toBeLessThan(0.02);
  });

  it('rises in the east and sets in the west', () => {
    expect(sunDirection(CFG, 8)[0]).toBeGreaterThan(0);
    expect(sunDirection(CFG, 16)[0]).toBeLessThan(0);
  });

  it('is below the horizon at night and above it at 06:00 and 18:00', () => {
    expect(sunDirection(CFG, 0)[1]).toBeLessThan(0);
    expect(sunDirection(CFG, 3)[1]).toBeLessThan(0);
    expect(sunDirection(CFG, 6)[1]).toBeGreaterThan(0);
    expect(sunDirection(CFG, 18)[1]).toBeGreaterThan(0);
  });

  it('rises between 04:45 and 05:45 and sets between 18:15 and 19:15', () => {
    const rise = crossing(0, 12, true);
    const set = crossing(12, 24, false);
    expect(rise).toBeGreaterThan(4.75);
    expect(rise).toBeLessThan(5.75);
    expect(set).toBeGreaterThan(18.25);
    expect(set).toBeLessThan(19.25);
  });

  it('gives unit directions all day', () => {
    for (let h = 0; h < 24; h += 0.25) {
      expect(norm(sunDirection(CFG, h))).toBeCloseTo(1, 6);
      expect(norm(moonDirection(CFG, h))).toBeCloseTo(1, 6);
    }
  });

  it('stays finite at the pole and the equator edge cases', () => {
    for (const lat of [90, -90, 0]) {
      for (const decl of [0, 23.44 * DEG, -23.44 * DEG, 90 * DEG]) {
        for (const ha of [0, Math.PI / 2, Math.PI, -Math.PI / 3]) {
          const d = celestialDirection(lat, decl, ha);
          expect(d.every(Number.isFinite)).toBe(true);
          expect(norm(d)).toBeCloseTo(1, 6);
        }
      }
    }
  });
});

describe('moon', () => {
  it('is up at midnight with the full-moon lag and down at noon', () => {
    expect(moonDirection(CFG, 0)[1]).toBeGreaterThan(0);
    expect(moonDirection(CFG, 12)[1]).toBeLessThan(0);
  });
});

describe('nightFactor', () => {
  it('is 0 at nightStart and above, 1 at nightFull and below', () => {
    expect(nightFactor(CFG, CFG.nightStart)).toBe(0);
    expect(nightFactor(CFG, 60)).toBe(0);
    expect(nightFactor(CFG, CFG.nightFull)).toBe(1);
    expect(nightFactor(CFG, -80)).toBe(1);
  });

  it('rises monotonically as the sun sinks', () => {
    let prev = -1;
    for (let e = CFG.nightStart; e >= CFG.nightFull; e -= 0.25) {
      const n = nightFactor(CFG, e);
      expect(n).toBeGreaterThanOrEqual(prev);
      prev = n;
    }
  });
});

describe('hourCurve', () => {
  const pts: Array<[number, number]> = [
    [6, 0],
    [12, 1],
    [18, 0.5],
  ];

  it('interpolates linearly and hits the points exactly', () => {
    expect(hourCurve(pts, 9)).toBeCloseTo(0.5, 9);
    expect(hourCurve(pts, 12)).toBe(1);
    expect(hourCurve(pts, 6)).toBe(0);
    expect(hourCurve(pts, 15)).toBeCloseTo(0.75, 9);
  });

  it('wraps across midnight', () => {
    expect(
      hourCurve(
        [
          [22, 1],
          [2, 0],
        ],
        0,
      ),
    ).toBeCloseTo(0.5, 9);
    expect(hourCurve(pts, 0)).toBeCloseTo(0.25, 9);
    expect(hourCurve(pts, 23)).toBeCloseTo(0.5 * (1 - 5 / 12), 9);
  });

  it('accepts unsorted points', () => {
    const shuffled: Array<[number, number]> = [pts[2]!, pts[0]!, pts[1]!];
    for (const h of [0, 3, 9, 14, 20]) {
      expect(hourCurve(shuffled, h)).toBeCloseTo(hourCurve(pts, h), 9);
    }
  });

  it('wraps hours outside 0..24', () => {
    expect(hourCurve(pts, 33)).toBeCloseTo(hourCurve(pts, 9), 9);
    expect(hourCurve(pts, -15)).toBeCloseTo(hourCurve(pts, 9), 9);
    expect(hourCurve(pts, 24)).toBeCloseTo(hourCurve(pts, 0), 9);
  });
});

describe('wrapHour', () => {
  it('wraps into [0, 24)', () => {
    expect(wrapHour(25)).toBe(1);
    expect(wrapHour(-1)).toBe(23);
    expect(wrapHour(24)).toBe(0);
    expect(wrapHour(0)).toBe(0);
    expect(wrapHour(12.5)).toBe(12.5);
    expect(wrapHour(-49)).toBe(23);
  });
});

describe('parseHour', () => {
  it('parses whole, fractional and clock forms', () => {
    expect(parseHour('21')).toBe(21);
    expect(parseHour('18.5')).toBe(18.5);
    expect(parseHour('6:30')).toBe(6.5);
    expect(parseHour(' 7 ')).toBe(7);
  });

  it('wraps 24 to 0', () => {
    expect(parseHour('24')).toBe(0);
  });

  it('returns null for junk and out-of-range input', () => {
    expect(parseHour('abc')).toBeNull();
    expect(parseHour('')).toBeNull();
    expect(parseHour('  ')).toBeNull();
    expect(parseHour(null)).toBeNull();
    expect(parseHour('25')).toBeNull();
    expect(parseHour('-3')).toBeNull();
    expect(parseHour('1e2')).toBeNull();
  });
});

describe('keyPair', () => {
  const keys = CFG.keys;
  const first = keys[0]!;
  const last = keys[keys.length - 1]!;

  it('clamps at both ends', () => {
    const lo = keyPair(keys, -200);
    expect(lo.a).toBe(first);
    expect(lo.b).toBe(first);
    expect(lo.t).toBe(0);
    const hi = keyPair(keys, 200);
    expect(hi.a).toBe(last);
    expect(hi.b).toBe(last);
    expect(hi.t).toBe(0);
  });

  it('blends between neighbours', () => {
    const mid = (keys[1]!.elevation + keys[2]!.elevation) / 2;
    const p = keyPair(keys, mid);
    expect(p.a).toBe(keys[1]);
    expect(p.b).toBe(keys[2]);
    expect(p.t).toBeCloseTo(0.5, 9);
  });

  it('is exact at a key', () => {
    const p = keyPair(keys, keys[3]!.elevation);
    expect(p.b).toBe(keys[3]);
    expect(p.t).toBe(1);
  });
});

describe('evaluate', () => {
  const day = CFG.keys[CFG.keys.length - 1]!;

  it('at noon is full day with day colours', () => {
    const st = evaluate(CFG, 12, createState());
    expect(st.night).toBe(0);
    expect(st.lightsOn).toBe(false);
    expect(st.lightIntensity).toBeCloseTo(day.sunIntensity, 6);
    for (let i = 0; i < 3; i++) {
      expect(st.zenith[i]).toBeCloseTo(day.zenith[i]!, 6);
      expect(st.horizon[i]).toBeCloseTo(day.horizon[i]!, 6);
      expect(st.hemiSky[i]).toBeCloseTo(day.hemiSky[i]!, 6);
    }
    expect(st.exposure).toBeCloseTo(day.exposure, 6);
    expect(st.stars).toBe(0);
    expect(st.shopShare).toBe(1);
  });

  it('at midnight is night lit by the moon', () => {
    const st = evaluate(CFG, 0, createState());
    expect(st.night).toBe(1);
    expect(st.lightsOn).toBe(true);
    expect([...st.lightColor]).toEqual([...CFG.moonColor]);
    expect(st.lightIntensity).toBeGreaterThan(0);
    expect(st.lightDir[1]).toBeGreaterThanOrEqual(Math.sin(CFG.minLightElevation * DEG) - 1e-9);
    expect(st.stars).toBeGreaterThan(0.9);
  });

  it('lights windows more in the evening and closes shops at night', () => {
    const evening = evaluate(CFG, 21, createState()).windowShare;
    const noon = evaluate(CFG, 12, createState()).windowShare;
    expect(evening).toBeGreaterThan(noon);
    expect(evaluate(CFG, 3, createState()).shopShare).toBeLessThan(0.5);
  });

  it('keeps the light direction unit length and above the minimum elevation', () => {
    const minY = Math.sin(CFG.minLightElevation * DEG);
    const st = createState();
    for (let h = 0; h < 24; h += 0.25) {
      evaluate(CFG, h, st);
      expect(norm(st.lightDir)).toBeCloseTo(1, 6);
      expect(st.lightDir[1]).toBeGreaterThanOrEqual(minY - 1e-9);
    }
  });

  it('never produces NaN or negative light', () => {
    const st = createState();
    for (let h = 0; h <= 24; h += 0.1) {
      evaluate(CFG, h, st);
      const flat = [
        st.hour,
        st.night,
        st.sunElevation,
        st.lightIntensity,
        st.hemiIntensity,
        st.exposure,
        st.stars,
        st.moon,
        st.windowShare,
        st.shopShare,
        st.grade.contrast,
        st.grade.saturation,
        st.grade.lift,
        ...st.sunDir,
        ...st.moonDir,
        ...st.lightDir,
        ...st.lightColor,
        ...st.zenith,
        ...st.horizon,
        ...st.haze,
        ...st.glow,
        ...st.hemiSky,
        ...st.hemiGround,
        ...st.cloudLit,
        ...st.cloudShadow,
        ...st.grade.shadowTint,
        ...st.grade.highlightTint,
      ];
      expect(flat.every(Number.isFinite)).toBe(true);
      expect(st.lightIntensity).toBeGreaterThanOrEqual(0);
    }
  });

  it('writes in place and wraps the hour', () => {
    const st = createState();
    const sunDir = st.sunDir;
    expect(evaluate(CFG, 26, st)).toBe(st);
    expect(st.sunDir).toBe(sunDir);
    expect(st.hour).toBe(2);
  });

  it('hands the light from sun to moon at zero intensity, so the shadows never jump', () => {
    const st = createState();
    const step = 1 / 600;
    let prevDir = [...evaluate(CFG, 0, st).lightDir];
    let prevI = st.lightIntensity;
    let flips = 0;
    for (let h = step; h <= 24; h += step) {
      evaluate(CFG, h, st);
      const d = st.lightDir;
      const cos = d[0] * prevDir[0]! + d[1] * prevDir[1]! + d[2] * prevDir[2]!;
      if (cos < 0.99) {
        flips++;
        expect(Math.max(prevI, st.lightIntensity)).toBeLessThan(0.01);
      }
      // No step in brightness anywhere in the day either.
      expect(Math.abs(st.lightIntensity - prevI)).toBeLessThan(0.02);
      prevDir = [...d];
      prevI = st.lightIntensity;
    }
    expect(flips).toBe(2);
  });

  it('matches the daytime keys exactly at the probe hour', () => {
    const st = evaluate(CFG, CFG.probeHour, createState());
    // At or above the lowest full-day key, so the look is the `LIGHTING` / `POSTFX` one.
    expect(st.sunElevation).toBeGreaterThanOrEqual(CFG.keys[CFG.keys.length - 2]!.elevation);
    expect([...st.horizon]).toEqual([...day.horizon]);
    expect([...st.zenith]).toEqual([...day.zenith]);
    expect(st.exposure).toBe(day.exposure);
    expect(st.night).toBe(0);
    expect(st.windowShare).toBeCloseTo(0.035, 9);
    expect(st.shopShare).toBe(1);
  });

  it('writes the sun and moon directions into the state arrays', () => {
    const st = createState();
    const { sunDir, moonDir } = st;
    evaluate(CFG, 9, st);
    expect(st.sunDir).toBe(sunDir);
    expect(st.moonDir).toBe(moonDir);
    expect([...st.sunDir]).toEqual(sunDirection(CFG, 9));
    expect([...st.moonDir]).toEqual(moonDirection(CFG, 9));
    const out: [number, number, number] = [0, 0, 0];
    expect(sunDirection(CFG, 9, out)).toBe(out);
  });

  it('uses the sun for light by day', () => {
    const st = evaluate(CFG, 14, createState());
    expect(st.lightIntensity).toBeGreaterThan(CFG.moonIntensity);
    expect(st.lightColor[0]).not.toBe(CFG.moonColor[0]);
  });
});

describe('GameClock', () => {
  it('runs 60 real seconds per game hour at a 24 minute day', () => {
    const c = new GameClock(6, 24);
    c.advance(60);
    expect(c.hour).toBeCloseTo(7, 9);
  });

  it('wraps past 24', () => {
    const c = new GameClock(23.5, 24);
    c.advance(60);
    expect(c.hour).toBeCloseTo(0.5, 9);
  });

  it('runs night hours faster, across midnight', () => {
    const night = { from: 20.5, to: 5, speed: 3 };
    const c = new GameClock(23, 24, night);
    c.advance(60);
    expect(c.hour).toBeCloseTo(2, 9);
    const day = new GameClock(12, 24, night);
    day.advance(60);
    expect(day.hour).toBeCloseTo(13, 9);
  });

  it('wraps its start hour', () => {
    expect(new GameClock(26, 24).hour).toBe(2);
  });

  it('does not move while frozen', () => {
    const c = new GameClock(10, 24);
    c.frozen = true;
    c.advance(600);
    expect(c.hour).toBe(10);
  });

  it('ignores negative and NaN dt', () => {
    const c = new GameClock(10, 24);
    c.advance(-30);
    c.advance(Number.NaN);
    c.advance(0);
    expect(c.hour).toBe(10);
  });

  it('set ignores NaN and wraps', () => {
    const c = new GameClock(10, 24);
    c.set(Number.NaN);
    expect(c.hour).toBe(10);
    c.set(Number.POSITIVE_INFINITY);
    expect(c.hour).toBe(10);
    c.set(25);
    expect(c.hour).toBe(1);
  });
});

describe('day speed settings', () => {
  const store = new Map<string, string>();

  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });

  function stubStorage(): void {
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  }

  it('defaults to a normal, running clock', () => {
    expect(DEFAULT_SETTINGS.daySpeed).toBe('normal');
    expect(DEFAULT_SETTINGS.timeFrozen).toBe(false);
    expect(SettingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
  });

  it('rejects a bad frozen hour and an unknown speed', () => {
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, frozenHour: 25 }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, frozenHour: -1 }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, daySpeed: 'turbo' }).success).toBe(false);
  });

  it('has a day length for every speed', () => {
    const cfg: TimeOfDayConfig = CFG;
    for (const speed of SettingsSchema.shape.daySpeed.options) {
      expect(cfg.dayMinutes[speed]).toBeGreaterThan(0);
    }
  });

  it('falls back per field when saved values are invalid', () => {
    stubStorage();
    store.set('shar.settings', JSON.stringify({ daySpeed: 'turbo', frozenHour: 25, timeFrozen: true, volume: 0.5 }));
    const s = loadSettings();
    expect(s.daySpeed).toBe('normal');
    expect(s.frozenHour).toBe(12);
    expect(s.timeFrozen).toBe(true);
    expect(s.volume).toBe(0.5);
  });

  it('keeps valid saved time settings and defaults when nothing is saved', () => {
    stubStorage();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    store.set('shar.settings', JSON.stringify({ daySpeed: 'fast', frozenHour: 21.5 }));
    const s = loadSettings();
    expect(s.daySpeed).toBe('fast');
    expect(s.frozenHour).toBe(21.5);
  });

  it('starts with story missions on, and keeps a saved free-roam choice (old saves default to the story)', () => {
    stubStorage();
    expect(DEFAULT_SETTINGS.storyMissions).toBe(true);
    store.set('shar.settings', JSON.stringify({ volume: 0.4 }));
    expect(loadSettings().storyMissions).toBe(true);
    store.set('shar.settings', JSON.stringify({ storyMissions: false }));
    expect(loadSettings().storyMissions).toBe(false);
    store.set('shar.settings', JSON.stringify({ storyMissions: 'no' }));
    expect(loadSettings().storyMissions).toBe(true);
  });
});
