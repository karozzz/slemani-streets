import type { WeatherConfig } from '../../content/weather';
import type { TimeOfDayState, Vec3 } from './TimeOfDay';

const luma = (c: Vec3): number => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;

/** Moves a sky colour toward the overcast grey at the same brightness (night stays dark, day goes grey). */
function grey(c: Vec3, sky: readonly [number, number, number], o: number): void {
  const k = luma(c) / Math.max(1e-4, luma([sky[0], sky[1], sky[2]]));
  for (let i = 0; i < 3; i++) c[i] = (c[i] as number) + ((sky[i] as number) * k - (c[i] as number)) * o;
}

/** Overcast by `o` (0 clear, 1 full rain): grey sky and clouds, dimmer sun and sky light, a flatter grade. */
export function applyOvercast(st: TimeOfDayState, o: number, cfg: WeatherConfig['overcast']): void {
  if (o <= 0) return;
  for (const c of [st.zenith, st.horizon, st.haze, st.glow, st.cloudLit, st.cloudShadow, st.hemiSky])
    grey(c, cfg.sky, o);
  st.lightIntensity *= 1 - cfg.sunDim * o;
  st.hemiIntensity *= 1 + (cfg.hemiKeep - 1) * o;
  st.grade.saturation *= 1 + (cfg.saturation - 1) * o;
}
