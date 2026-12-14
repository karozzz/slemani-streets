import { TIP_TIMING, type Tip } from '../../../content/frontDoor';
import type { GameMode } from '../../../game/state/GameStore';
import type { InputDevice } from '../useInputDevice';

/** The wording a tip has for a device: tips are written for keyboard and touch, so a pad player sees the keyboard one. */
export type TipDevice = 'keyboard' | 'touch';

export function tipDevice(device: InputDevice): TipDevice {
  return device === 'touch' ? 'touch' : 'keyboard';
}

export interface TipContext {
  readonly mode: GameMode;
  readonly device: InputDevice;
  readonly done: ReadonlySet<string>;
  /** Something else owns the screen (dialogue, cutscene, map, menus, a race), or the player turned tips off. */
  readonly busy: boolean;
  /** What the F prompt offers right now: a person to greet, a car to get into, or neither. */
  readonly near: Tip['near'] | null;
}

/** The first tip that fits the mode, device and surroundings and isn't done, or null (also while busy). */
export function nextTip(tips: readonly Tip[], ctx: TipContext): Tip | null {
  if (ctx.busy) return null;
  const device = tipDevice(ctx.device);
  return (
    tips.find(
      (tip) =>
        tip.context === ctx.mode &&
        tip.devices.includes(device) &&
        !ctx.done.has(tip.id) &&
        (tip.near === undefined || tip.near === ctx.near),
    ) ?? null
  );
}

/** The thing the interact prompt points at, as far as tips care. */
export function promptNear(prompt: string | null, promptKey: string | null): Tip['near'] | null {
  if (prompt === 'enter' || prompt === 'carjack') return 'car';
  if (prompt === 'feature' && promptKey === 'barks.prompt') return 'person';
  return null;
}

/** What the game looks like right now, as far as tip completion cares. */
export interface TipSample {
  readonly mode: GameMode;
  readonly speed: number;
  readonly mapOpen: boolean;
  readonly talking: boolean;
  /** Aiming (right mouse / the Aim toggle) on foot. */
  readonly aiming: boolean;
  /** Pixels of look movement since the tip appeared. */
  readonly lookPixels: number;
  /** Greetings / Jobs-app / Races-app opens since the tip appeared. */
  readonly greets: number;
  readonly jobsApp: number;
  readonly racesApp: number;
  /** A time trial is counting down or running. */
  readonly racing: boolean;
}

export interface TipProgress {
  /** Seconds the player has been walking above the move threshold. */
  moving: number;
}

export function newProgress(): TipProgress {
  return { moving: 0 };
}

/** Advances a tip's progress by `dt` seconds and tells whether its action has been done. */
export function tipCompleted(done: Tip['done'], progress: TipProgress, sample: TipSample, dt: number): boolean {
  if (done === 'move') {
    progress.moving = sample.speed > TIP_TIMING.moveSpeed ? progress.moving + dt : 0;
    return progress.moving >= TIP_TIMING.moveHold;
  }
  switch (done) {
    case 'look':
      return sample.lookPixels >= TIP_TIMING.lookPixels;
    case 'sprint':
      return sample.mode === 'foot' && sample.speed > TIP_TIMING.sprintSpeed;
    case 'enterCar':
      return sample.mode === 'drive';
    case 'map':
      return sample.mapOpen;
    case 'drive':
      return sample.mode === 'drive' && sample.speed > TIP_TIMING.driveSpeed;
    case 'talk':
      return sample.talking;
    case 'aim':
      return sample.mode === 'foot' && sample.aiming;
    case 'greet':
      return sample.greets > 0;
    case 'jobsApp':
      return sample.jobsApp > 0;
    case 'race':
      return sample.racesApp > 0 || sample.racing;
  }
}

/** v1 was one list per browser; v2 keeps one per profile (`shar.tips.v2.<profile>`). */
export const LEGACY_TIPS_KEY = 'shar.tips.v1';
const TIPS_KEY_PREFIX = 'shar.tips.v2.';

export function tipsStorageKey(profile: string): string {
  return TIPS_KEY_PREFIX + profile;
}

/** A stable local id for the profile: the guest, or a hash of the signed-in email (never the email itself). */
export function tipsProfileId(account: { readonly online: boolean; readonly email: string | null } | null): string {
  if (!account?.online) return 'guest';
  let h = 0x811c9dc5;
  for (const ch of account.email ?? '') h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193);
  return `u${(h >>> 0).toString(36)}`;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function parseDone(raw: string | null | undefined): Set<string> | null {
  if (!raw) return null;
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return null;
  return new Set(parsed.filter((id): id is string => typeof id === 'string'));
}

/**
 * Ids of the tips this profile has done; anything unreadable or corrupted reads as none. The first profile to load
 * after the per-profile change takes over the old per-browser list (then removed, so a second profile starts fresh).
 */
export function loadDoneTips(profile: string, storage: StorageLike | null = defaultStorage()): Set<string> {
  try {
    const own = parseDone(storage?.getItem(tipsStorageKey(profile)));
    if (own) return own;
    const legacy = parseDone(storage?.getItem(LEGACY_TIPS_KEY));
    if (!legacy) return new Set();
    saveDoneTips(profile, legacy, storage);
    storage?.removeItem(LEGACY_TIPS_KEY);
    return legacy;
  } catch {
    return new Set();
  }
}

/** Best effort: a full or blocked storage only means the tips may show again next visit. */
export function saveDoneTips(
  profile: string,
  done: ReadonlySet<string>,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(tipsStorageKey(profile), JSON.stringify(Array.from(done)));
  } catch {
    return;
  }
}

/** Fired on `window` after a replay so the mounted coach drops its in-memory done list too. */
export const TIPS_REPLAY_EVENT = 'shar:tips-replay';

/** Settings' "Replay tips": forgets this profile's done tips so the coach starts over. */
export function replayTips(profile: string, storage: StorageLike | null = defaultStorage()): void {
  saveDoneTips(profile, new Set(), storage);
  window.dispatchEvent(new Event(TIPS_REPLAY_EVENT));
}

/** Tips never show in Playwright probes (their screenshots stay clean) unless the front door is on. */
export function tipsDisabledByUrl(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.has('probe') && !params.has('front');
}
