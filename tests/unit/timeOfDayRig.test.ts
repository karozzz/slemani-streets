import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { DirectionalLight, HemisphereLight, Scene, Vector3, type Texture, type WebGPURenderer } from 'three/webgpu';
import { LIGHTING } from '../../src/content/lighting';
import { STREET_LIGHTS, TIME_OF_DAY } from '../../src/content/timeOfDay';
import { NIGHT, SKY } from '../../src/game/world/nightUniforms';
import { TimeOfDayRig } from '../../src/game/world/TimeOfDayRig';
import type { Grade } from '../../src/game/world/TimeOfDay';

type Uniforms = Record<string, { value: number | Vector3 }>;

function snapshot(group: Uniforms): Array<[string, number | Vector3]> {
  return Object.entries(group).map(([k, u]) => [k, u.value instanceof Vector3 ? u.value.clone() : u.value]);
}

function restore(group: Uniforms, saved: Array<[string, number | Vector3]>): void {
  for (const [k, v] of saved) {
    const u = group[k]!;
    if (u.value instanceof Vector3 && v instanceof Vector3) u.value.copy(v);
    else u.value = v;
  }
}

function fakeTexture(): { texture: Texture; dispose: ReturnType<typeof vi.fn> } {
  const dispose = vi.fn();
  return { texture: { dispose } as unknown as Texture, dispose };
}

let nightSaved: Array<[string, number | Vector3]>;
let skySaved: Array<[string, number | Vector3]>;

beforeEach(() => {
  nightSaved = snapshot(NIGHT as unknown as Uniforms);
  skySaved = snapshot(SKY as unknown as Uniforms);
});

afterEach(() => {
  restore(NIGHT as unknown as Uniforms, nightSaved);
  restore(SKY as unknown as Uniforms, skySaved);
});

describe('TimeOfDayRig uniforms', () => {
  it('starts at the configured hour', () => {
    expect(new TimeOfDayRig().hour).toBe(TIME_OF_DAY.startHour);
    expect(new TimeOfDayRig(TIME_OF_DAY, 7.25).hour).toBe(7.25);
  });

  it('writes full night at midnight', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 0);
    const st = rig.update(0);
    expect(st).toBe(rig.state);
    expect(NIGHT.factor.value).toBeCloseTo(1, 6);
    expect(NIGHT.lightsOn.value).toBe(1);
    expect(NIGHT.lamps.value).toBe(1);
    expect(NIGHT.lampGlow.value).toBeCloseTo(STREET_LIGHTS.headGlow, 6);
    expect(NIGHT.windowGlow.value).toBeCloseTo(TIME_OF_DAY.windowGlow, 6);
    expect(NIGHT.shopGlow.value).toBeCloseTo(TIME_OF_DAY.shopGlow, 6);
    expect(SKY.stars.value).toBeGreaterThan(0.9);
    expect(SKY.sunDisc.value).toBe(0);
    expect(SKY.moon.value).toBeGreaterThan(0.9);
    expect(NIGHT.skyTint.value.x).toBeGreaterThanOrEqual(TIME_OF_DAY.reflectionFloor);
    expect(NIGHT.skyTint.value.x).toBeLessThan(0.5);
  });

  it('writes day at noon', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    expect(NIGHT.factor.value).toBe(0);
    expect(NIGHT.lightsOn.value).toBe(0);
    expect(NIGHT.lamps.value).toBe(0);
    expect(NIGHT.lampGlow.value).toBe(0);
    expect(NIGHT.windowGlow.value).toBe(0);
    expect(SKY.stars.value).toBe(0);
    expect(SKY.sunDisc.value).toBe(1);
    expect(SKY.zenith.value.x).toBeCloseTo(LIGHTING.sky.zenith[0], 6);
    expect(NIGHT.skyTint.value.x).toBeCloseTo(1, 6);
    const d = SKY.sunDir.value;
    expect(d.length()).toBeCloseTo(1, 6);
    expect(d.y).toBeGreaterThan(0.8);
  });

  it('switches lamps at once after setHour', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    expect(NIGHT.lamps.value).toBe(0);
    rig.setHour(0);
    rig.update(0.01);
    expect(NIGHT.lamps.value).toBe(1);
    rig.setHour(12);
    rig.update(0.01);
    expect(NIGHT.lamps.value).toBe(0);
  });

  it('eases lamps on as dusk passes', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 17);
    rig.update(0);
    expect(NIGHT.lamps.value).toBe(0);
    rig.clock.dayMinutes = 24;
    const seen: number[] = [];
    for (let i = 0; i < 2000 && NIGHT.lamps.value < 1; i++) {
      rig.update(0.25);
      seen.push(NIGHT.lamps.value);
    }
    expect(NIGHT.lamps.value).toBe(1);
    expect(seen.some((v) => v > 0 && v < 1)).toBe(true);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]!);
    expect(rig.hour).toBeGreaterThan(18);
    expect(rig.hour).toBeLessThan(21);
  });

  it('eases lamps off at dawn', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 4);
    rig.update(0);
    expect(NIGHT.lamps.value).toBe(1);
    rig.clock.dayMinutes = 24;
    const seen: number[] = [];
    for (let i = 0; i < 2000 && NIGHT.lamps.value > 0; i++) {
      rig.update(0.25);
      seen.push(NIGHT.lamps.value);
    }
    expect(NIGHT.lamps.value).toBe(0);
    expect(seen.some((v) => v > 0 && v < 1)).toBe(true);
  });

  it('keeps the clock still while frozen', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 9);
    rig.clock.frozen = true;
    rig.update(100);
    expect(rig.hour).toBe(9);
  });
});

describe('TimeOfDayRig day look', () => {
  it('leaves the glass reflections and window glow untouched at the probe hour', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, TIME_OF_DAY.probeHour);
    rig.update(0);
    expect(NIGHT.skyTint.value.toArray()).toEqual([1, 1, 1]);
    expect(NIGHT.windowGlow.value).toBe(0);
    expect(NIGHT.shopGlow.value).toBe(0);
    expect(NIGHT.signGlow.value).toBe(0);
    expect(NIGHT.farWindowGlow.value).toBe(0);
    expect(NIGHT.shopShare.value).toBe(1);
  });
});

describe('TimeOfDayRig.apply', () => {
  function targets(): {
    sun: DirectionalLight;
    hemi: HemisphereLight;
    renderer: WebGPURenderer;
    grade: Mock<(g: Grade) => void>;
  } {
    return {
      sun: new DirectionalLight(),
      hemi: new HemisphereLight(),
      renderer: { toneMappingExposure: 1 } as unknown as WebGPURenderer,
      grade: vi.fn<(g: Grade) => void>(),
    };
  }

  it('sets lights, exposure and grade from the state and returns the light direction', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    const t = targets();
    rig.update(0);
    const dir = rig.apply(t);
    const st = rig.state;
    expect(dir).toBe(st.lightDir);
    expect(t.sun.intensity).toBeCloseTo(st.lightIntensity, 9);
    expect(t.sun.color.r).toBeCloseTo(st.lightColor[0], 5);
    expect(t.sun.color.g).toBeCloseTo(st.lightColor[1], 5);
    expect(t.sun.color.b).toBeCloseTo(st.lightColor[2], 5);
    expect(t.hemi.intensity).toBeCloseTo(st.hemiIntensity, 9);
    expect(t.hemi.color.b).toBeCloseTo(st.hemiSky[2], 5);
    expect(t.hemi.groundColor.r).toBeCloseTo(st.hemiGround[0], 5);
    expect(t.renderer.toneMappingExposure).toBeCloseTo(st.exposure, 9);
    expect(t.grade).toHaveBeenCalledTimes(1);
    expect(t.grade).toHaveBeenCalledWith(st.grade);
  });

  it('lights the night with the moon and a higher exposure', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    const day = targets();
    rig.update(0);
    rig.apply(day);
    const night = targets();
    rig.setHour(0);
    rig.update(0);
    rig.apply(night);
    expect(night.renderer.toneMappingExposure).toBeGreaterThan(day.renderer.toneMappingExposure);
    expect(night.sun.intensity).toBeLessThan(day.sun.intensity);
    expect(night.sun.intensity).toBeGreaterThan(0);
    expect(night.sun.color.b).toBeGreaterThan(night.sun.color.r);
  });
});

describe('TimeOfDayRig.environmentFor', () => {
  const minSeconds = TIME_OF_DAY.environmentRebake.minSeconds;

  it('bakes once and reuses the bake while the sky has not moved', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    const a = fakeTexture();
    const bake = vi.fn(() => a.texture);
    expect(rig.environmentFor(bake)).toBe(a.texture);
    expect(rig.environmentFor(bake)).toBe(a.texture);
    rig.update(minSeconds + 1);
    rig.clock.frozen = true;
    rig.update(minSeconds + 1);
    expect(rig.environmentFor(bake)).toBe(a.texture);
    expect(bake).toHaveBeenCalledTimes(1);
    expect(a.dispose).not.toHaveBeenCalled();
  });

  it('does not re-bake before minSeconds even when the sky moved', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    const a = fakeTexture();
    const bake = vi.fn(() => a.texture);
    rig.environmentFor(bake);
    rig.setHour(0);
    rig.update(minSeconds / 4);
    rig.environmentFor(bake);
    expect(bake).toHaveBeenCalledTimes(1);
  });

  it('re-bakes after the sky moved and minSeconds passed, disposing the old texture', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    const a = fakeTexture();
    const b = fakeTexture();
    const bake = vi.fn().mockReturnValueOnce(a.texture).mockReturnValueOnce(b.texture);
    rig.environmentFor(bake);
    rig.clock.frozen = true;
    rig.setHour(0);
    rig.update(minSeconds + 0.5);
    expect(rig.environmentFor(bake)).toBe(b.texture);
    expect(bake).toHaveBeenCalledTimes(2);
    expect(a.dispose).toHaveBeenCalledTimes(1);
    expect(b.dispose).not.toHaveBeenCalled();
  });

  it('does not spam the bake when it returns null', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    const bake = vi.fn<() => Texture | null>(() => null);
    expect(rig.environmentFor(bake)).toBeNull();
    expect(rig.environmentFor(bake)).toBeNull();
    expect(rig.environmentFor(bake)).toBeNull();
    expect(bake).toHaveBeenCalledTimes(1);
    rig.update(minSeconds + 0.5);
    rig.environmentFor(bake);
    expect(bake).toHaveBeenCalledTimes(2);
  });

  it('does not dispose a texture the baker rendered into again', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    const a = fakeTexture();
    const bake = vi.fn(() => a.texture);
    rig.environmentFor(bake);
    rig.clock.frozen = true;
    rig.setHour(0);
    rig.update(minSeconds + 0.5);
    expect(rig.environmentFor(bake)).toBe(a.texture);
    expect(bake).toHaveBeenCalledTimes(2);
    expect(a.dispose).not.toHaveBeenCalled();
  });

  it('re-bakes at once after invalidateEnvironment (a probe jumped the clock)', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    const bake = vi.fn(() => fakeTexture().texture);
    rig.environmentFor(bake);
    rig.clock.frozen = true;
    rig.setHour(0);
    rig.update(0);
    rig.environmentFor(bake);
    expect(bake).toHaveBeenCalledTimes(1);
    rig.invalidateEnvironment();
    rig.environmentFor(bake);
    expect(bake).toHaveBeenCalledTimes(2);
  });

  it('releases the texture and bakes at once when the environment is wanted again', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    const a = fakeTexture();
    const b = fakeTexture();
    const bake = vi.fn().mockReturnValueOnce(a.texture).mockReturnValueOnce(b.texture);
    const scene = new Scene();
    scene.environment = rig.environmentFor(bake);
    rig.releaseEnvironment(scene);
    expect(scene.environment).toBeNull();
    expect(a.dispose).toHaveBeenCalledTimes(1);
    rig.update(0.1);
    expect(rig.environmentFor(bake)).toBe(b.texture);
  });

  it('keeps the old texture when a later bake fails', () => {
    const rig = new TimeOfDayRig(TIME_OF_DAY, 12);
    rig.update(0);
    const a = fakeTexture();
    const bake = vi.fn<() => Texture | null>().mockReturnValueOnce(a.texture).mockReturnValue(null);
    rig.environmentFor(bake);
    rig.clock.frozen = true;
    rig.setHour(0);
    rig.update(minSeconds + 0.5);
    expect(rig.environmentFor(bake)).toBe(a.texture);
    expect(a.dispose).not.toHaveBeenCalled();
  });
});
