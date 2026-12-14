import type { CrowdSpot } from '../systems/WalkerCrowd';
import type { z } from 'zod';
import type { StatId } from '../../content/features';
import type { FeatureWorld } from './FeatureHub';
import type { ModuleHost } from './host';

/**
 * A feature module (ADR-036, seams S0): one file in `src/game/features/modules/`, found by `moduleRegistry.ts`, so a
 * new feature adds files and edits nothing shared. Every hook but `bind` is optional; the hub calls them in module id
 * order. Conventions: `src/game/features/README.md`.
 */
export interface FeatureModule<Slice = unknown> {
  /** Equals the file name and the feature's UI folder (`src/ui/features/<id>/`); lower camel case. */
  readonly id: string;
  /** This module's own block in the save, schema-checked whenever it is read back (`host.slice()`). */
  readonly save?: FeatureSliceSpec<Slice>;
  /** Once the world exists (and again after a world rebuild): the host is this module's only door into the game. */
  bind(host: ModuleHost<Slice>): void;
  /** Every fixed step while the game runs (never while paused). */
  step?(dt: number, world: Readonly<FeatureWorld>): void;
  /** Every rendered frame with the player's render position. */
  render?(dt: number, x: number, z: number): void;
  /** Just before the progress is saved: write anything held back (a resume point, a timer). */
  flush?(): void;
  /** The save was replaced (sign-in, new game): drop state that belonged to the old one. */
  sync?(): void;
  dispose?(): void;
  /** Also asked for `place` while driving or wanted (a workshop bay); the module applies its own rules then. */
  readonly placeWhileDrivingOrWanted?: boolean;
  /** Also asked for `place` inside an interior room (a teahouse counter); every other module is street-only. */
  readonly placeIndoors?: boolean;
  /** Asked for `place` after every other module (a gift to whoever walks by must not hide a door or a bay). */
  readonly placeLast?: boolean;
  /** A place the player stands at that B / D-pad down / the context button opens, or null. */
  place?(world: Readonly<FeatureWorld>): FeaturePlace | null;
  /** The player used this module's place (`kind` as returned by `place`). */
  usePlace?(kind: string): void;
  /** What F / Y / the touch action button would do here, or null. */
  prompt?(world: Readonly<FeatureWorld>): FeaturePrompt | null;
  /** F / Y pressed while this module's prompt was the one shown; true when it acted. */
  interact?(world: Readonly<FeatureWorld>): boolean;
  /** A feature input action (`J` / D-pad left …); true when this module used it (the others then don't see it). */
  onAction?(action: FeatureAction): boolean;
  /** A photo was saved in photo mode, taken from this camera. */
  onPhoto?(shot: PhotoShotView): void;
  /** A stat moved (any feature): the one place that rewards across features (XP, list tasks). */
  onRecord?(id: StatId, amount: number): void;
  /** Where Continue should put the player instead of the default start, or null. Asked once per Continue. */
  startPoint?(): StartPoint | null;
  /** Borrows the camera this frame (a ride): fill `out` and return true; the first module that does wins. */
  camera?(dt: number, out: CameraPose): boolean;
  /** Map and radar icons; push into `out` (cleared by the hub). Asked about twice a second. */
  blips?(out: FeatureBlip[]): void;
  /** Places the crowd stands at (one entry per place, always in the same order); asked with the blips. */
  crowdSpots?(out: CrowdSpot[]): void;
}

/** A save slice: the schema every read-back goes through, and what a missing or damaged slice falls back to. */
export interface FeatureSliceSpec<Slice> {
  readonly schema: z.ZodType<Slice>;
  readonly initial: Slice;
}

/** A place to use: its kind (passed back to `usePlace`) and the `features`-namespace key of the invite text. */
export interface FeaturePlace {
  readonly kind: string;
  readonly labelKey: string;
}

/**
 * An F prompt: `labelKey` in the `features` namespace. `beforeCar` puts it ahead of getting into or taking a car (a
 * taxi ride); otherwise it comes after the car and before a mission retry (a greeting).
 */
export interface FeaturePrompt {
  readonly labelKey: string;
  readonly beforeCar: boolean;
}

/** Input actions features can use: keyboard, pad and touch all reach the same action (`actions.ts`). */
export type FeatureAction = 'usePlace' | 'list';

/** The camera of a saved photo (world metres; `dir*` a unit vector). */
export interface PhotoShotView {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
  /** Vertical field of view (degrees). */
  readonly fovDeg: number;
  readonly aspect: number;
}

/**
 * A Continue start: where the player resumes, in the mode they are in (the game's fast travel brings the car along).
 * Unset fields keep the game's defaults; out-of-city points are ignored.
 */
export interface StartPoint {
  readonly x: number;
  readonly z: number;
  /** Clock hour 0–24. */
  readonly hour?: number;
  readonly health?: number;
  readonly armor?: number;
  /** Facing on foot, as `PlayerView.yaw`. */
  readonly yaw?: number;
  /** `drive` puts the player in a car on the nearest road; otherwise on the nearest walkway point. */
  readonly mode?: 'foot' | 'drive';
}

/** A camera pose a module writes into (reused every frame, no allocation). */
export interface CameraPose {
  x: number;
  y: number;
  z: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  fovDeg: number;
}

/** Shapes pair with colour, so no icon is told apart by colour alone. */
export type BlipShape = 'dot' | 'ring' | 'square' | 'diamond';

export interface FeatureBlip {
  x: number;
  z: number;
  color: string;
  shape: BlipShape;
}
