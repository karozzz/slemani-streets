import type { TimeOfDayConfig, TimeOfDayKey } from '../../content/timeOfDay';

/** Pure day/night model (ADR-034): clock, sun and moon paths, and the look blended from elevation keys. */

export type Vec3 = [number, number, number];
type Rgb = readonly [number, number, number];

const DEG = Math.PI / 180;

/** Wraps an hour into [0, 24). */
export function wrapHour(h: number): number {
  const r = h % 24;
  return r < 0 ? r + 24 : r;
}

/** An hour from a URL parameter ("21", "18.5", "6:30"), wrapped to 0..24; null when missing or not a time. */
export function parseHour(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const m = /^\s*(\d{1,2}(?:\.\d+)?)(?::(\d{1,2}))?\s*$/.exec(raw);
  if (!m) return null;
  const h = Number(m[1]) + (m[2] !== undefined ? Number(m[2]) / 60 : 0);
  return Number.isFinite(h) && h <= 24 ? wrapHour(h) : null;
}

/** Solar declination (radians) on a day of the year (Cooper's formula). */
export function declination(dayOfYear: number): number {
  return 23.44 * DEG * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365);
}

/**
 * Unit direction towards a body on the celestial sphere in game axes (x east, y up, z south): latitude and
 * declination in degrees / radians, `hourAngle` in radians (0 = due south at its highest, positive = afternoon).
 */
export function celestialDirection(latitudeDeg: number, decl: number, hourAngle: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const phi = latitudeDeg * DEG;
  const sinAlt = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(hourAngle);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const cosAlt = Math.cos(alt);
  // Horizontal components in the local east / north frame.
  const east = -Math.cos(decl) * Math.sin(hourAngle);
  const north = Math.cos(phi) * Math.sin(decl) - Math.sin(phi) * Math.cos(decl) * Math.cos(hourAngle);
  const flat = Math.hypot(east, north);
  if (flat < 1e-9 || cosAlt < 1e-9) {
    out[0] = 0;
    out[1] = Math.sign(sinAlt) || 1;
    out[2] = 0;
    return out;
  }
  out[0] = (east / flat) * cosAlt;
  out[1] = sinAlt;
  out[2] = (-north / flat) * cosAlt;
  return out;
}

/** Sun direction at a clock hour for the configured place and day (written into `out` when given). */
export function sunDirection(cfg: TimeOfDayConfig, hour: number, out?: Vec3): Vec3 {
  const ha = (hour - cfg.solarNoonHour) * 15 * DEG;
  return celestialDirection(cfg.latitude, declination(cfg.dayOfYear), ha, out);
}

/** Moon direction: trails the sun by `moonLagHours` on a path tilted by `moonTiltDeg` (a full moon by default). */
export function moonDirection(cfg: TimeOfDayConfig, hour: number, out?: Vec3): Vec3 {
  const ha = (hour - cfg.solarNoonHour - cfg.moonLagHours) * 15 * DEG;
  return celestialDirection(cfg.latitude, -declination(cfg.dayOfYear) + cfg.moonTiltDeg * DEG, ha, out);
}

/** Elevation in degrees of a unit direction. */
export function elevationDeg(dir: readonly [number, number, number]): number {
  return Math.asin(Math.max(-1, Math.min(1, dir[1]))) / DEG;
}

function smooth01(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/** 0 by day, 1 at full night, eased in between (by sun elevation, degrees). */
export function nightFactor(cfg: TimeOfDayConfig, sunElevation: number): number {
  return smooth01((cfg.nightStart - sunElevation) / (cfg.nightStart - cfg.nightFull));
}

function ascending(points: ReadonlyArray<readonly [number, number]>): boolean {
  for (let i = 1; i < points.length; i++)
    if ((points[i] as readonly [number, number])[0] < (points[i - 1] as readonly [number, number])[0]) return false;
  return true;
}

/** Linear interpolation over (hour, value) pairs that wrap around midnight (copied only when not sorted by hour). */
export function hourCurve(points: ReadonlyArray<readonly [number, number]>, hour: number): number {
  const h = wrapHour(hour);
  const sorted = ascending(points) ? points : [...points].sort((a, b) => a[0] - b[0]);
  const n = sorted.length;
  for (let i = 0; i < n; i++) {
    const a = sorted[i] as readonly [number, number];
    const b = sorted[(i + 1) % n] as readonly [number, number];
    const end = b[0] > a[0] ? b[0] : b[0] + 24;
    const x = h < a[0] ? h + 24 : h;
    if (x <= end) return end > a[0] ? a[1] + ((b[1] - a[1]) * (x - a[0])) / (end - a[0]) : a[1];
  }
  return (sorted[0] as readonly [number, number])[1];
}

export interface Grade {
  contrast: number;
  saturation: number;
  shadowTint: Vec3;
  highlightTint: Vec3;
  lift: number;
}

/** Everything the renderer needs for one moment of the day. Reused in place (no per-frame garbage). */
export interface TimeOfDayState {
  hour: number;
  sunDir: Vec3;
  moonDir: Vec3;
  sunElevation: number;
  night: number;
  lightsOn: boolean;
  /** Direction of the shadow-casting light (sun by day, moon by night), elevation clamped. */
  lightDir: Vec3;
  lightColor: Vec3;
  lightIntensity: number;
  zenith: Vec3;
  horizon: Vec3;
  haze: Vec3;
  glow: Vec3;
  hemiSky: Vec3;
  hemiGround: Vec3;
  hemiIntensity: number;
  exposure: number;
  cloudLit: Vec3;
  cloudShadow: Vec3;
  stars: number;
  /** Moon disc visibility in the sky (0 below the horizon or by day). */
  moon: number;
  grade: Grade;
  windowShare: number;
  shopShare: number;
}

export function createState(): TimeOfDayState {
  const v = (): Vec3 => [0, 0, 0];
  return {
    hour: 0,
    sunDir: [0, 1, 0],
    moonDir: [0, -1, 0],
    sunElevation: 90,
    night: 0,
    lightsOn: false,
    lightDir: [0, 1, 0],
    lightColor: v(),
    lightIntensity: 0,
    zenith: v(),
    horizon: v(),
    haze: v(),
    glow: v(),
    hemiSky: v(),
    hemiGround: v(),
    hemiIntensity: 0,
    exposure: 1,
    cloudLit: v(),
    cloudShadow: v(),
    stars: 0,
    moon: 0,
    grade: { contrast: 1, saturation: 1, shadowTint: [1, 1, 1], highlightTint: [1, 1, 1], lift: 0 },
    windowShare: 0,
    shopShare: 1,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerp3(out: Vec3, a: Rgb, b: Rgb, t: number): void {
  out[0] = lerp(a[0], b[0], t);
  out[1] = lerp(a[1], b[1], t);
  out[2] = lerp(a[2], b[2], t);
}

export interface KeyPair {
  a: TimeOfDayKey;
  b: TimeOfDayKey;
  t: number;
}

function setPair(out: KeyPair, a: TimeOfDayKey, b: TimeOfDayKey, t: number): KeyPair {
  out.a = a;
  out.b = b;
  out.t = t;
  return out;
}

/**
 * The two keys around `elevation` and the blend between them (keys sorted by elevation, clamped at the ends),
 * written into `out` when given.
 */
export function keyPair(keys: readonly TimeOfDayKey[], elevation: number, out?: KeyPair): KeyPair {
  const first = keys[0] as TimeOfDayKey;
  const pair = out ?? { a: first, b: first, t: 0 };
  if (elevation <= first.elevation) return setPair(pair, first, first, 0);
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i] as TimeOfDayKey;
    if (elevation <= b.elevation) {
      const a = keys[i - 1] as TimeOfDayKey;
      const span = b.elevation - a.elevation;
      return setPair(pair, a, b, span > 0 ? smooth01((elevation - a.elevation) / span) : 0);
    }
  }
  const last = keys[keys.length - 1] as TimeOfDayKey;
  return setPair(pair, last, last, 0);
}

/** Scratch key pair reused by `evaluate` (created on the first call). */
let pairScratch: KeyPair | undefined;

function clampElevation(out: Vec3, dir: Vec3, minDeg: number): void {
  const minY = Math.sin(minDeg * DEG);
  if (dir[1] >= minY) {
    out[0] = dir[0];
    out[1] = dir[1];
    out[2] = dir[2];
    return;
  }
  const flat = Math.hypot(dir[0], dir[2]) || 1;
  const k = Math.cos(minDeg * DEG) / flat;
  out[0] = dir[0] * k;
  out[1] = minY;
  out[2] = dir[2] * k;
}

/** Fills `out` with the look at `hour` (wrapped to 0..24). Pure apart from writing into `out`. */
export function evaluate(cfg: TimeOfDayConfig, hour: number, out: TimeOfDayState): TimeOfDayState {
  out.hour = wrapHour(hour);
  const sun = sunDirection(cfg, out.hour, out.sunDir);
  const moon = moonDirection(cfg, out.hour, out.moonDir);
  const elev = elevationDeg(sun);
  out.sunElevation = elev;
  out.night = nightFactor(cfg, elev);
  out.lightsOn = out.night >= cfg.lightsOnAt;

  pairScratch = keyPair(cfg.keys, elev, pairScratch);
  const { a, b, t } = pairScratch;
  lerp3(out.zenith, a.zenith, b.zenith, t);
  lerp3(out.horizon, a.horizon, b.horizon, t);
  lerp3(out.haze, a.haze, b.haze, t);
  lerp3(out.glow, a.glow, b.glow, t);
  lerp3(out.hemiSky, a.hemiSky, b.hemiSky, t);
  lerp3(out.hemiGround, a.hemiGround, b.hemiGround, t);
  lerp3(out.cloudLit, a.cloudLit, b.cloudLit, t);
  lerp3(out.cloudShadow, a.cloudShadow, b.cloudShadow, t);
  out.hemiIntensity = lerp(a.hemiIntensity, b.hemiIntensity, t);
  out.exposure = lerp(a.exposure, b.exposure, t);
  out.stars = lerp(a.stars, b.stars, t);
  out.grade.contrast = lerp(a.grade.contrast, b.grade.contrast, t);
  out.grade.saturation = lerp(a.grade.saturation, b.grade.saturation, t);
  out.grade.lift = lerp(a.grade.lift, b.grade.lift, t);
  lerp3(out.grade.shadowTint, a.grade.shadowTint, b.grade.shadowTint, t);
  lerp3(out.grade.highlightTint, a.grade.highlightTint, b.grade.highlightTint, t);

  // One shadow-casting light: the sun while it outshines the moon, the moon after. Its intensity is the difference
  // of the two, so it fades to zero exactly where the direction flips and the shadows never jump.
  const sunI = lerp(a.sunIntensity, b.sunIntensity, t);
  const moonElev = elevationDeg(moon);
  const moonUp = smooth01(moonElev / 6);
  const moonI = cfg.moonIntensity * out.night * moonUp;
  if (sunI >= moonI) {
    clampElevation(out.lightDir, out.sunDir, cfg.minLightElevation);
    const sc = a.sunColor;
    const sd = b.sunColor;
    lerp3(out.lightColor, sc, sd, t);
    out.lightIntensity = sunI - moonI;
  } else {
    clampElevation(out.lightDir, out.moonDir, cfg.minLightElevation);
    out.lightColor[0] = cfg.moonColor[0];
    out.lightColor[1] = cfg.moonColor[1];
    out.lightColor[2] = cfg.moonColor[2];
    out.lightIntensity = moonI - sunI;
  }
  out.moon = out.night * smooth01(moonElev / 2 + 0.5);
  out.windowShare = hourCurve(cfg.windowShare, out.hour);
  out.shopShare = hourCurve(cfg.shopShare, out.hour);
  return out;
}

export interface NightClock {
  readonly from: number;
  readonly to: number;
  readonly speed: number;
}

/** True between `from` and `to` (the window may wrap past midnight). */
export function inNightHours(hour: number, n: NightClock): boolean {
  if (n.from === n.to) return false;
  return n.from < n.to ? hour >= n.from && hour < n.to : hour >= n.from || hour < n.to;
}

/** In-game clock: advances by real seconds at a day length, can be frozen at a fixed hour. */
export class GameClock {
  hour: number;
  /** Real minutes per in-game day. */
  dayMinutes: number;
  frozen = false;

  private readonly night: NightClock;

  constructor(startHour: number, dayMinutes: number, night: NightClock = { from: 0, to: 0, speed: 1 }) {
    this.hour = wrapHour(startHour);
    this.dayMinutes = dayMinutes;
    this.night = night;
  }

  /** Advances by `dt` real seconds (no-op while frozen); night hours run `night.speed` times faster. */
  advance(dt: number): void {
    if (this.frozen || !(dt > 0) || !(this.dayMinutes > 0)) return;
    const rate = inNightHours(this.hour, this.night) ? this.night.speed : 1;
    this.hour = wrapHour(this.hour + (dt * rate * 24) / (this.dayMinutes * 60));
  }

  set(hour: number): void {
    if (Number.isFinite(hour)) this.hour = wrapHour(hour);
  }
}

/** Largest per-channel difference between two colours (for the environment re-bake test). */
export function colorDistance(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}
