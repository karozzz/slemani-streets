import { WEATHER } from '../../content/weather';
import { applyOvercast } from './overcast';
import type { DirectionalLight, HemisphereLight, Scene, Texture, WebGPURenderer } from 'three/webgpu';
import { LIGHTING } from '../../content/lighting';
import { STREET_LIGHTS, TIME_OF_DAY, type TimeOfDayConfig } from '../../content/timeOfDay';
import { NIGHT, SKY } from './nightUniforms';
import { GameClock, colorDistance, createState, evaluate, type Grade, type TimeOfDayState } from './TimeOfDay';

/** Seconds the street lamps take to come on fully (or go off) once the switch flips. */
const LAMP_SWITCH_SECONDS = 1.6;

export interface TimeOfDayTargets {
  readonly sun: DirectionalLight;
  readonly hemi: HemisphereLight;
  readonly renderer: WebGPURenderer;
  readonly grade: (g: Grade) => void;
}

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/**
 * Drives the day and night cycle (ADR-034): advances the clock, evaluates the pure model, writes the shared `SKY` /
 * `NIGHT` uniforms and applies sun or moon light, hemisphere light, exposure and colour grade. All of it is uniform
 * and property writes — nothing recompiles as the hours pass, and the low tier pays no extra pass.
 */
export class TimeOfDayRig {
  readonly clock: GameClock;
  readonly state: TimeOfDayState = createState();
  private lamps = 0;
  private bakedHorizon: [number, number, number] = [-1, -1, -1];
  private bakedZenith: [number, number, number] = [-1, -1, -1];
  private sinceBake = Number.POSITIVE_INFINITY;
  private environment: Texture | null = null;
  private dirty = true;
  /** Overcast 0–1 from the weather (grey sky, dimmer sun); set before `update`. */
  overcast = 0;

  constructor(
    private readonly cfg: TimeOfDayConfig = TIME_OF_DAY,
    startHour = cfg.startHour,
  ) {
    this.clock = new GameClock(startHour, cfg.dayMinutes.normal, cfg.nightClock);
  }

  get hour(): number {
    return this.clock.hour;
  }

  /** Jumps the clock (probes, settings); the lamps switch at once instead of easing. */
  setHour(hour: number): void {
    this.clock.set(hour);
    this.dirty = true;
  }

  /** Advances the clock by `dt` real seconds and updates every uniform. Returns the state. */
  update(dt: number): TimeOfDayState {
    this.clock.advance(dt);
    const st = evaluate(this.cfg, this.clock.hour, this.state);
    applyOvercast(st, this.overcast, WEATHER.overcast);
    const target = st.lightsOn ? 1 : 0;
    if (this.dirty) this.lamps = target;
    else {
      const step = dt / LAMP_SWITCH_SECONDS;
      this.lamps = this.lamps < target ? Math.min(target, this.lamps + step) : Math.max(target, this.lamps - step);
    }
    this.dirty = false;
    this.sinceBake += dt;
    this.writeUniforms(st);
    return st;
  }

  private writeUniforms(st: TimeOfDayState): void {
    const cfg = this.cfg;
    SKY.zenith.value.set(...st.zenith);
    SKY.horizon.value.set(...st.horizon);
    SKY.haze.value.set(...st.haze);
    SKY.glow.value.set(...st.glow);
    SKY.sunDir.value.set(...st.sunDir);
    SKY.moonDir.value.set(...st.moonDir);
    SKY.moon.value = st.moon;
    SKY.stars.value = st.stars;
    SKY.sunDisc.value = smoothstep(-2, 1, st.sunElevation);
    SKY.cloudLit.value.set(...st.cloudLit);
    SKY.cloudShadow.value.set(...st.cloudShadow);

    const night = st.night;
    NIGHT.factor.value = night;
    NIGHT.lightsOn.value = st.lightsOn ? 1 : 0;
    NIGHT.windowShare.value = st.windowShare;
    NIGHT.windowGlow.value = night * cfg.windowGlow;
    NIGHT.farWindowGlow.value = night * cfg.farWindowGlow;
    NIGHT.shopShare.value = st.shopShare;
    NIGHT.shopGlow.value = night * cfg.shopGlow;
    NIGHT.signGlow.value = night * cfg.signGlow;
    NIGHT.hour.value = this.clock.hour;
    NIGHT.lamps.value = this.lamps;
    NIGHT.lampGlow.value = this.lamps * STREET_LIGHTS.headGlow;
    NIGHT.skyTint.value.set(this.skyTint(st, 0), this.skyTint(st, 1), this.skyTint(st, 2));
  }

  /** Reflected-sky brightness in one channel relative to the daytime horizon (exactly 1 at the day keys). */
  private skyTint(st: TimeOfDayState, i: 0 | 1 | 2): number {
    return Math.max(this.cfg.reflectionFloor, Math.min(1.2, st.horizon[i] / LIGHTING.sky.horizon[i]));
  }

  /** Applies the current state to the scene lights, exposure and grade. Returns the unit direction to the light. */
  apply(t: TimeOfDayTargets): readonly [number, number, number] {
    const st = this.state;
    t.sun.color.setRGB(...st.lightColor);
    t.sun.intensity = st.lightIntensity;
    t.hemi.color.setRGB(...st.hemiSky);
    t.hemi.groundColor.setRGB(...st.hemiGround);
    t.hemi.intensity = st.hemiIntensity;
    t.renderer.toneMappingExposure = st.exposure;
    t.grade(st.grade);
    return st.lightDir;
  }

  /**
   * The image-based sky light for a tier with strength > 0: re-baked when the sky has moved enough since the last
   * bake (throttled), else the last bake. `bake` renders the current sky into a texture (or null on failure); a
   * baker that renders into the same texture again gets it back undisposed.
   */
  environmentFor(bake: () => Texture | null): Texture | null {
    const st = this.state;
    const r = this.cfg.environmentRebake;
    const moved = Math.max(colorDistance(st.horizon, this.bakedHorizon), colorDistance(st.zenith, this.bakedZenith));
    if (this.sinceBake >= r.minSeconds && (this.environment === null || moved > r.change)) {
      const next = bake();
      if (next !== null) {
        if (this.environment !== next) this.environment?.dispose();
        this.environment = next;
        this.bakedHorizon = [...st.horizon];
        this.bakedZenith = [...st.zenith];
      }
      this.sinceBake = 0;
    }
    return this.environment;
  }

  /** Lets the next `environmentFor` bake at once (the clock jumped, e.g. a probe set the time). */
  invalidateEnvironment(): void {
    this.sinceBake = Number.POSITIVE_INFINITY;
  }

  /** Drops the baked environment (tier without image-based light); the next request bakes at once. */
  releaseEnvironment(scene: Scene): void {
    if (scene.environment === this.environment) scene.environment = null;
    this.environment?.dispose();
    this.environment = null;
    this.sinceBake = Number.POSITIVE_INFINITY;
    this.bakedHorizon = [-1, -1, -1];
    this.bakedZenith = [-1, -1, -1];
  }
}
