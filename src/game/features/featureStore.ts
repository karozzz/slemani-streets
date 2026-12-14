import type { PhotoLookId } from '../../content/photoMode';
import { createStore } from 'zustand/vanilla';
import type { JobKind } from '../../content/jobs';
import type { PickupKind } from '../../content/pickups';
import type { PoetId } from '../../content/poemPages';
import type { Character } from '../../content/character';
import type { ShopKind } from '../../content/shops';
import type { FeatureBlip } from './module';
import type { CrowdSpot } from '../systems/WalkerCrowd';

/** Places B can be used at that the hub itself knows (feature modules add their own kinds). */
export type PlaceKind = 'teahouse' | ShopKind;

/** The place B would open: its kind and the `features`-namespace key of its invite. */
export interface PlaceNear {
  readonly kind: string;
  readonly labelKey: string;
}

/**
 * UI snapshot of the open-world feature layer (ADR-036), separate from `gameStore` so feature screens never cause
 * HUD re-renders. Written by `FeatureHub` at ≤ 2 Hz and only when something changed; React only reads.
 */
export interface FeatureSnapshot {
  /** Lifetime stats by id (whole units). */
  stats: Readonly<Record<string, number>>;
  /** Whole minutes played (from progress). */
  playMinutes: number;
  /** Unlocked milestone ids. */
  milestones: readonly string[];
  /** Latest pickup taken (tea, first aid, vest) for a short chip; `id` changes for every new one. */
  pickup: { id: number; kind: PickupKind } | null;
  /** Latest poem page found (for the poet card); `id` changes for every new one. */
  page: { id: number; poet: PoetId; found: number } | null;
  /** Poem pages found per poet (album). */
  pages: Readonly<Partial<Record<PoetId, number>>>;
  /** Latest milestone unlock for the toast; `id` changes for every new one. */
  unlock: { id: number; milestone: string } | null;
  /** Latest street-event line (a person's words or a notice); `id` changes for every new one. */
  eventSpeech: { id: number; nameKey: string | null; lineKey: string } | null;
  /** The running errand's goal (translation key) and the distance to it, rounded; null without an errand. */
  eventGoal: { goalKey: string; distance: number } | null;
  /** The running side job (taxi shift or delivery run): goal key, place name key, drop x of n, distance, seconds left. */
  job: {
    kind: JobKind;
    goalKey: string;
    placeKey: string | null;
    step: number;
    total: number;
    distance: number;
    timeLeft: number | null;
  } | null;
  /** Latest job line (a fare's words, a payout, why a job ended or can't start); `id` changes for every new one. */
  /** `streak`/`bonus`: jobs done well in a row and the IQD that streak added (0 when none). */
  jobNote: { id: number; key: string; amount: number; extra: number; streak: number; bonus: number } | null;
  /** Jobs finished on local day `day` (the daily goal in the Jobs app); null before the world is bound. */
  jobDay: { day: number; done: number } | null;
  /** Photo mode is on: the simulation is frozen and the HUD hidden. Written by `Game` on enter / exit. */
  photoMode: boolean;
  /** The phone is open (the game is paused behind it). */
  phoneOpen: boolean;
  /** A place the player stands at on foot with nothing going on (B uses it): a teahouse table, a shop, a module's. */
  placeNear: PlaceNear | null;
  /** The open feature-module panel (`src/ui/features/<id>/panel.tsx`); the game pauses behind it. */
  panel: string | null;
  /** Latest module notice (`key` in the `features` namespace); `id` changes for every new one. */
  notice: { id: number; key: string; params: Readonly<Record<string, string | number>> } | null;
  /** The tailor or barber is open (the world stands still behind it). */
  shopOpen: ShopKind | null;
  /** The dominoes table is open (the game is paused behind it). */
  dominoesOpen: boolean;
  /** The Instagram follow card is up (the game is paused behind it). */
  followAdOpen: boolean;
}

export const featureStore = createStore<FeatureSnapshot>(() => ({
  stats: {},
  playMinutes: 0,
  milestones: [],
  unlock: null,
  pickup: null,
  page: null,
  pages: {},
  eventSpeech: null,
  eventGoal: null,
  job: null,
  jobNote: null,
  jobDay: null,
  photoMode: false,
  phoneOpen: false,
  placeNear: null,
  panel: null,
  notice: null,
  shopOpen: null,
  dominoesOpen: false,
  followAdOpen: false,
}));

export interface PhotoState {
  readonly fovDeg: number;
  readonly rollDeg: number;
  /** In-game clock hour, 0–24. */
  readonly hour: number;
}

export interface PhotoShot {
  /** Translated corner mark text, or null with the mark switched off. */
  readonly watermark: string | null;
  readonly rtl: boolean;
}

/** Commands the feature UI may send to the game (registered by Game; no-ops until then). Mirrors `gameCommands`. */
export const featureCommands: {
  /** Enters photo mode when the game allows it right now (playing, on foot or in a car, nothing blocking). */
  enterPhoto: () => void;
  exitPhoto: () => void;
  /** Drag: yaw / pitch change in radians. */
  photoRotate: (dYaw: number, dPitch: number) => void;
  /** Wheel / pinch: distance multiplier. */
  photoZoom: (factor: number) => void;
  /** Held keys: right / forward in -1..1 over dt seconds. */
  photoPan: (right: number, forward: number, dt: number) => void;
  photoSetFov: (deg: number) => void;
  photoSetRoll: (deg: number) => void;
  /** Colour look on top of the time-of-day grade (reset on exit). */
  photoSetLook: (id: PhotoLookId) => void;
  /** Moves the clock while frozen; the previous hour comes back on exit. */
  photoSetHour: (hour: number) => void;
  photoState: () => PhotoState;
  /** Draws a frame and saves it as a PNG; false when the canvas could not be read or encoded. */
  capturePhoto: (shot: PhotoShot) => Promise<boolean>;
  /** Opens or closes the phone (the game pauses while it is open, like the map). */
  setPhoneOpen: (open: boolean) => void;
  /** Opens or closes the teahouse dominoes table (pauses the game). */
  setDominoesOpen: (open: boolean) => void;
  /** Shows or hides the Instagram follow card (pauses the game). */
  setFollowAdOpen: (open: boolean) => void;
  /** Opens (a kind) or closes (null) the tailor / barber; it opens only while the player stands at that shop. */
  setShopOpen: (kind: ShopKind | null) => void;
  /** Shows a look on the player while browsing (nothing is paid or saved). */
  previewLook: (c: Character) => void;
  /** The player's current look (the shop starts from it). */
  currentLook: () => Character | null;
  /** Pays `price` and keeps the look (saved with the profile); false when the player can't afford it. */
  buyLook: (c: Character, price: number) => boolean;
  /** The player won a dominoes match. */
  dominoesWon: () => void;
  /** Starts a side job (taxi shift or delivery run) when the game allows it; otherwise a notice says why. */
  startJob: (kind: JobKind) => void;
  /** Ends the running side job. */
  endJob: () => void;
  /** Story missions finished so far (read by the phone when it opens). */
  completedMissions: () => readonly string[];
  /** Uses the place the player stands at (the invite button; B and D-pad down reach the same). */
  usePlace: () => void;
  /** Closes the open feature panel (its Close button, Esc, the pad's B). */
  closePanel: () => void;
} = {
  enterPhoto: () => undefined,
  exitPhoto: () => undefined,
  photoRotate: () => undefined,
  photoZoom: () => undefined,
  photoPan: () => undefined,
  photoSetFov: () => undefined,
  photoSetRoll: () => undefined,
  photoSetLook: () => undefined,
  photoSetHour: () => undefined,
  photoState: () => ({ fovDeg: 55, rollDeg: 0, hour: 12 }),
  capturePhoto: () => Promise.resolve(false),
  setPhoneOpen: () => undefined,
  setDominoesOpen: () => undefined,
  setFollowAdOpen: () => undefined,
  dominoesWon: () => undefined,
  setShopOpen: () => undefined,
  previewLook: () => undefined,
  currentLook: () => null,
  buyLook: () => false,
  startJob: () => undefined,
  endJob: () => undefined,
  completedMissions: () => [],
  usePlace: () => undefined,
  closePanel: () => undefined,
};

/** Feature icons for the map and radar, refilled by the hub about twice a second (like `livePose`, not store state). */
export const liveFeatureBlips: FeatureBlip[] = [];

/** Food stalls and shop fronts for the crowd to stand at, refilled by the hub in a fixed order (indexes stay valid). */
export const liveCrowdSpots: CrowdSpot[] = [];
