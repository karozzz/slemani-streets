import { describe, expect, it } from 'vitest';
import { Ambience, AudioManager, EngineSynth, Sfx } from '../../src/engine/audio';

describe('audio classes without a Web Audio context', () => {
  it('manager has no context or buses and stores volumes', () => {
    const m = new AudioManager();
    expect(m.context).toBeNull();
    expect(m.bus('sfx')).toBeNull();
    expect(m.noise('white')).toBeNull();
    m.setVolume('sfx', 2);
    expect(m.getVolume('sfx')).toBe(1);
    m.setVolume('engine', -1);
    expect(m.getVolume('engine')).toBe(0);
    m.setMuted(true);
    expect(m.isMuted).toBe(true);
    expect(() => {
      m.suspend();
      m.resume();
      m.unlock();
      m.dispose();
    }).not.toThrow();
  });

  it('engine, sfx and ambience calls are safe no-ops', () => {
    const m = new AudioManager();
    const engine = new EngineSynth(m, { cylinders: 6 });
    const sfx = new Sfx(m);
    const amb = new Ambience(m);
    expect(() => {
      engine.start();
      engine.set({ rpm: 3000, throttle: 0.5, load: 0.5 });
      engine.setDistanceGain(0.3);
      engine.stop();
      sfx.horn(true);
      sfx.horn(false);
      sfx.skid(0.7);
      sfx.rumble(0.5);
      sfx.impact(0.9);
      sfx.gearShift();
      amb.setLevels({ traffic: 1, crowd: 0.5, birds: 0.2, wind: 0.1 });
      amb.start();
      amb.stop();
      engine.dispose();
      sfx.dispose();
      amb.dispose();
    }).not.toThrow();
    expect(engine.running).toBe(false);
    expect(amb.running).toBe(false);
  });
});
