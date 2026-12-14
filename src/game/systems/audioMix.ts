import type { AmbienceBed, AudioArea, AudioTuning } from '../../content/audio';
import { clamp01, lerp } from '../../engine/audio/mapping';

/** What the listener's surroundings look like to the ambience (sampled a few times a second). */
export interface AreaProbe {
  /** Inside a mosque, shrine or memorial zone. */
  readonly sacred: boolean;
  /** Inside a market zone (Qaysari Bazaar). */
  readonly bazaar: boolean;
  /** On park, garden or field ground. */
  readonly park: boolean;
  /** Distance (m) to the nearest loaded lane edge and its lane count; Infinity / 0 when none is loaded. */
  readonly roadDistance: number;
  readonly roadLanes: number;
  /** Distance (m) to the nearest fountain jet; Infinity / absent when none is near. */
  readonly fountainDistance?: number;
}

/** Fountain water-bed level (0..1) at `distance` metres from the nearest jet. */
export function fountainLevel(distance: number, t: AudioTuning['fountain']): number {
  return t.level * clamp01(1 - distance / t.reach) ** 2;
}

/** Sacred beats everything (quiet and respectful), then the bazaar, a busy road, a park; anything else is an alley. */
export function audioArea(p: AreaProbe, t: AudioTuning['area']): AudioArea {
  if (p.sacred) return 'sacred';
  if (p.bazaar) return 'bazaar';
  if (p.roadDistance <= t.roadReach && p.roadLanes >= t.busyLanes) return 'road';
  if (p.park) return 'park';
  return 'alley';
}

/** 1 in full day, 0 deep at night, smooth through dawn and dusk. */
export function dayFactor(hour: number, t: Pick<AudioTuning, 'dawn' | 'dusk' | 'twilightHours'>): number {
  const h = ((hour % 24) + 24) % 24;
  const up = clamp01((h - t.dawn) / t.twilightHours);
  const down = clamp01((t.dusk - h) / t.twilightHours);
  return Math.min(up, down);
}

/** The bed for an area at an hour; `altitude` 0..1 (flying high) thins the ground layers and raises the wind. */
export function bedLevels(area: AudioArea, hour: number, altitude: number, t: AudioTuning): AmbienceBed {
  const bed = t.beds[area];
  const day = dayFactor(hour, t);
  const a = clamp01(altitude);
  const at = (k: keyof AmbienceBed): number => bed[k] * lerp(t.night[k], 1, day);
  return {
    traffic: at('traffic') * (1 - a * 0.7),
    crowd: at('crowd') * (1 - a),
    // Birds sing by day, crickets by night: the day factor hands one over to the other.
    birds: at('birds') * (1 - a),
    insects: bed.insects * t.night.insects * (1 - day) * (1 - a),
    wind: clamp01(at('wind') + a * 0.6),
  };
}
