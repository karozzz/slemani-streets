import type { Material, Object3D } from 'three/webgpu';
import type { StatId } from '../../content/features';
import type { InteriorKind, SpotName } from '../../content/interiors';
import type { FeatureSound } from '../../engine/audio/Sfx';
import type { LandmarkZone } from '../combat/noWeaponZones';
import type { FeatureArsenal } from '../combat/featureArsenal';
import type { GameMode, MapPoint } from '../state/GameStore';
import type { FeatureCar } from '../vehicles/featureCar';
import type { NearPerson } from '../systems/WalkerCrowd';
import type { PlayerNeeds } from './pickupField';

export type StepGround = 'grass' | 'earth' | 'other';

/**
 * What the game lends the feature layer (ADR-036), bound once by `Game`: a scene root for feature meshes, map
 * conversions and the few player effects features may apply. Keeps features out of `Game`'s internals.
 */
export interface FeatureHost {
  readonly root: Object3D;
  /** The shared material of drawn people (street events draw a few). */
  readonly humanMaterial: Material;
  /** World metres for a lat/lon. */
  toWorld(lat: number, lon: number): { x: number; z: number };
  /** Lat/lon for world metres (probes). */
  toGeo(x: number, z: number): { lat: number; lon: number };
  /** Closest pavement point (with its height) within `radius`, or null when none is loaded there. */
  pavement(x: number, z: number, radius: number): { x: number; y: number; z: number } | null;
  /** The streamed area around (x, z) is fully loaded (placement waits for it, so it sees every pavement). */
  settled(x: number, z: number): boolean;
  /** Inside the playable city bounds. */
  inCity(x: number, z: number): boolean;
  needs(): PlayerNeeds;
  heal(amount: number): void;
  addArmor(amount: number): void;
  addCash(amount: number): void;
}

/** The heat as features see it: level 0–5 and, while the police search, the circle and the escape timer (0–1). */
export interface HeatView {
  readonly level: number;
  readonly searching: boolean;
  readonly area: { readonly x: number; readonly z: number; readonly radius: number } | null;
  readonly escapeProgress: number;
}

/** Where the player is: feet on foot, the car's centre while driving; `yaw` as `OnFootPlayer.yaw`. */
export interface PlayerView {
  readonly mode: GameMode;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  /** m/s, horizontal. */
  readonly speed: number;
}

/**
 * The calls the specs of the gameplay backlog need (S0), implemented once by `Game`. Each returns plain values or
 * narrow views (`FeatureCar`, `FeatureArsenal`), never the game's own objects.
 */
export interface GameHost extends FeatureHost {
  cash(): number;
  /** Takes `amount` IQD; false (nothing taken) when the player has less. */
  spend(amount: number): boolean;
  /** Adds XP; a level reached shows the level toast. */
  addXp(amount: number): void;
  level(): number;
  /** Clock hour, 0–24. */
  hour(): number;
  /** Moves the clock (rest, a ride); it keeps running from there unless the player froze time. */
  setHour(hour: number): void;
  heat(): HeatView;
  /** Clears the heat when the police are searching and nobody sees the player; false (and nothing done) otherwise. */
  clearHeatIfUnseen(): boolean;
  player(): PlayerView;
  /** The player's own car (driven or parked nearby), or null. */
  car(): FeatureCar | null;
  weapons(): FeatureArsenal;
  /** A short game sound effect (silent while paused or muted). */
  sound(kind: FeatureSound): void;
  /** Saves progress now (a purchase, a rest): the sync chip shows it. */
  saveNow(): void;
  /** Protected places from the landmark registry (no weapons, no heat, nothing starts there). */
  zones(): readonly LandmarkZone[];
  /** The interior spot (counter, table...) within `radius` of a point inside a room, with the room's kind. */
  interiorSpotNear(
    x: number,
    y: number,
    z: number,
    radius: number,
  ): { kind: InteriorKind; spot: SpotName; nameKey: string } | null;
  /** Street doors of rooms that are unlocked right now (map blips). */
  openInteriorDoors(out: Array<{ x: number; z: number; kind: InteriorKind }>): void;
  /** Inside a protected zone grown by the quiet margin: no feature may start, spawn or pay here. */
  quietAt(x: number, z: number): boolean;
  /** What is underfoot at (x, z) besides pavement and road (footsteps): grass, bare earth / sand / field, or other. */
  ground(x: number, z: number): StepGround;
  /** A small pooled dust puff on the ground at (x, y, z) (skipped on the Low tier). */
  dust(x: number, y: number, z: number, size: number): void;
  /** Sets (or clears) the GPS waypoint. */
  setWaypoint(point: MapPoint | null): void;
  /** The GPS waypoint the player (or a module) set, or null. */
  waypoint(): MapPoint | null;
  /** The map's fast travel (a fade, the destination streams in); `labelKey` names it on the loading card. */
  fastTravel(point: MapPoint, labelKey: string | null): void;
  /** Opens this feature's panel (`src/ui/features/<id>/panel.tsx`); the game pauses behind it. */
  openPanel(id: string): void;
  /** Closes the open feature panel, if any. */
  closePanel(): void;
  /** A short notice in the feature column; `key` in the `features` namespace, `params` interpolated. */
  notify(key: string, params?: Readonly<Record<string, string | number>>): void;
  /** People (no animals) within `radius` of (x, z), written into `out` up to its length; returns how many. */
  peopleNear(x: number, z: number, radius: number, out: readonly NearPerson[]): number;
  /** Person `uid` stops and looks at the player for `seconds` (a greeting); false when they are gone. */
  greetPerson(uid: number, seconds: number): boolean;
  /** Feet of person `uid` into `out`; false when they are gone. */
  personAt(uid: number, out: { x: number; y: number; z: number }): boolean;
  /** The player raises a hand for `seconds` (a greeting); skipped while a weapon is out. */
  wave(seconds: number): void;
  /** Viewport point of a world point (0..1, y down) into `out`; false when it is behind the camera or off screen. */
  project(x: number, y: number, z: number, out: { x: number; y: number }): boolean;
}

/**
 * What a feature module gets in `bind`: the game's calls plus its own entries in the feature save (stats, found
 * one-offs and its schema-checked slice). Built per module by `FeatureHub`.
 */
export interface ModuleHost<Slice = unknown> extends GameHost {
  /** A stat's current value. */
  stat(id: StatId): number;
  /** Adds to a stat (saved and shown at once; milestones and `onRecord` hooks run). */
  record(id: StatId, amount: number): void;
  /** Writes a stat outright (baselines, bit sets, best times); clamped to 0..STAT_MAX, saved at once. */
  setStat(id: StatId, value: number): void;
  hasFound(key: string): boolean;
  /** Marks `<kind>:<id>` found; false when it already was. */
  markFound(key: string): boolean;
  foundCount(kind: string): number;
  /** The closest tea spot serving now within `radius` of (x, z), or null. */
  openTeaNear(x: number, z: number, radius: number): { readonly x: number; readonly z: number } | null;
  /** This module's save slice, already checked against its schema (the initial value when missing or damaged). */
  slice(): Slice;
  /** Replaces this module's slice (checked against the schema first; an invalid value throws). Saved at once. */
  setSlice(value: Slice): void;
}
