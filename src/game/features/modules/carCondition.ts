import { z } from 'zod';
import { createStore } from 'zustand/vanilla';
import { VEHICLE_DAMAGE } from '../../../content/vehicleDamage';
import { CarModsSchema, MOD_KINDS } from '../../../content/workshop';
import type { ConditionStage } from '../../vehicles/carCondition';
import type { FeatureCar } from '../../vehicles/featureCar';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import { workshopView } from './workshop';

/** What the HUD shows of the car (the gauge by the speedometer, the patch progress): changes only, not per frame. */
export const carStatus = createStore<{
  condition: number;
  stage: ConditionStage;
  /** 0–1 while a roadside patch runs, else null. */
  patching: number | null;
}>(() => ({ condition: 100, stage: 0, patching: null }));

/** The player's car as saved: untrusted on read-back, so every field is checked by the schema. */
export const CarSliceSchema = z.object({
  condition: z.number().finite().min(0).max(100),
  patched: z.boolean(),
  livery: z
    .string()
    .regex(/^[a-z0-9_]{1,24}$/)
    .nullable(),
  /**
   * Workshop extras per car class. Added after the first saves: a slice without it reads back as no extras (the
   * migration is this default), so an old save keeps its condition and paint.
   */
  mods: z.record(z.string().regex(/^[a-z0-9_]{1,32}$/), CarModsSchema).default({}),
});
type CarSlice = z.infer<typeof CarSliceSchema>;
const NEW_CAR: CarSlice = { condition: 100, patched: false, livery: null, mods: {} };

const STAGE_NOTICE: Partial<Record<ConditionStage, string>> = { 2: 'carCondition.failing', 4: 'carCondition.dead' };

/**
 * Backlog G09: the car's condition on the HUD, the notices when it fails, the once-per-car roadside patch (F at the
 * bonnet of a stopped car, 4 s), and the car's condition and paint kept in the save so a reload is no free repair.
 */
export default function createCarCondition(): FeatureModule<CarSlice> {
  let host: ModuleHost<CarSlice> | null = null;
  let car: FeatureCar | null = null;
  let restore = true;
  let lastStage: ConditionStage = 0;
  let patchLeft = 0;
  const nose = { x: 0, z: 0 };

  const publish = (c: FeatureCar | null): void => {
    const condition = c ? Math.round(c.condition) : 100;
    const stage = c ? c.stage : 0;
    const patching = patchLeft > 0 ? 1 - patchLeft / VEHICLE_DAMAGE.patch.seconds : null;
    const s = carStatus.getState();
    const step = patching === null ? null : Math.round(patching * 20) / 20;
    if (s.condition !== condition || s.stage !== stage || s.patching !== step) {
      carStatus.setState({ condition, stage, patching: step });
    }
  };
  const save = (): void => {
    if (!host || !car) return;
    const now = host.slice();
    const was = now.mods[car.cls.id];
    // In the workshop the car wears what is only being previewed: the save keeps what is paid for.
    const bought = car.holds.has('workshop') ? workshopView.getState() : null;
    const mods = bought?.mods ?? car.mods;
    const livery = bought?.livery ?? car.liveryId;
    const next: CarSlice = {
      condition: Math.round(car.condition * 10) / 10,
      patched: car.patchSpent,
      livery: /^[a-z0-9_]{1,24}$/.test(livery) ? livery : null,
      mods: { ...now.mods, [car.cls.id]: mods },
    };
    const modsChanged = !was || MOD_KINDS.some((k) => was[k] !== mods[k]);
    if (now.condition !== next.condition || now.patched !== next.patched || now.livery !== next.livery || modsChanged) {
      host.setSlice(next);
    }
  };
  const atNose = (c: FeatureCar, x: number, z: number): boolean => {
    c.noseInto(nose);
    return Math.hypot(nose.x - x, nose.z - z) < VEHICLE_DAMAGE.patch.reachM;
  };
  const canStartPatch = (x: number, z: number, onFoot: boolean): boolean => {
    const c = host?.car() ?? null;
    return onFoot && patchLeft <= 0 && c !== null && c.canPatch && c.stopped && atNose(c, x, z);
  };

  return {
    id: 'carCondition',
    save: { schema: CarSliceSchema, initial: NEW_CAR },
    bind(h) {
      host = h;
      car = null;
      restore = true;
      patchLeft = 0;
    },
    step(dt, w) {
      if (!host) return;
      const c = host.car();
      if (c !== car) {
        // The first car after a load is "your car" from the save; any later one (taken, a mission's) is its own,
        // but the extras are saved per class, so every car of a class the player fitted wears them.
        if (c) {
          const s = host.slice();
          if (restore) {
            c.restoreCondition(s.condition, s.patched);
            if (s.livery) c.setLivery(s.livery);
            restore = false;
          }
          const mods = s.mods[c.cls.id];
          if (mods) c.setMods(mods);
        }
        car = c;
        lastStage = c?.stage ?? 0;
        patchLeft = 0;
      }
      if (!c) {
        publish(null);
        return;
      }
      if (patchLeft > 0) {
        if (w.mode !== 'foot' || !atNose(c, w.x, w.z)) patchLeft = 0;
        else {
          patchLeft -= dt;
          if (patchLeft <= 0) {
            patchLeft = 0;
            if (c.patch()) host.notify('carCondition.patched');
          }
        }
      }
      const stage = c.stage;
      if (stage !== lastStage) {
        const key = stage > lastStage ? STAGE_NOTICE[stage] : undefined;
        if (key) host.notify(key);
        // G22: the engine coughs as the car crosses into failing (below 30).
        if (stage >= 2 && lastStage < 2) host.sound('sputter');
        lastStage = stage;
        save();
      }
      publish(c);
    },
    flush: save,
    sync() {
      restore = true;
      car = null;
      patchLeft = 0;
    },
    dispose() {
      host = null;
      car = null;
      carStatus.setState({ condition: 100, stage: 0, patching: null });
    },
    prompt(w) {
      return canStartPatch(w.x, w.z, w.mode === 'foot')
        ? { labelKey: 'carCondition.patchPrompt', beforeCar: true }
        : null;
    },
    interact(w) {
      if (!canStartPatch(w.x, w.z, w.mode === 'foot')) return false;
      patchLeft = VEHICLE_DAMAGE.patch.seconds;
      return true;
    },
  };
}
