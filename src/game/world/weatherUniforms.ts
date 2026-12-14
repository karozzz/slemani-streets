import { uniform } from 'three/tsl';

/** Shared weather uniforms: materials read these, the Weather system writes them once per frame. */
export const WEATHER_UNIFORMS = {
  /** 0 dry … 1 soaked streets and walls. */
  wet: uniform(0),
  /** 0 … 1 how hard it rains right now. */
  rain: uniform(0),
};
