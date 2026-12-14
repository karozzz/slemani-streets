import type { FeatureHost, GameHost, HeatView } from '../../../src/game/features/host';
import type { FeatureArsenal } from '../../../src/game/combat/featureArsenal';

const NO_HEAT: HeatView = { level: 0, searching: false, area: null, escapeProgress: 0 };

const NO_WEAPONS: FeatureArsenal = {
  owned: [],
  ammo: () => ({ mag: 0, reserve: 0 }),
  addAmmo: () => undefined,
};

/** A whole `GameHost` from a test's `FeatureHost`: the S0 calls are inert unless `over` replaces them. */
export function gameHost(base: FeatureHost, over: Partial<GameHost> = {}): GameHost {
  return {
    ...base,
    cash: () => 0,
    spend: () => false,
    addXp: () => undefined,
    level: () => 1,
    hour: () => 12,
    setHour: () => undefined,
    heat: () => NO_HEAT,
    clearHeatIfUnseen: () => false,
    player: () => ({ mode: 'foot', x: 0, y: 0, z: 0, yaw: 0, speed: 0 }),
    car: () => null,
    weapons: () => NO_WEAPONS,
    sound: () => undefined,
    saveNow: () => undefined,
    zones: () => [],
    interiorSpotNear: () => null,
    openInteriorDoors: () => undefined,
    quietAt: () => false,
    ground: () => 'other',
    dust: () => undefined,
    setWaypoint: () => undefined,
    waypoint: () => null,
    fastTravel: () => undefined,
    openPanel: () => undefined,
    closePanel: () => undefined,
    notify: () => undefined,
    peopleNear: () => 0,
    greetPerson: () => false,
    personAt: () => false,
    wave: () => undefined,
    project: () => false,
    ...over,
  };
}
