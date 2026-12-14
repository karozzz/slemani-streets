import { NEW_FEATURE_SAVE, type FeatureSave } from '../../content/features';
import {
  CharacterSchema,
  NEW_PROGRESS,
  PROGRESS_LIMITS,
  salvageCharacter,
  type Character,
  type Checkpoint,
  type Progress,
} from '../../content/character';
import type { AccountNotice, AccountsState, ImportOffer } from './GameStore';
import {
  chooseSave,
  decidedFor,
  planImport,
  rememberDecision,
  summarize,
  type ImportChoice,
  type SaveSnapshot,
} from './guestImport';
import { salvageProgress } from './SaveMigrations';

/**
 * Accounts (ADR-027, ADR-032): Google sign-in + Cloudflare D1 through the `/api` server functions when the deployment
 * has them configured and the player signs in; otherwise (or until then) a guest profile in this browser.
 */
export interface AccountUser {
  readonly id: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly picture: string | null;
}

export interface AccountData {
  /** Null for the guest profile. */
  readonly user: AccountUser | null;
  readonly character: Character | null;
  readonly progress: Progress;
  /** Epoch ms of the last save, or null when unknown. */
  readonly savedAt: number | null;
}

export interface AccountBackend {
  readonly online: boolean;
  load(): Promise<AccountData>;
  saveCharacter(c: Character): Promise<void>;
  saveProgress(p: Progress, keepalive?: boolean): Promise<void>;
  logout(): Promise<void>;
  /** Online: deletes the account and every row of its data. Guest: erases this browser's profile. */
  deleteData(): Promise<void>;
  /** The stored profile was damaged and was read back from the last good copy (worth telling the player). */
  readonly restored?: boolean;
  /**
   * Synchronous last-chance copy in this browser (page hide): survives even when the request that follows never
   * lands, and the next start uploads it if it is newer than the account's.
   */
  stash?(p: Progress): void;
}

const JSON_HEADERS = { 'content-type': 'application/json', 'x-requested-with': 'shar' };

/** The sign-in session ended (expired, or signed out in another tab): the server refuses every save from now on. */
export class SessionEndedError extends Error {
  constructor(what: string) {
    super(`${what}: signed out (HTTP 401)`);
    this.name = 'SessionEndedError';
  }
}

/** This browser refused to store the save (storage full or blocked): it lives in memory until a write succeeds. */
export class StorageFullError extends Error {
  constructor(cause: unknown) {
    super('local save: storage full or blocked', { cause });
    this.name = 'StorageFullError';
  }
}

/**
 * Signed-in play keeps a copy of the last save in this browser (`pending` until the server confirmed it), so a
 * save that never reached the server (tab closed, offline, server down) is not lost. One account per browser at a
 * time; another account's copy is ignored.
 */
const MIRROR_KEY = 'shar.cloud.v1';
/** The losing side of a cloud/local disagreement, kept rather than dropped. */
const MIRROR_BACKUP_KEY = `${MIRROR_KEY}.bak`;

interface Mirror {
  readonly userId: string;
  readonly progress: Progress;
  readonly savedAt: number;
  readonly pending: boolean;
}

function readMirror(userId: string): Mirror | null {
  const text = readSlot(MIRROR_KEY);
  if (!text) return null;
  try {
    const data: unknown = JSON.parse(text);
    const m = data as Partial<Record<keyof Mirror, unknown>> | null;
    if (typeof m !== 'object' || m === null || m.userId !== userId) return null;
    if (typeof m.savedAt !== 'number' || !Number.isFinite(m.savedAt)) return null;
    return { userId, progress: salvageProgress(m.progress).progress, savedAt: m.savedAt, pending: m.pending === true };
  } catch {
    return null;
  }
}

function writeSlot(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function removeSlot(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was stored there.
  }
}

/**
 * Newest wins: a local copy the server never confirmed replaces the account's save only when it is newer; the side
 * that loses is returned as `kept` so the caller stores it instead of dropping it.
 * ponytail: client clock vs server clock; a skewed clock picks the wrong side, but the other is kept as backup.
 */
export function reconcileMirror(
  cloud: { progress: Progress; savedAt: number | null },
  mirror: Mirror | null,
): { winner: 'cloud' | 'local'; kept: { progress: Progress; savedAt: number | null } | null } {
  if (!mirror?.pending) return { winner: 'cloud', kept: null };
  const local = { progress: mirror.progress, savedAt: mirror.savedAt };
  if (JSON.stringify(mirror.progress) === JSON.stringify(cloud.progress)) return { winner: 'cloud', kept: null };
  return mirror.savedAt > (cloud.savedAt ?? 0) ? { winner: 'local', kept: cloud } : { winner: 'cloud', kept: local };
}

/** Abandon a save that hangs (cold start + a busy pool); the next autosave tries again. */
const SAVE_TIMEOUT_MS = 20_000;

class OnlineBackend implements AccountBackend {
  readonly online = true;

  constructor(private me: AccountData) {}

  private mirror(progress: Progress, pending: boolean): void {
    const userId = this.me.user?.id;
    if (!userId) return;
    // Best effort: the server is the real save here; a full browser only loses the safety copy.
    writeSlot(MIRROR_KEY, JSON.stringify({ userId, progress, savedAt: Date.now(), pending }));
  }

  stash(p: Progress): void {
    this.mirror(p, true);
  }

  load(): Promise<AccountData> {
    return Promise.resolve(this.me);
  }

  async saveCharacter(c: Character): Promise<void> {
    const res = await fetch('/api/character', {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify(c),
      credentials: 'same-origin',
      signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
    });
    if (res.status === 401) throw new SessionEndedError('save character');
    if (!res.ok) throw new Error(`save character: HTTP ${res.status}`);
    this.me = { ...this.me, character: c };
  }

  async saveProgress(p: Progress, keepalive = false): Promise<void> {
    this.mirror(p, true);
    const res = await fetch('/api/progress', {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify(p),
      credentials: 'same-origin',
      keepalive,
      ...(keepalive ? {} : { signal: AbortSignal.timeout(SAVE_TIMEOUT_MS) }),
    });
    if (res.status === 401) throw new SessionEndedError('save progress');
    if (!res.ok) throw new Error(`save progress: HTTP ${res.status}`);
    this.me = { ...this.me, progress: p, savedAt: Date.now() };
    this.mirror(p, false);
  }

  async logout(): Promise<void> {
    // An unconfirmed copy stays for the next sign-in to upload; a confirmed one is only a stale duplicate.
    if (this.me.user && !readMirror(this.me.user.id)?.pending) removeSlot(MIRROR_KEY);
    await fetch('/api/auth/logout', { method: 'POST', headers: JSON_HEADERS, body: '{}', credentials: 'same-origin' });
  }

  async deleteData(): Promise<void> {
    const res = await fetch('/api/account', { method: 'DELETE', headers: JSON_HEADERS, credentials: 'same-origin' });
    if (!res.ok) throw new Error(`delete account: HTTP ${res.status}`);
    removeSlot(MIRROR_KEY);
    removeSlot(MIRROR_BACKUP_KEY);
  }
}

const LOCAL_KEY = 'shar.profile.v1';
const BACKUP_KEY = `${LOCAL_KEY}.bak`;

interface StoredProfile {
  readonly character: Character | null;
  readonly progress: Progress;
  /** Nothing had to be dropped or altered to read it. */
  readonly clean: boolean;
  /** The saved cash was a real number (otherwise it reads as 0 and a backup's figure is the better one). */
  readonly cashValid: boolean;
  readonly savedAt: number | null;
}

function readSlot(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Reads one stored profile field by field; null when the text is not a JSON object at all. */
function parseProfile(text: string | null): StoredProfile | null {
  if (!text) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const { character: rawCharacter, progress: rawProgress } = data as { character?: unknown; progress?: unknown };
  const progress = salvageProgress(rawProgress);
  const character = rawCharacter === undefined || rawCharacter === null ? null : salvageCharacter(rawCharacter);
  const characterClean =
    rawCharacter === undefined || rawCharacter === null || CharacterSchema.safeParse(rawCharacter).success;
  const cash = (rawProgress as { cash?: unknown } | null | undefined)?.cash;
  const rawSavedAt = (data as { savedAt?: unknown }).savedAt;
  return {
    savedAt: typeof rawSavedAt === 'number' && Number.isFinite(rawSavedAt) && rawSavedAt > 0 ? rawSavedAt : null,
    character,
    progress: progress.progress,
    clean: !progress.repaired && characterClean,
    cashValid: typeof cash === 'number' && Number.isFinite(cash),
  };
}

/** Feature extras of the primary profile, else of the backup (never dropped by the merge). */
function extrasOf(primary: StoredProfile, backup: StoredProfile): { extras?: FeatureSave } {
  const extras = primary.progress.extras ?? backup.progress.extras;
  return extras ? { extras } : {};
}

/** Where an unfinished mission resumes: the primary's, else the backup's (a finished one is dropped on resume). */
function checkpointOf(primary: StoredProfile, backup: StoredProfile): { checkpoint?: Checkpoint } {
  const checkpoint = primary.progress.checkpoint ?? backup.progress.checkpoint;
  return checkpoint ? { checkpoint } : {};
}

/** A damaged primary profile read together with a sound backup: nothing the backup knows about is lost. */
function mergeWithBackup(primary: StoredProfile, backup: StoredProfile): StoredProfile {
  const completed = [...new Set([...primary.progress.completed, ...backup.progress.completed])].slice(
    0,
    PROGRESS_LIMITS.missions,
  );
  return {
    character: primary.character ?? backup.character,
    progress: {
      cash: primary.cashValid ? primary.progress.cash : backup.progress.cash,
      xp: Math.max(primary.progress.xp, backup.progress.xp),
      completed,
      playSeconds: Math.max(primary.progress.playSeconds ?? 0, backup.progress.playSeconds ?? 0),
      ...extrasOf(primary, backup),
      ...checkpointOf(primary, backup),
    },
    clean: false,
    cashValid: true,
    savedAt: primary.savedAt ?? backup.savedAt,
  };
}

/**
 * Local profile in localStorage (or memory only when `persist` is false / storage is blocked). A damaged profile is
 * salvaged field by field, and the last sound copy is kept in a backup slot that is read when the primary is
 * unreadable, so one bad value never wipes a player's progress.
 */
export class LocalBackend implements AccountBackend {
  readonly online = false;
  private memory: { character: Character | null; progress: Progress; savedAt: number | null };
  /** The exact text of the primary slot known to be sound (read cleanly or written by this session). */
  private lastGood: string | null = null;
  readonly restored: boolean = false;

  constructor(
    private readonly persist = true,
    initial: Character | null = null,
  ) {
    this.memory = { character: initial, progress: NEW_PROGRESS, savedAt: null };
    if (!persist) return;
    const primaryText = readSlot(LOCAL_KEY);
    const primary = parseProfile(primaryText);
    let chosen = primary;
    if (primary?.clean) {
      this.lastGood = primaryText;
    } else {
      const backup = parseProfile(readSlot(BACKUP_KEY));
      if (!primary) chosen = backup;
      else if (backup?.clean) chosen = mergeWithBackup(primary, backup);
      // A damaged or missing primary that a backup (or salvage) filled in; an empty browser is just a new player.
      this.restored = primaryText !== null || backup !== null;
    }
    if (chosen) {
      this.memory = { character: chosen.character ?? initial, progress: chosen.progress, savedAt: chosen.savedAt };
    }
  }

  load(): Promise<AccountData> {
    return Promise.resolve({ user: null, ...this.memory });
  }

  saveCharacter(c: Character): Promise<void> {
    this.memory = { ...this.memory, character: c, savedAt: Date.now() };
    return this.write();
  }

  saveProgress(p: Progress): Promise<void> {
    this.memory = { ...this.memory, progress: p, savedAt: Date.now() };
    return this.write();
  }

  logout(): Promise<void> {
    return Promise.resolve();
  }

  deleteData(): Promise<void> {
    this.memory = { character: null, progress: NEW_PROGRESS, savedAt: null };
    this.lastGood = null;
    if (this.persist) {
      try {
        localStorage.removeItem(LOCAL_KEY);
        localStorage.removeItem(BACKUP_KEY);
      } catch {
        // Storage blocked: there was nothing stored to erase.
      }
    }
    return Promise.resolve();
  }

  /**
   * Backup first, then the primary: each setItem is atomic, so at every moment one of the two slots holds a whole
   * sound save. When the primary does not fit, the backup's room goes to it (the newer save matters more); when even
   * that fails the save stays in memory and the caller is told (StorageFullError), never a crash.
   */
  private write(): Promise<void> {
    if (!this.persist) return Promise.resolve();
    const text = JSON.stringify(this.memory);
    if (this.lastGood !== null && this.lastGood !== text) writeSlot(BACKUP_KEY, this.lastGood);
    if (!writeSlot(LOCAL_KEY, text)) {
      removeSlot(BACKUP_KEY);
      try {
        localStorage.setItem(LOCAL_KEY, text);
      } catch (err) {
        return Promise.reject(new StorageFullError(err));
      }
    }
    this.lastGood = text;
    return Promise.resolve();
  }
}

const NOTICES: Readonly<Record<string, AccountNotice>> = {
  ok: 'signedIn',
  cancelled: 'cancelled',
  failed: 'failed',
  unavailable: 'unavailable',
  signedOut: 'signedOut',
  deleted: 'deleted',
  erased: 'erased',
};

/** Reads (and removes from the address bar) the `?auth=` message a sign-in redirect or a reload left behind. */
export function takeAuthNotice(): AccountNotice | null {
  const url = new URL(location.href);
  const value = url.searchParams.get('auth');
  if (value === null) return null;
  url.searchParams.delete('auth');
  try {
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  } catch {
    // Some embedded browsers refuse replaceState; the notice still shows.
  }
  return Object.hasOwn(NOTICES, value) ? (NOTICES[value] ?? null) : null;
}

const CONFIG_TIMEOUT_MS = 6000;

interface JsonReply {
  readonly status: number;
  readonly ok: boolean;
  /** The parsed body, or undefined when it was not JSON (an HTML fallback page, an empty body). */
  readonly body: unknown;
}

/** GET + JSON body within one timeout: a server that sends headers and then stalls the body cannot hang the start. */
async function fetchJson(url: string, ms: number): Promise<JsonReply> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { credentials: 'same-origin', signal: ctrl.signal });
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    return { status: res.status, ok: res.ok, body };
  } finally {
    clearTimeout(timer);
  }
}

function field(body: unknown, key: string): unknown {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)[key]
    : undefined;
}

/** Is sign-in available? `none` when the deployment has no accounts (or no `/api` at all). */
async function probeAccounts(): Promise<AccountsState> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  try {
    const cfg = await fetchJson('/api/auth/config', CONFIG_TIMEOUT_MS);
    if (!cfg.ok) return cfg.status >= 500 ? 'error' : 'none';
    return field(cfg.body, 'enabled') === true ? 'ready' : 'none';
  } catch {
    return 'error';
  }
}

function parseSavedAt(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/** Only Google-hosted https profile photos are shown (the server stores nothing else either). */
export function safePictureUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1000) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const google = host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com');
    return url.protocol === 'https:' && google && !url.username && !url.password && !url.port ? url.href : null;
  } catch {
    return null;
  }
}

/** Reads the signed-in account; null when nobody is signed in; throws when the server can't be reached. */
async function fetchMe(): Promise<AccountData | null> {
  const me = await fetchJson('/api/me', CONFIG_TIMEOUT_MS);
  if (me.status === 401) return null;
  if (!me.ok) throw new Error(`me: HTTP ${me.status}`);
  const user = field(me.body, 'user');
  const id = str(field(user, 'id'));
  if (!id) throw new Error('me: no user id');
  return {
    user: {
      id,
      email: str(field(user, 'email')),
      name: str(field(user, 'name')),
      picture: safePictureUrl(field(user, 'picture')),
    },
    character: salvageCharacter(field(me.body, 'character')),
    progress: salvageProgress(field(me.body, 'progress')).progress,
    savedAt: parseSavedAt(field(me.body, 'savedAt')),
  };
}

/**
 * Applies `reconcileMirror` at sign-in, storing the losing side in the backup slot. Returns the newer local progress
 * to play and upload, or null when the account's save is current.
 */
function reconcileCloud(me: AccountData, userId: string): Progress | null {
  const mirror = readMirror(userId);
  const { winner, kept } = reconcileMirror(me, mirror);
  if (kept) writeSlot(MIRROR_BACKUP_KEY, JSON.stringify({ userId, ...kept }));
  if (winner === 'local' && mirror) return mirror.progress;
  // The account's save is current: the copy stops being pending so it is never uploaded over newer progress.
  const savedAt = me.savedAt ?? Date.now();
  writeSlot(MIRROR_KEY, JSON.stringify({ userId, progress: me.progress, savedAt, pending: false }));
  return null;
}

/** Uploads the newer local copy `reconcileCloud` picked, so it is confirmed now rather than at the next sign-in. */
async function uploadNewerLocal(
  backend: OnlineBackend,
  progress: Progress,
  notice: AccountNotice | null,
): Promise<AccountNotice> {
  try {
    await backend.saveProgress(progress);
  } catch (err) {
    // Still pending in this browser: the next start tries again; this session plays the newer save meanwhile.
    console.warn('newer local save not uploaded yet', err);
  }
  return notice ?? 'newerLocal';
}

export interface SessionResult {
  readonly backend: AccountBackend;
  readonly accounts: AccountsState;
  readonly notice: AccountNotice | null;
}

let pendingImport: ((choice: ImportChoice) => void) | null = null;

/** The player's answer to the import offer (`importOffer` in the store). */
export function resolveImport(choice: ImportChoice): void {
  const done = pendingImport;
  pendingImport = null;
  done?.(choice);
}

/**
 * Decides how this session plays: signed in when `/api` has accounts and a session cookie, otherwise the guest
 * profile. Anything unexpected (no `/api` on a static preview, offline, server errors) falls back to the guest
 * profile with a gentle notice, so the game always starts. On a first sign-in with guest progress in this
 * browser, `onImportOffer` shows the choice and the returned promise waits for `resolveImport`.
 */
export async function resolveSession(opts: {
  readonly local: AccountBackend;
  readonly notice: AccountNotice | null;
  readonly onImportOffer: (offer: ImportOffer) => void;
}): Promise<SessionResult> {
  const accounts = await probeAccounts();
  const guest = { backend: opts.local, notice: opts.notice ?? (opts.local.restored ? 'restored' : null) };
  if (accounts === 'offline') return { ...guest, accounts, notice: guest.notice ?? 'offline' };
  if (accounts === 'error') return { ...guest, accounts, notice: guest.notice ?? 'cloudDown' };
  if (accounts === 'none') return { ...guest, accounts };
  let me: AccountData | null;
  try {
    me = await fetchMe();
  } catch {
    return { ...guest, accounts: 'error', notice: guest.notice ?? 'cloudDown' };
  }
  if (!me?.user) return { ...guest, accounts };
  const user = me.user;
  const uploadPending = reconcileCloud(me, user.id);
  if (uploadPending) me = { ...me, progress: uploadPending };
  const local = await opts.local.load();
  const guestSave: SaveSnapshot = { character: local.character, progress: local.progress, savedAt: local.savedAt };
  const cloudSave: SaveSnapshot = { character: me.character, progress: me.progress, savedAt: me.savedAt };
  const plan = planImport(guestSave, cloudSave, decidedFor(user.id));
  if (plan === 'none') {
    const backend = new OnlineBackend(me);
    if (!uploadPending) return { backend, accounts, notice: opts.notice };
    return { backend, accounts, notice: await uploadNewerLocal(backend, me.progress, opts.notice) };
  }
  const choice = await new Promise<ImportChoice>((resolve) => {
    pendingImport = resolve;
    opts.onImportOffer({
      kind: plan,
      guest: summarize(guestSave),
      cloud: plan === 'conflict' ? summarize(cloudSave) : null,
    });
  });
  const kept = chooseSave(choice, guestSave, cloudSave);
  const backend = new OnlineBackend({
    ...me,
    character: kept.character,
    progress: kept.progress,
    savedAt: kept.savedAt,
  });
  if (choice === 'cloud') {
    rememberDecision(user.id, guestSave);
    if (!uploadPending) return { backend, accounts, notice: opts.notice };
    return { backend, accounts, notice: await uploadNewerLocal(backend, kept.progress, opts.notice) };
  }
  // The guest upload replaces the newer unsent copy in the mirror slot: keep that copy first, or a failed upload
  // would leave nothing of it.
  const newer = uploadPending ? readMirror(user.id) : null;
  if (newer)
    writeSlot(MIRROR_BACKUP_KEY, JSON.stringify({ userId: user.id, progress: newer.progress, savedAt: newer.savedAt }));
  try {
    if (kept.character) await backend.saveCharacter(kept.character);
    // The guest save replaces the account's whole save, extras included (an empty block if it has none).
    await backend.saveProgress({ ...kept.progress, extras: kept.progress.extras ?? NEW_FEATURE_SAVE });
  } catch {
    // Not remembered: the account may hold only part of the guest save, so the choice is offered again next time.
    // The guest save stays in this browser and this session plays it; autosave keeps retrying the progress.
    return { backend, accounts, notice: 'cloudDown' };
  }
  rememberDecision(user.id, guestSave);
  return { backend, accounts, notice: 'imported' };
}

export type SignInOutcome = 'offline' | 'unavailable' | 'redirecting';

/**
 * A second click while the first is still checking or leaving would start a second OAuth flow whose state cookie
 * replaces the first one's, failing whichever callback arrives with the other state. Clicks within this window share
 * the first attempt; after it (the player came back with the browser's Back button) a new attempt starts.
 */
const LOGIN_DEBOUNCE_MS = 10_000;
let loginStarted: { readonly at: number; readonly outcome: Promise<SignInOutcome> } | null = null;

/**
 * Google sign-in: checks that accounts can be reached first (navigating to a dead `/api` would strand the player
 * on an error page), then leaves for the server, which redirects to Google and back to `/?auth=…`.
 */
export function beginGoogleLogin(): Promise<SignInOutcome> {
  const now = Date.now();
  if (loginStarted !== null && now - loginStarted.at < LOGIN_DEBOUNCE_MS) return loginStarted.outcome;
  const outcome = startGoogleLogin();
  const started = { at: now, outcome };
  loginStarted = started;
  void outcome.then((result) => {
    if (result !== 'redirecting') {
      if (loginStarted === started) loginStarted = null;
    } else if (typeof window !== 'undefined') {
      // Restored from the back-forward cache (Back from Google): the old attempt is over, allow a new one at once.
      window.addEventListener(
        'pageshow',
        (event) => {
          if (event.persisted && loginStarted === started) loginStarted = null;
        },
        { once: true },
      );
    }
  });
  return outcome;
}

async function startGoogleLogin(): Promise<SignInOutcome> {
  const state = await probeAccounts();
  if (state === 'offline') return 'offline';
  if (state !== 'ready') return 'unavailable';
  location.assign('/api/auth/google');
  return 'redirecting';
}
