import { createStore } from 'zustand/vanilla';
import type { Backend } from '../../engine/render/Renderer';
import type { TierId } from '../../engine/render/QualityTiers';
import type { CombatHud } from '../combat/Combat';
import type { Character } from '../../content/character';
import type { WeaponId } from '../../content/combat';
import { loadSettings, type Settings } from './Settings';

/** Snapshot of simulation state for the UI (ADR-009). Written by the game at ≤ 10 Hz; React only reads. */
/** How long the "Chapter N · Title" card stays up (ms); then it is cleared, so ads and tips may show again. */
export const CHAPTER_CARD_MS = 4600;

export type GameMode = 'foot' | 'drive' | 'fly';

/** A point in world metres (x east, z south). */
export interface MapPoint {
  readonly x: number;
  readonly z: number;
}

/**
 * What F does here; `feature` is a feature module's prompt, labelled by `promptKey` (`features` namespace).
 * `stopping` is no F action: the car brakes so the player can get out (CAR_EXIT).
 */
export type Prompt =
  'enter' | 'carjack' | 'talk' | 'door' | 'exitDoor' | 'doorClosed' | 'shopClosed' | 'retry' | 'feature' | 'stopping';

export interface Toast {
  readonly id: number;
  readonly kind:
    | 'started'
    | 'complete'
    | 'chapter'
    | 'failed'
    | 'failedDown'
    | 'abandoned'
    | 'skipped'
    | 'level'
    | 'flyBlocked'
    | 'qualityDown';
  readonly titleKey: string;
  readonly cash: number;
  readonly xp: number;
  /** New level reached (0 = none). */
  readonly level: number;
}

/** One weapon wheel segment. */
export interface WheelSlot {
  readonly id: WeaponId;
  /** The player carries it (unowned segments stay in place, dimmed). */
  readonly owned: boolean;
  /** It can be taken now (owned, and not a gun inside a no-weapon zone). */
  readonly usable: boolean;
  readonly mag: number;
  readonly reserve: number;
}

/** The open weapon wheel; written when it opens and when the pointed segment changes. */
export interface WeaponWheelView {
  readonly slots: readonly WheelSlot[];
  /** Index of the pointed segment, or −1 (centre: letting go keeps the current weapon). */
  readonly selected: number;
  readonly current: WeaponId;
  /** Inside a no-weapon zone: only fists can be taken. */
  readonly zone: boolean;
}

/** The objective line under the heat meter. */
export interface Objective {
  titleKey: string;
  textKey: string;
  timeLeft: number | null;
  carryKey: string | null;
  /** Fight: crew members still standing. */
  enemiesLeft: number | null;
  /** Escape: lose the police. */
  heatGoal: boolean;
  /** Story chapter number, or null for a side job. */
  chapter: number | null;
  /** Name key interpolated as {{who}} into `textKey` (story guidance: who to talk to next). */
  whoKey: string | null;
  /** A car step with no car to point at: tell the player to walk up to any car. */
  carHint: boolean;
}

/** Fast travel: 'loading' while the screen is dark and the destination streams in. */
export type TravelPhase = 'idle' | 'loading';

/** Why fly mode is refused right now (landing would carry the player anywhere): a mission, or the police. */
export type FlyBlock = 'mission' | 'heat';

/** Flying is blocked mid-mission (first) and while wanted. Map fast travel is always allowed. */
export function flyBlockFor(missionActive: boolean, heatLevel: number): FlyBlock | null {
  if (missionActive) return 'mission';
  return heatLevel > 0 ? 'heat' : null;
}

/** Spawns waiting for their ground to stream in: the car (on the nearest road) and the player on foot. */
export interface PendingSpawns {
  readonly car: MapPoint | null;
  readonly foot: MapPoint | null;
}

/**
 * What fast travel to `to` leaves pending. Driving: the car there, no foot spawn (the player is in the car).
 * On foot: the player there, and a car still waiting to be placed (boot: a saved mission resumed before the start
 * spawns at Sara Square happened) goes there too, so the travel never waits for ground that won't stream in. Fly: as
 * is.
 */
export function travelSpawns(mode: GameMode, cur: PendingSpawns, to: MapPoint): PendingSpawns {
  if (mode === 'drive') return { car: to, foot: null };
  if (mode === 'foot') return { car: cur.car ? to : null, foot: to };
  return cur;
}

export interface GameSnapshot {
  phase: 'boot' | 'loading' | 'ready' | 'error';
  errorKey: string | null;
  backend: Backend | null;
  tier: TierId;
  fps: number;
  /** Dynamic resolution's current fraction of the tier's pixel ratio. */
  renderScale: number;
  drawCalls: number;
  triangles: number;
  chunksLoaded: number;
  chunksTotal: number;
  /** Blocks around the start point that must be in before play begins, and how many already are (0 = unknown yet). */
  startNeeded: number;
  startLoaded: number;
  chunksPending: number;
  lat: number;
  lon: number;
  altitude: number;
  physicsBodies: number;
  attribution: string[];
  mode: GameMode;
  speedKmh: number;
  gear: number;
  muted: boolean;
  /** URL of the baked city map (`map.binz`), once known. */
  mapUrl: string | null;
  /** Geographic origin of the world (x = 0, z = 0) for placing lat/lon points on the map. */
  origin: { lat: number; lon: number } | null;
  /** World bounds of the playable city (metres). */
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number } | null;
  mapOpen: boolean;
  waypoint: MapPoint | null;
  travel: TravelPhase;
  /** 0–1 while fast travelling. */
  travelProgress: number;
  /** Translation key of the fast-travel destination name (or null for a map point). */
  travelLabel: string | null;
  /** On-foot combat HUD (null until the game runs). */
  combat: CombatHud | null;
  /** Context prompt on foot (F / E). */
  prompt: Prompt | null;
  /** The `features`-namespace label of a `feature` prompt (null otherwise). */
  promptKey: string | null;
  /** Dialogue line on screen (mission talk). */
  dialogue: {
    speaker: string;
    nameKey: string | null;
    lineKey: string;
    index: number;
    total: number;
    pitch: number;
    /** Voice id of the speaker (content/voices.ts), or null when only the browser voice can read the line. */
    voice: string | null;
    /** The speaker is not nearby: the line is a phone call (decided once per line). */
    remote: boolean;
  } | null;
  /** Current job objective, or the story's next step ("Next: talk to Kak Azad") between chapters. */
  objective: Objective | null;
  /** Story chapter title card (shown briefly when a chapter starts); `id` changes for every new card. */
  chapterCard: { id: number; chapter: number; titleKey: string } | null;
  /** Why fly mode is refused (null = allowed); map fast travel never is. */
  flyBlock: FlyBlock | null;
  /** A mission is running (the pause menu offers to abandon it). */
  missionActive: boolean;
  /** The running mission is a story chapter (it can be skipped, also mid-conversation). */
  storyMission: boolean;
  /** A failed mission that can be retried (F / the retry button), with the seconds left to do it. */
  retry: { titleKey: string; timeLeft: number } | null;
  /** Objective target and givers with work, for the map and minimap. */
  missionTarget: MapPoint | null;
  giverBlips: MapPoint[];
  level: number;
  /** 0–1 towards the next level. */
  xpProgress: number;
  /** Total XP earned (the HUD floats the gains). */
  xpTotal: number;
  /** Latest notification (job done / failed / level up); `id` changes for every new one. */
  toast: Toast | null;
  /** Increments on every door use (the UI flashes black). */
  blink: number;
  /** Aiming (crosshair + over-the-shoulder camera). */
  aiming: boolean;
  /** Weapon wheel, while it is open. */
  weaponWheel: WeaponWheelView | null;
  /** Counters the HUD watches for hit markers and the damage flash. */
  hitsDealt: number;
  hitsTaken: number;
  /** Where the last damage came from, relative to the camera (radians, 0 = ahead). */
  damageBearing: number;
  settings: Settings;
  settingsOpen: boolean;
  /** Front door (ADR-032): checking → title → (create → intro) → playing; Quit to title goes back to `title`. */
  session: Session;
  /** Whether this deployment has online accounts and whether they can be reached right now. */
  accounts: AccountsState;
  /** One-off message for the title screen (after a sign-in redirect, a failure, signing out …). */
  notice: AccountNotice | null;
  /** Signed-in account (online) or the local browser profile. */
  account: AccountInfo | null;
  /** Saving progress: to this browser only (`local`), or to the account. */
  sync: { state: 'local' | 'saving' | 'saved' | 'error'; at: number | null };
  /** The saved game the title's Continue resumes (null: nothing to continue). */
  save: SaveSummary | null;
  /** First sign-in with guest progress in this browser: what to keep (answered with `resolveImport`). */
  importOffer: ImportOffer | null;
  /** Start-of-game intro: establishing shot with the chapter card, then the camera comes down to the player. */
  intro: { stage: 'establish' | 'arrive'; chapter: number; titleKey: string } | null;
  /** Black curtain over everything (front-door transitions; CSS fades it). */
  curtain: boolean;
  /** Character studio framing: 0 = whole body, 1 = face. */
  studioZoom: number;
}

export type Session = 'checking' | 'title' | 'create' | 'intro' | 'playing';

/**
 * `none`: no `/api` on this deployment (guest only, no sign-in offered); `ready`: sign-in available; `offline`: the
 * browser is offline; `error`: accounts exist but could not be reached (guest for now).
 */
export type AccountsState = 'none' | 'ready' | 'offline' | 'error';

export type AccountNotice =
  | 'signedIn'
  | 'signedOut'
  | 'cancelled'
  | 'failed'
  | 'unavailable'
  | 'offline'
  | 'cloudDown'
  | 'deleted'
  | 'erased'
  | 'imported'
  | 'restored'
  | 'newerLocal'
  | 'storageFull';

export interface AccountInfo {
  readonly online: boolean;
  readonly email: string | null;
  readonly name: string | null;
  /** Google profile picture (https), or null: initials are shown. */
  readonly picture: string | null;
  readonly characterName: string;
}

/** What a save holds, for the Continue card and the import choice. */
export interface SaveSummary {
  readonly characterName: string;
  /** Next story chapter (null when the story is finished). */
  readonly chapter: number | null;
  readonly chapterTitleKey: string | null;
  readonly level: number;
  readonly cash: number;
  readonly playSeconds: number;
  /** Epoch ms of the last save, or null when unknown. */
  readonly savedAt: number | null;
}

export interface ImportOffer {
  /** `offer`: the account is empty; `conflict`: both have progress and one must be chosen. */
  readonly kind: 'offer' | 'conflict';
  readonly guest: SaveSummary;
  readonly cloud: SaveSummary | null;
}

export const gameStore = createStore<GameSnapshot>(() => ({
  phase: 'boot',
  errorKey: null,
  backend: null,
  tier: 'high',
  fps: 0,
  renderScale: 1,
  drawCalls: 0,
  triangles: 0,
  chunksLoaded: 0,
  chunksTotal: 0,
  startNeeded: 0,
  startLoaded: 0,
  chunksPending: 0,
  lat: 0,
  lon: 0,
  altitude: 0,
  physicsBodies: 0,
  attribution: [],
  mode: 'drive',
  speedKmh: 0,
  gear: 0,
  muted: false,
  mapUrl: null,
  origin: null,
  bounds: null,
  mapOpen: false,
  waypoint: null,
  travel: 'idle',
  travelProgress: 0,
  travelLabel: null,
  combat: null,
  prompt: null,
  promptKey: null,
  dialogue: null,
  objective: null,
  chapterCard: null,
  retry: null,
  flyBlock: null,
  missionActive: false,
  storyMission: false,
  missionTarget: null,
  giverBlips: [],
  level: 1,
  xpProgress: 0,
  xpTotal: 0,
  toast: null,
  blink: 0,
  aiming: false,
  weaponWheel: null,
  hitsDealt: 0,
  hitsTaken: 0,
  damageBearing: 0,
  settings: loadSettings(),
  settingsOpen: false,
  account: null,
  session: 'checking',
  accounts: 'none',
  notice: null,
  sync: { state: 'local', at: null },
  save: null,
  importOffer: null,
  intro: null,
  curtain: false,
  studioZoom: 0,
}));

/**
 * Player pose for the minimap, written by the game every rendered frame. A plain mutable object (not store state)
 * so the minimap can redraw at frame rate without React re-renders (ADR-009).
 */
export const livePose = { x: 0, z: 0, yaw: 0, heading: 0, speed: 0, valid: false };

/** Running counts of one-off player actions the first-play tips wait for (bumped by the game and the phone). */
export const tipEvents = { greets: 0, jobsApp: 0, racesApp: 0 };

/** Hostile crew members standing (minimap / map red blips), written by the game every rendered frame like livePose. */
export const liveBlips: { enemies: Array<{ x: number; z: number }> } = { enemies: [] };

export type UiSound = 'move' | 'select' | 'back' | 'open' | 'error' | 'confirm';

/** Commands the UI may send to the game (registered by Game; no-ops until then). */
export const gameCommands: {
  toggleMute: () => void;
  setMapOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  advanceDialogue: () => void;
  retryMission: () => void;
  abandonMission: () => void;
  /** Skips the running story chapter, or the next one waiting for the player (no reward, the story moves on). */
  skipMission: () => void;
  previewCharacter: (c: Character) => void;
  finishCreator: (c: Character) => void;
  /** Title: resume the saved game. */
  continueGame: () => void;
  /** Title: open the character studio for a new game (the old save is replaced only when it is confirmed). */
  newGame: () => void;
  /** Studio: back to the title without changing anything. */
  cancelCreator: () => void;
  /** Studio camera: zoom 0 (body) – 1 (face); turn adds radians around the character. */
  studioView: (view: { zoom?: number; turn?: number; reset?: boolean }) => void;
  skipIntro: () => void;
  /** Pause menu: save and go back to the title flyover. */
  quitToTitle: () => void;
  /** Short procedural interface sound on the UI bus. */
  uiSound: (kind: UiSound) => void;
  /** Saves, signs out (online) and reloads as a guest. */
  signOut: () => void;
  /** Deletes the account and its data on the server (online) or this browser's guest profile; false on failure. */
  deleteAccount: () => Promise<boolean>;
  setWaypoint: (p: MapPoint | null) => void;
  /** With `footHeading` (compass degrees) the player lands on foot exactly at `p` facing that way (landmarks). */
  fastTravel: (p: MapPoint, labelKey: string | null, footHeading?: number, footPitch?: number) => void;
  /** Weapon wheel segment clicked or activated from the keyboard: take that weapon and close the wheel. */
  pickWeapon: (id: WeaponId) => void;
} = {
  toggleMute: () => undefined,
  setMapOpen: () => undefined,
  setSettingsOpen: () => undefined,
  updateSettings: () => undefined,
  advanceDialogue: () => undefined,
  retryMission: () => undefined,
  abandonMission: () => undefined,
  skipMission: () => undefined,
  previewCharacter: () => undefined,
  finishCreator: () => undefined,
  continueGame: () => undefined,
  newGame: () => undefined,
  cancelCreator: () => undefined,
  studioView: () => undefined,
  skipIntro: () => undefined,
  quitToTitle: () => undefined,
  uiSound: () => undefined,
  signOut: () => undefined,
  deleteAccount: () => Promise.resolve(false),
  setWaypoint: () => undefined,
  fastTravel: () => undefined,
  pickWeapon: () => undefined,
};
