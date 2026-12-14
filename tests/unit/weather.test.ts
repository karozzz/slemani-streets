import { describe, expect, it } from 'vitest';
import { WEATHER } from '../../src/content/weather';
import { initialWeather, stepWeather } from '../../src/game/systems/weather';

const run = (
  seconds: number,
  start = initialWeather(null),
  rnd = () => 0.1,
  forced: 'rain' | 'clear' | null = null,
) => {
  let s = start;
  for (let t = 0; t < seconds; t++) s = stepWeather(s, 1, WEATHER, rnd, forced);
  return s;
};

describe('weather', () => {
  it('rain eases in, wets the streets, and the streets dry slowly after it stops', () => {
    const rainy = run(WEATHER.rainFade + WEATHER.wetUp + 10, initialWeather(null), () => 0.01);
    expect(rainy.raining).toBe(true);
    expect(rainy.rain).toBe(1);
    expect(rainy.wet).toBeGreaterThan(0.9);
    // the spell ends and a clear one follows: rain fades out first, the streets stay wet for a while
    const after = run(WEATHER.rainFade + 30, { ...rainy, left: 0 }, () => 0.99);
    expect(after.raining).toBe(false);
    expect(after.rain).toBe(0);
    expect(after.wet).toBeGreaterThan(0.8);
    expect(run(WEATHER.dryOut + 60, after, () => 0.99).wet).toBe(0);
  });

  it('a forced weather never changes', () => {
    expect(run(5000, initialWeather('rain'), () => 0.99, 'rain').rain).toBe(1);
    expect(run(5000, initialWeather('clear'), () => 0.01, 'clear').rain).toBe(0);
  });
});
