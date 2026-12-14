import type { Arsenal } from './Arsenal';

/** The part of the player's arsenal features may touch (a supply shop): what is owned, its rounds, adding rounds. */
export type FeatureArsenal = Pick<Arsenal, 'owned' | 'ammo' | 'addAmmo'>;
