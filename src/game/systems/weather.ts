import type { WeatherConfig } from '../../content/weather';

/** Weather state: `rain` 0–1 (how hard it rains, eased), `wet` 0–1 (how wet the streets are). */
export interface WeatherState {
  rain: number;
  wet: number;
  /** The current spell is a rain spell. */
  raining: boolean;
  /** Seconds left in the current spell. */
  left: number;
}

export type ForcedWeather = 'rain' | 'clear' | null;

export function initialWeather(forced: ForcedWeather): WeatherState {
  const on = forced === 'rain';
  return { rain: on ? 1 : 0, wet: on ? 1 : 0, raining: on, left: Number.POSITIVE_INFINITY };
}

/**
 * Advances the weather by `dt` seconds. `rnd` draws the next spell (rain or clear, and its length) when one ends;
 * a forced weather never changes. Rain eases in and out over `rainFade`; streets wet up while it rains and dry out
 * slowly after.
 */
export function stepWeather(
  s: WeatherState,
  dt: number,
  cfg: WeatherConfig,
  rnd: () => number,
  forced: ForcedWeather,
): WeatherState {
  let { raining, left } = s;
  if (forced === null) {
    left -= dt;
    if (left <= 0 || !Number.isFinite(left)) {
      raining = rnd() < cfg.rainChance;
      const [lo, hi] = cfg.spellSeconds;
      left = lo + (hi - lo) * rnd();
    }
  } else {
    raining = forced === 'rain';
  }
  const target = raining ? 1 : 0;
  const step = dt / cfg.rainFade;
  const rain = target > s.rain ? Math.min(target, s.rain + step) : Math.max(target, s.rain - step);
  const wet = rain > 0.05 ? Math.min(1, s.wet + (dt / cfg.wetUp) * rain) : Math.max(0, s.wet - dt / cfg.dryOut);
  return { rain, wet, raining, left };
}
