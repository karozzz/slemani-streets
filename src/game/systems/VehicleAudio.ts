import { Ambience, AudioManager, EngineSynth, Sfx, gunDistanceGain } from '../../engine/audio';
import { speech } from '../../engine/audio/Speech';
import type { FeatureSound } from '../../engine/audio/Sfx';
import { VOICES, VOICE_MODEL, VOICE_PLAYBACK } from '../../content/voices';
import type { VehicleTelemetry } from '../../engine/physics/Vehicle';
import { AUDIO_TUNING, type AudioArea } from '../../content/audio';
import { audioArea, bedLevels, fountainLevel, type AreaProbe } from './audioMix';
/** Loudness of a gunshot at the listener's position; kept under 1 so close fire does not clip. */
const GUNSHOT_GAIN = 0.9;

/** Connects vehicle telemetry and the player's location to the procedural audio engine. */
export class GameAudio {
  readonly manager = new AudioManager();
  private engine: EngineSynth | null = null;
  private readonly sfx = new Sfx(this.manager);
  private readonly ambience = new Ambience(this.manager);
  private lastGear = 1;
  private hornOn = false;
  /** What surrounds (x, z) for the ambience bed; set by `Game` once the city exists. */
  areaProbe: ((x: number, z: number) => AreaProbe) | null = null;
  private fountain = 0;
  /** True when something solid stands between a source at (x, z) and the listener; set by `Game`. */
  occluded: ((x: number, z: number) => boolean) | null = null;
  private area: AudioArea = 'alley';
  private nextProbe = 0;

  constructor() {
    this.manager.pausedAmbience = AUDIO_TUNING.pausedAmbience;
    this.manager.limiterThreshold = AUDIO_TUNING.limiterThreshold;
    this.ambience.hornMinTraffic = AUDIO_TUNING.hornMinTraffic;
    this.manager.unlock();
    speech.attach(this.manager, { model: VOICE_MODEL.id, voices: VOICES, playback: VOICE_PLAYBACK });
    document.addEventListener('visibilitychange', () =>
      document.hidden ? this.manager.suspend() : this.manager.resume(),
    );
  }

  get muted(): boolean {
    return this.manager.isMuted;
  }

  toggleMute(): void {
    this.manager.setMuted(!this.manager.isMuted);
  }

  /** Starts sound once the browser allows audio (after the first gesture). */
  private ensureStarted(idleRpm: number, redlineRpm: number): boolean {
    const ctx = this.manager.context;
    if (!ctx || ctx.state !== 'running') return false;
    if (!this.engine) {
      this.engine = new EngineSynth(this.manager, { cylinders: 4, idleRpm, maxRpm: redlineRpm });
      this.engine.start();
    }
    if (!this.ambience.running) this.ambience.start();
    return true;
  }

  /** `impact` is the hardest crash since the last call (0..1), so each crash sounds once at any frame rate. */
  /** Metal scrape one-shot for a sparking hit (0..1). */
  scrape(strength: number): void {
    this.sfx.scrape(strength);
  }

  updateDriving(t: VehicleTelemetry, horn: boolean, idleRpm: number, redlineRpm: number, impact: number): void {
    if (!this.ensureStarted(idleRpm, redlineRpm)) return;
    // A dead engine winds its revs down to nothing (G09): the note fades out with them instead of droning on.
    this.engine?.setDistanceGain(Math.min(1, t.rpm / idleRpm));
    this.engine?.set({ rpm: t.rpm, throttle: t.throttle, load: t.load });
    this.sfx.skid(t.grounded ? t.slip : 0);
    this.sfx.rumble(t.grounded ? Math.min(1, Math.abs(t.speed) / 30) : 0);
    if (impact > 0.05) this.sfx.impact(impact);
    if (t.gear !== this.lastGear && t.gear > 0 && this.lastGear > 0) this.sfx.gearShift();
    this.lastGear = t.gear;
    if (horn !== this.hornOn) {
      this.sfx.horn(horn);
      this.hornOn = horn;
    }
  }

  /** Engine idles quietly in the background while the player flies around. */
  updateIdle(): void {
    this.engine?.setDistanceGain(0);
    this.sfx.skid(0);
    this.sfx.rumble(0);
    if (this.hornOn) {
      this.sfx.horn(false);
      this.hornOn = false;
    }
  }

  /** A horn from (x, z) heard by a listener at (lx, lz) looking along yaw. */
  npcHonk(x: number, z: number, lx: number, lz: number, yaw: number): void {
    const dx = x - lx;
    const dz = z - lz;
    const dist = Math.hypot(dx, dz);
    // Listener right vector for forward (−sin yaw, −cos yaw) is (cos yaw, −sin yaw).
    const pan = dist > 0.1 ? (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / dist : 0;
    const muffled = this.isOccluded(x, z, dist);
    const gain = Math.min(1, 12 / Math.max(6, dist)) * (muffled ? AUDIO_TUNING.occlusion.gain : 1);
    this.ambience.honk(pan, gain, muffled);
  }

  /** A car door shutting (getting in or out). */
  door(): void {
    const ctx = this.manager.context;
    if (!ctx || ctx.state !== 'running') return;
    this.sfx.door();
  }

  private isOccluded(x: number, z: number, dist: number): boolean {
    return dist > 3 && dist < AUDIO_TUNING.occlusion.maxDistance && (this.occluded?.(x, z) ?? false);
  }

  /** A gunshot at (x, z) heard by a listener at (lx, lz) looking along yaw; the player's own shot passes distance ~0. */
  gunshot(
    sound: { crack: number; body: number; tail: number },
    x: number,
    z: number,
    lx: number,
    lz: number,
    yaw: number,
  ): void {
    const ctx = this.manager.context;
    if (!ctx || ctx.state !== 'running') return;
    const { pan, dist, gain } = this.listen(x, z, lx, lz, yaw);
    this.sfx.gunshot(sound, GUNSHOT_GAIN * gunDistanceGain(dist) * gain, pan, dist);
  }

  /** Empty-chamber click. */
  dryFire(): void {
    const ctx = this.manager.context;
    if (!ctx || ctx.state !== 'running') return;
    this.sfx.dryFire();
  }

  /** Two-tone ring when a phone call starts. */
  phoneRing(): void {
    const ctx = this.manager.context;
    if (!ctx || ctx.state !== 'running') return;
    this.sfx.phoneRing();
  }

  /** The nearest patrol car with its siren on, `distance` m away (Infinity when none). */
  siren(distance: number): void {
    this.sfx.siren(distance);
  }

  /** A feature sound (cash, …). */
  feature(kind: FeatureSound): void {
    const ctx = this.manager.context;
    if (!ctx || ctx.state !== 'running') return;
    this.sfx.feature(kind);
  }

  /** Magazine out / in. */
  reload(stage: 'out' | 'in'): void {
    const ctx = this.manager.context;
    if (!ctx || ctx.state !== 'running') return;
    this.sfx.reload(stage);
  }

  /** A bullet striking hard or soft material at (x, z) heard by a listener at (lx, lz) looking along yaw. */
  bulletImpact(kind: 'hard' | 'soft', x: number, z: number, lx: number, lz: number, yaw: number): void {
    const ctx = this.manager.context;
    if (!ctx || ctx.state !== 'running') return;
    const { pan, dist } = this.listen(x, z, lx, lz, yaw);
    this.sfx.bulletImpact(kind, pan, dist);
  }

  /**
   * Pan, and the distance the sound is treated as travelling: behind a building it goes the long way round
   * (`extraDistance`: darker and a touch later), and `gain` drops to the occlusion share.
   * ponytail: one ray per event at listener height, no diffraction; enough for "muffled behind a block".
   */
  private listen(
    x: number,
    z: number,
    lx: number,
    lz: number,
    yaw: number,
  ): { pan: number; dist: number; gain: number } {
    const dx = x - lx;
    const dz = z - lz;
    const direct = Math.hypot(dx, dz);
    const pan = direct > 0.1 ? (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / direct : 0;
    const o = AUDIO_TUNING.occlusion;
    return this.isOccluded(x, z, direct)
      ? { pan, dist: direct + o.extraDistance, gain: o.gain }
      : { pan, dist: direct, gain: 1 };
  }

  /** The ambience bed for the area around (x, z) at `hour`; the area is re-probed a couple of times a second. */
  updateAmbience(x: number, z: number, heightAboveGround: number, hour: number): void {
    const now = performance.now();
    if (this.areaProbe && now >= this.nextProbe) {
      this.nextProbe = now + AUDIO_TUNING.area.probeSeconds * 1000;
      const probe = this.areaProbe(x, z);
      this.area = audioArea(probe, AUDIO_TUNING.area);
      this.fountain = fountainLevel(probe.fountainDistance ?? Infinity, AUDIO_TUNING.fountain);
    }
    const altitude = Math.min(1, Math.max(0, (heightAboveGround - 20) / 200));
    this.ambience.setLevels({ ...bedLevels(this.area, hour, altitude, AUDIO_TUNING), water: this.fountain });
  }
}
