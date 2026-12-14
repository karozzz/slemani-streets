import { describe, expect, it } from 'vitest';
import { AUDIO_TUNING } from '../../src/content/audio';
import { busGain, type MixState } from '../../src/engine/audio/AudioManager';
import { audioArea, bedLevels, dayFactor, type AreaProbe } from '../../src/game/systems/audioMix';

const open: AreaProbe = { sacred: false, bazaar: false, park: false, roadDistance: Infinity, roadLanes: 0 };
const area = AUDIO_TUNING.area;

describe('audioArea', () => {
  it('picks sacred over bazaar over busy road over park, else alley', () => {
    expect(audioArea({ ...open, sacred: true, bazaar: true, roadDistance: 1, roadLanes: 4 }, area)).toBe('sacred');
    expect(audioArea({ ...open, bazaar: true, roadDistance: 1, roadLanes: 4 }, area)).toBe('bazaar');
    expect(audioArea({ ...open, park: true, roadDistance: 5, roadLanes: 2 }, area)).toBe('road');
    expect(audioArea({ ...open, park: true, roadDistance: 5, roadLanes: 1 }, area)).toBe('park');
    expect(audioArea({ ...open, roadDistance: area.roadReach + 1, roadLanes: 4 }, area)).toBe('alley');
  });
});

describe('dayFactor / bedLevels', () => {
  it('is day at noon, night at 2:00, between at dusk', () => {
    expect(dayFactor(12, AUDIO_TUNING)).toBe(1);
    expect(dayFactor(2, AUDIO_TUNING)).toBe(0);
    const dusk = dayFactor(AUDIO_TUNING.dusk - AUDIO_TUNING.twilightHours / 2, AUDIO_TUNING);
    expect(dusk).toBeGreaterThan(0);
    expect(dusk).toBeLessThan(1);
  });

  it('busy road is louder traffic than an alley; the bazaar has the crowd; nights swap birds for crickets', () => {
    const road = bedLevels('road', 12, 0, AUDIO_TUNING);
    const alley = bedLevels('alley', 12, 0, AUDIO_TUNING);
    expect(road.traffic).toBeGreaterThan(alley.traffic);
    expect(bedLevels('bazaar', 12, 0, AUDIO_TUNING).crowd).toBeGreaterThan(road.crowd);
    const parkDay = bedLevels('park', 12, 0, AUDIO_TUNING);
    const parkNight = bedLevels('park', 2, 0, AUDIO_TUNING);
    expect(parkDay.insects).toBe(0);
    expect(parkNight.birds).toBe(0);
    expect(parkNight.insects).toBeGreaterThan(0);
    expect(bedLevels('road', 2, 0, AUDIO_TUNING).traffic).toBeLessThan(road.traffic);
  });

  it('keeps sacred zones quiet: no crowd and traffic too low for bed horns', () => {
    const s = bedLevels('sacred', 12, 0, AUDIO_TUNING);
    expect(s.crowd).toBe(0);
    expect(s.traffic).toBeLessThan(AUDIO_TUNING.hornMinTraffic);
  });
});

describe('busGain (ducking, mute, pause)', () => {
  const base: MixState = { muted: false, paused: false, duck: 1, pausedAmbience: AUDIO_TUNING.pausedAmbience };
  it('mutes on master only and honours each volume', () => {
    expect(busGain('master', 0.9, { ...base, muted: true })).toBe(0);
    expect(busGain('sfx', 0.5, { ...base, muted: true })).toBe(0.5);
    expect(busGain('master', 0.9, base)).toBe(0.9);
  });
  it('under a menu or the phone: game buses silent, ambience ducked, ui untouched', () => {
    const p = { ...base, paused: true };
    expect(busGain('engine', 1, p)).toBe(0);
    expect(busGain('voice', 1, p)).toBe(0);
    expect(busGain('ui', 0.8, p)).toBe(0.8);
    expect(busGain('ambience', 1, p)).toBeCloseTo(AUDIO_TUNING.pausedAmbience);
  });
  it('a voice line ducks only the ambience', () => {
    expect(busGain('ambience', 1, { ...base, duck: 0.4 })).toBeCloseTo(0.4);
    expect(busGain('sfx', 1, { ...base, duck: 0.4 })).toBe(1);
  });
});
