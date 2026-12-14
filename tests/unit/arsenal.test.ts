import { describe, expect, it } from 'vitest';
import { weaponDef, WEAPONS } from '../../src/content/combat';
import { Arsenal, SWITCH_SECONDS, type FireResult } from '../../src/game/combat/Arsenal';

/** The guns (fists are covered in their own test). */
const GUNS = WEAPONS.filter((d) => !d.melee);

const DT = 1 / 60;

/** Steps the arsenal with a constant trigger and returns the results per step. */
function hold(a: Arsenal, trigger: boolean, seconds: number): FireResult[] {
  const out: FireResult[] = [];
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) out.push(a.update(DT, trigger));
  return out;
}

function count(results: readonly FireResult[], what: FireResult): number {
  return results.filter((r) => r === what).length;
}

/** A fresh arsenal ready to fire the given weapon (switch delay already elapsed). */
function ready(id: 'pistol' | 'smg' | 'shotgun' | 'rifle'): Arsenal {
  const a = new Arsenal(GUNS);
  a.select(id);
  hold(a, false, SWITCH_SECONDS + 0.1);
  return a;
}

describe('arsenal: loadout', () => {
  it('owns every weapon by default, ordered by slot, starting with full magazines and the start reserve', () => {
    const a = new Arsenal(GUNS);
    expect(a.owned).toEqual(['pistol', 'smg', 'shotgun', 'rifle']);
    expect(a.current.id).toBe('pistol');
    for (const d of GUNS) {
      expect(a.ammo(d.id)).toEqual({ mag: d.magazine, reserve: d.startReserve });
    }
  });

  it('honours an explicit owned list and reports no ammo for unowned weapons', () => {
    const a = new Arsenal(WEAPONS, ['rifle', 'smg']);
    expect(a.owned).toEqual(['smg', 'rifle']);
    expect(a.current.id).toBe('smg');
    expect(a.ammo('pistol')).toEqual({ mag: 0, reserve: 0 });
    expect(a.select('pistol')).toBe(false);
  });

  it('clamps added ammo to maxReserve and ignores unowned weapons', () => {
    const a = new Arsenal(WEAPONS, ['pistol']);
    a.addAmmo('pistol', 10);
    expect(a.ammo('pistol').reserve).toBe(weaponDef('pistol').startReserve + 10);
    a.addAmmo('pistol', 10_000);
    expect(a.ammo('pistol').reserve).toBe(weaponDef('pistol').maxReserve);
    a.addAmmo('rifle', 50);
    expect(a.ammo('rifle')).toEqual({ mag: 0, reserve: 0 });
  });
});

describe('arsenal: firing', () => {
  it('fires a semi-auto weapon once per press, however long the trigger is held', () => {
    const a = new Arsenal(GUNS);
    const held = hold(a, true, 2);
    expect(count(held, 'fired')).toBe(1);
    expect(a.ammo().mag).toBe(weaponDef('pistol').magazine - 1);
    hold(a, false, 0.5);
    expect(count(hold(a, true, 1), 'fired')).toBe(1);
    expect(a.ammo().mag).toBe(weaponDef('pistol').magazine - 2);
  });

  it('fires an auto weapon at its rpm over many frames (750 rpm = 12.5 rounds/s)', () => {
    const a = ready('smg');
    const shots = count(hold(a, true, 2), 'fired');
    expect(Math.abs(shots - 25)).toBeLessThanOrEqual(1);
    expect(a.ammo().mag).toBe(weaponDef('smg').magazine - shots);
  });

  it('keeps the rate steady with a different frame time', () => {
    const a = ready('rifle');
    let shots = 0;
    for (let i = 0; i < 100; i++) if (a.update(1 / 100, true) === 'fired') shots++;
    expect(Math.abs(shots - (560 / 60) * 1)).toBeLessThanOrEqual(1);
  });

  it('respects the cooldown of a semi-auto weapon when the player mashes the trigger', () => {
    const a = new Arsenal(GUNS);
    let shots = 0;
    for (let i = 0; i < 60; i++) {
      // Press and release every other frame (30 presses per second); pistol is 300 rpm = 5 rounds/s.
      if (a.update(DT, i % 2 === 0) === 'fired') shots++;
    }
    expect(Math.abs(shots - 5)).toBeLessThanOrEqual(1);
  });

  it('keeps a semi-auto click made during the switch delay and fires it once the weapon is ready', () => {
    const a = new Arsenal(GUNS);
    a.select('smg');
    a.select('pistol');
    hold(a, false, SWITCH_SECONDS - 0.15);
    const click = [a.update(DT, true), ...hold(a, false, 0.3)];
    expect(count(click, 'fired')).toBe(1);
  });

  it('drops a buffered click when the player switches weapons again', () => {
    const a = new Arsenal(GUNS);
    a.select('smg');
    a.select('pistol');
    a.update(DT, true);
    a.select('smg');
    a.select('pistol');
    expect(count(hold(a, false, 1), 'fired')).toBe(0);
  });

  it('does not fire during the switch delay, then fires', () => {
    const a = new Arsenal(GUNS);
    expect(a.select('smg')).toBe(true);
    const early = hold(a, true, SWITCH_SECONDS - 0.05);
    expect(count(early, 'fired')).toBe(0);
    const later = hold(a, true, 0.2);
    expect(count(later, 'fired')).toBeGreaterThan(0);
  });

  it('dry-fires once per press when there is no ammo at all', () => {
    const a = new Arsenal(WEAPONS, ['pistol']);
    const d = weaponDef('pistol');
    a.addAmmo('pistol', -d.startReserve);
    expect(a.ammo().reserve).toBe(0);
    hold(a, false, 0.1);
    // Empty the magazine with presses.
    let fired = 0;
    for (let i = 0; i < d.magazine * 2; i++) {
      if (hold(a, true, 0.25).includes('fired')) fired++;
      hold(a, false, 0.05);
    }
    expect(fired).toBe(d.magazine);
    expect(a.ammo()).toEqual({ mag: 0, reserve: 0 });
    expect(a.reloading).toBe(false);

    const held = hold(a, true, 1);
    expect(count(held, 'empty')).toBe(1);
    expect(count(held, 'fired')).toBe(0);
    hold(a, false, 0.1);
    expect(count(hold(a, true, 0.5), 'empty')).toBe(1);
  });

  it('keeps an auto weapon quiet when held on empty (one click only)', () => {
    const a = new Arsenal(WEAPONS, ['smg']);
    a.addAmmo('smg', -weaponDef('smg').startReserve);
    const all = hold(a, true, 5);
    expect(count(all, 'fired')).toBe(weaponDef('smg').magazine);
    expect(count(all, 'empty')).toBe(0);
    expect(count(hold(a, false, 0.1).concat(hold(a, true, 1)), 'empty')).toBe(1);
  });
});

describe('arsenal: reload', () => {
  it('starts a reload automatically when the magazine runs dry and reserve remains', () => {
    const a = new Arsenal(WEAPONS, ['smg']);
    const d = weaponDef('smg');
    hold(a, true, (d.magazine * 60) / d.rpm + 0.2);
    expect(a.ammo().mag).toBe(0);
    expect(a.reloading).toBe(true);
    expect(a.ammo().reserve).toBe(d.startReserve);
  });

  it('moves min(space, reserve) from reserve to the magazine when it completes', () => {
    const a = new Arsenal(WEAPONS, ['pistol']);
    const d = weaponDef('pistol');
    for (let i = 0; i < 5; i++) {
      hold(a, true, 0.25);
      hold(a, false, 0.05);
    }
    expect(a.ammo().mag).toBe(d.magazine - 5);
    expect(a.reload()).toBe(true);
    expect(a.reload()).toBe(false);
    hold(a, false, d.reloadSeconds / 2);
    expect(a.reloading).toBe(true);
    expect(a.reloadProgress).toBeGreaterThan(0.4);
    expect(a.reloadProgress).toBeLessThan(0.6);
    hold(a, false, d.reloadSeconds / 2 + 0.1);
    expect(a.reloading).toBe(false);
    expect(a.reloadProgress).toBe(0);
    expect(a.ammo()).toEqual({ mag: d.magazine, reserve: d.startReserve - 5 });
  });

  it('only loads what the reserve has', () => {
    const a = new Arsenal(WEAPONS, ['pistol']);
    const d = weaponDef('pistol');
    for (let i = 0; i < 6; i++) {
      hold(a, true, 0.25);
      hold(a, false, 0.05);
    }
    a.addAmmo('pistol', -d.startReserve + 2);
    expect(a.ammo().reserve).toBe(2);
    a.reload();
    hold(a, false, d.reloadSeconds + 0.1);
    expect(a.ammo()).toEqual({ mag: d.magazine - 6 + 2, reserve: 0 });
  });

  it('refuses to reload a full magazine or without reserve', () => {
    const a = new Arsenal(GUNS);
    expect(a.reload()).toBe(false);
    const b = new Arsenal(WEAPONS, ['pistol']);
    hold(b, true, 0.1);
    b.addAmmo('pistol', -weaponDef('pistol').startReserve);
    expect(b.reload()).toBe(false);
  });

  it('does not fire while reloading', () => {
    const a = new Arsenal(WEAPONS, ['smg']);
    hold(a, true, 0.5);
    expect(a.reload()).toBe(true);
    expect(count(hold(a, true, weaponDef('smg').reloadSeconds - 0.2), 'fired')).toBe(0);
  });

  it('is cancelled by switching weapons, losing no ammo', () => {
    const a = new Arsenal(GUNS);
    hold(a, true, 0.1);
    expect(a.ammo().mag).toBe(weaponDef('pistol').magazine - 1);
    a.reload();
    hold(a, false, 0.3);
    expect(a.reloading).toBe(true);
    a.select('smg');
    expect(a.reloading).toBe(false);
    expect(a.reloadProgress).toBe(0);
    hold(a, false, 3);
    a.select('pistol');
    hold(a, false, 3);
    expect(a.ammo('pistol')).toEqual({
      mag: weaponDef('pistol').magazine - 1,
      reserve: weaponDef('pistol').startReserve,
    });
  });
});

describe('arsenal: selection', () => {
  it('select returns false for the current weapon and for unowned ones', () => {
    const a = new Arsenal(WEAPONS, ['pistol', 'rifle']);
    expect(a.select('pistol')).toBe(false);
    expect(a.select('shotgun')).toBe(false);
    expect(a.select('rifle')).toBe(true);
    expect(a.current.id).toBe('rifle');
  });

  it('cycles forwards and backwards, wrapping around', () => {
    const a = new Arsenal(GUNS);
    a.cycle(1);
    expect(a.current.id).toBe('smg');
    a.cycle(1);
    a.cycle(1);
    expect(a.current.id).toBe('rifle');
    a.cycle(1);
    expect(a.current.id).toBe('pistol');
    a.cycle(-1);
    expect(a.current.id).toBe('rifle');
  });

  it('cycling with a single weapon does nothing', () => {
    const a = new Arsenal(WEAPONS, ['shotgun']);
    a.cycle(1);
    a.cycle(-1);
    expect(a.current.id).toBe('shotgun');
  });
});

describe('arsenal: spread and bloom', () => {
  it('combines hip/aim, moving and bloom', () => {
    const a = new Arsenal(GUNS);
    const d = weaponDef('pistol');
    expect(a.spreadDeg(false, false)).toBeCloseTo(d.spreadHipDeg, 6);
    expect(a.spreadDeg(true, false)).toBeCloseTo(d.spreadAimDeg, 6);
    expect(a.spreadDeg(false, true)).toBeCloseTo(d.spreadHipDeg + d.spreadMoveDeg, 6);
    expect(a.spreadDeg(true, true)).toBeCloseTo(d.spreadAimDeg + d.spreadMoveDeg, 6);
  });

  it('grows with each shot, is capped at maxBloomDeg and recovers over time', () => {
    const a = ready('smg');
    const d = weaponDef('smg');
    const base = a.spreadDeg(true, false);
    expect(base).toBeCloseTo(d.spreadAimDeg, 6);
    hold(a, true, 0.2);
    const grown = a.spreadDeg(true, false);
    expect(grown).toBeGreaterThan(base);
    hold(a, true, 1.2);
    expect(a.spreadDeg(true, false)).toBeLessThanOrEqual(d.spreadAimDeg + d.maxBloomDeg + 1e-9);
    expect(a.spreadDeg(true, false)).toBeGreaterThan(grown - 1e-9);
    hold(a, false, d.maxBloomDeg / d.bloomRecoverDegPerSec + 0.2);
    expect(a.spreadDeg(true, false)).toBeCloseTo(d.spreadAimDeg, 6);
  });

  it('adds exactly bloomPerShotDeg for a single shot', () => {
    const a = new Arsenal(GUNS);
    const d = weaponDef('pistol');
    a.update(DT, true);
    expect(a.spreadDeg(false, false)).toBeCloseTo(d.spreadHipDeg + d.bloomPerShotDeg, 6);
  });
});

describe('arsenal: fists', () => {
  it('punches at the punch rate with no ammo and no reload, and starts the default loadout', () => {
    const a = new Arsenal();
    expect(a.current.id).toBe('fists');
    expect(a.reload()).toBe(false);
    let punches = 0;
    for (let i = 0; i < 120; i++) if (a.update(1 / 60, true) === 'fired') punches++;
    // 140 per minute ≈ 4.7 in 2 s.
    expect(punches).toBeGreaterThanOrEqual(4);
    expect(punches).toBeLessThanOrEqual(5);
    expect(a.select('pistol')).toBe(true);
    a.cycle(-1);
    expect(a.current.id).toBe('fists');
  });
});

describe('arsenal: clearPress', () => {
  it('drops a buffered press so it cannot fire once the cooldown ends', () => {
    const a = ready('pistol');
    expect(a.update(DT, true)).toBe('fired');
    a.update(DT, false);
    expect(a.update(DT, true)).toBe('none');
    a.clearPress();
    expect(count(hold(a, false, 0.5), 'fired')).toBe(0);
  });
});
