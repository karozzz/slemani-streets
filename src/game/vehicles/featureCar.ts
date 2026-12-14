import type { PlayerCar } from '../PlayerCar';

/**
 * The part of the player's car features may touch: where it is, how fast, stopped (a bay, a gate); its class and
 * paint (the workshop); and its condition with the patch and repair (G09, G10).
 */
export type FeatureCar = Pick<
  PlayerCar,
  | 'renderPos'
  | 'speed'
  | 'stopped'
  | 'cls'
  | 'condition'
  | 'stage'
  | 'canPatch'
  | 'patchSpent'
  | 'patch'
  | 'repair'
  | 'restoreCondition'
  | 'liveryId'
  | 'setLivery'
  | 'mods'
  | 'setMods'
  | 'noseInto'
  | 'holds'
>;
