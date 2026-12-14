import { describe, expect, it } from 'vitest';
import { Group, MeshBasicMaterial, Vector3 } from 'three/webgpu';
import { vehicleClass } from '../../src/content/vehicles';
import { STOCK_MODS, type CarMods } from '../../src/content/workshop';
import { NEW_PROGRESS } from '../../src/content/character';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import { featureStore } from '../../src/game/features/featureStore';
import createCarCondition from '../../src/game/features/modules/carCondition';
import createWorkshop, { workshopCommands, workshopView } from '../../src/game/features/modules/workshop';
import type { FeatureCar } from '../../src/game/vehicles/featureCar';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { gameHost } from './helpers/gameHost';

let fittedOnCar: CarMods = { ...STOCK_MODS, plate: 2 };
let paintOnCar = vehicleClass('saray_sedan').liveries[0]?.id ?? '';
const car: FeatureCar = {
  renderPos: new Vector3(0, 0, 0),
  speed: 0,
  stopped: true,
  cls: vehicleClass('saray_sedan'),
  condition: 100,
  stage: 0,
  canPatch: false,
  patchSpent: false,
  patch: () => false,
  repair: () => undefined,
  restoreCondition: () => true,
  get liveryId() {
    return paintOnCar;
  },
  setLivery: (id) => {
    paintOnCar = id;
    return true;
  },
  get mods() {
    return fittedOnCar;
  },
  setMods: (m) => {
    fittedOnCar = m;
  },
  noseInto: () => undefined,
  holds: new Set(),
};

describe('workshop dialog', () => {
  it('closes and lets the car go when the player walks off the bay on foot', () => {
    let player = { mode: 'foot' as const, x: 2, y: 0, z: 0, yaw: 0, speed: 0 };
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress, [createWorkshop(), createCarCondition()]);
    hub.bind(
      gameHost(
        {
          root: new Group(),
          humanMaterial: new MeshBasicMaterial(),
          // Every yard's bay sits at the origin, where the car stands.
          toWorld: () => ({ x: 0, z: 0 }),
          toGeo: () => ({ lat: 0, lon: 0 }),
          pavement: (x, z) => ({ x, y: 0, z }),
          settled: () => false,
          inCity: () => true,
          needs: () => ({ health: 100, maxHealth: 100, armor: 0, maxArmor: 100 }),
          heal: () => undefined,
          addArmor: () => undefined,
          addCash: () => undefined,
        },
        { car: () => car, player: () => player },
      ),
    );
    const w: FeatureWorld = {
      mode: 'foot',
      x: 2,
      y: 0,
      z: 0,
      carSpeed: 0,
      heat: 0,
      escapes: 0,
      knockedOut: false,
      travelling: false,
      missionActive: false,
      indoors: false,
      hour: 12,
      speed: 0,
      yaw: 0,
    };
    hub.step(1, w);
    expect(featureStore.getState().placeNear?.labelKey).toBe('workshop.invite');
    expect(hub.usePlace('workshop')).toBe(true);
    hub.step(0.1, w);
    expect(workshopView.getState().open).toBe(true);
    expect(car.holds.has('workshop')).toBe(true);
    // Browsing previews on the car; leaving without fitting puts back what was fitted.
    workshopCommands.previewMods({ rim: 'steel', tint: 'light' });
    expect(fittedOnCar).toEqual({ ...STOCK_MODS, rim: 'steel', tint: 'light', plate: 2 });
    // A save while browsing keeps what is paid for, not the preview (paint too).
    const boughtPaint = paintOnCar;
    const otherPaint = car.cls.liveries.find((l) => l.id !== boughtPaint)?.id ?? '';
    workshopCommands.preview(otherPaint);
    expect(paintOnCar).toBe(otherPaint);
    hub.beforeSave();
    expect(progress.extras?.slices?.carCondition).toMatchObject({
      livery: boughtPaint,
      mods: { saray_sedan: { ...STOCK_MODS, plate: 2 } },
    });
    workshopCommands.close();
    expect(fittedOnCar).toEqual({ ...STOCK_MODS, plate: 2 });
    hub.step(0.1, w);
    expect(hub.usePlace('workshop')).toBe(true);
    hub.step(0.1, w);
    // A race's 3-2-1 hold outlives the workshop's: closing the dialog must not let the car go early.
    car.holds.add('race');

    player = { ...player, x: 20 };
    hub.step(0.1, w);
    expect(workshopView.getState().open).toBe(false);
    expect([...car.holds]).toEqual(['race']);
    workshopCommands.close();
  });

  it('saves the paint and extras the moment they are paid for, not the ones before', () => {
    fittedOnCar = { ...STOCK_MODS };
    car.holds.clear();
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress, [createWorkshop(), createCarCondition()]);
    hub.bind(
      gameHost(
        {
          root: new Group(),
          humanMaterial: new MeshBasicMaterial(),
          toWorld: () => ({ x: 0, z: 0 }),
          toGeo: () => ({ lat: 0, lon: 0 }),
          pavement: (x, z) => ({ x, y: 0, z }),
          settled: () => false,
          inCity: () => true,
          needs: () => ({ health: 100, maxHealth: 100, armor: 0, maxArmor: 100 }),
          heal: () => undefined,
          addArmor: () => undefined,
          addCash: () => undefined,
        },
        {
          car: () => car,
          player: () => ({ mode: 'drive', x: 0, y: 0, z: 0, yaw: 0, speed: 0 }),
          level: () => 99,
          spend: () => true,
          // The real game saves right here, so what the save sees is what the buy left behind.
          saveNow: () => hub.beforeSave(),
        },
      ),
    );
    const w: FeatureWorld = {
      mode: 'drive',
      x: 0,
      y: 0,
      z: 0,
      carSpeed: 0,
      heat: 0,
      escapes: 0,
      knockedOut: false,
      travelling: false,
      missionActive: false,
      indoors: false,
      hour: 12,
      speed: 0,
      yaw: 0,
    };
    hub.step(1, w);
    expect(hub.usePlace('workshop')).toBe(true);
    hub.step(0.1, w);
    workshopCommands.previewMods({ rim: 'steel' });
    workshopCommands.fit();
    expect(progress.extras?.slices?.carCondition).toMatchObject({ mods: { saray_sedan: { rim: 'steel' } } });
    workshopCommands.close();
  });
});
