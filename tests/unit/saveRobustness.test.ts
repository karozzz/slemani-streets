import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CharacterSchema, DEFAULT_CHARACTER, ProgressSchema, type Progress } from '../../src/content/character';
import { jobSliceOf, NEW_JOB_SLICE } from '../../src/content/progression';
import { LocalBackend, reconcileMirror, resolveSession, StorageFullError } from '../../src/game/state/Account';
import { DEFAULT_SETTINGS, parseSettings } from '../../src/game/state/Settings';

const KEY = 'shar.profile.v1';
const BAK = 'shar.profile.v1.bak';
const MIRROR = 'shar.cloud.v1';
const MIRROR_BAK = 'shar.cloud.v1.bak';

/** localStorage with a size limit (characters of keys + values), throwing like a full browser. */
class LimitedStorage {
  readonly items = new Map<string, string>();
  constructor(private readonly limit = Infinity) {}
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    let used = key.length + value.length;
    for (const [k, v] of this.items) if (k !== key) used += k.length + v.length;
    if (used > this.limit) throw new DOMException('full', 'QuotaExceededError');
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

let store: LimitedStorage;
beforeEach(() => {
  store = new LimitedStorage();
  vi.stubGlobal('localStorage', store);
});
afterEach(() => vi.unstubAllGlobals());

const PROGRESS: Progress = { cash: 9000, xp: 1200, completed: ['ch1_homecoming'] };

describe('migration chain: every save shape ever written loads as the current one', () => {
  const oldCharacter: Record<string, unknown> = { ...DEFAULT_CHARACTER, name: 'Hemin' };
  delete oldCharacter.beard;
  delete oldCharacter.build;
  const v0 = { character: oldCharacter, progress: { cash: 700, xp: 40, completed: ['welcome_home'] } };
  const v1 = { ...v0, progress: { ...v0.progress, playSeconds: 300 } };
  const v2 = { ...v1, progress: { ...v1.progress, checkpoint: { mission: 'welcome_home', step: 2 } } };
  const v3 = { ...v2, progress: { ...v2.progress, extras: { stats: { d_streak: 1 }, milestones: [], found: [] } } };
  const jobs = { streak: 3, day: 20400, done: 2 };
  const v4 = {
    ...v3,
    character: { ...oldCharacter, beard: true, build: 2 },
    progress: { ...v3.progress, extras: { ...v3.progress.extras, slices: { jobs } } },
    savedAt: 1_700_000_000_000,
  };

  it.each([
    ['v0 (first build)', v0],
    ['v1 (+play time)', v1],
    ['v2 (+checkpoint)', v2],
    ['v3 (+feature extras)', v3],
    ['v4 (+jobs slice, beard, build, savedAt)', v4],
  ])('%s', async (_name, save) => {
    store.setItem(KEY, JSON.stringify(save));
    const local = new LocalBackend();
    expect(local.restored).toBe(false);
    const data = await local.load();
    expect(ProgressSchema.safeParse(data.progress).success).toBe(true);
    expect(CharacterSchema.safeParse(data.character).success).toBe(true);
    expect(data.character?.name).toBe('Hemin');
    expect(data.progress.completed).toEqual(['ch1_homecoming']);
    if (data.progress.checkpoint) expect(data.progress.checkpoint.mission).toBe('ch1_homecoming');
    const isV4 = save === v4;
    expect(data.character?.beard).toBe(isV4);
    expect(data.character?.build).toBe(isV4 ? 2 : 1);
    expect(jobSliceOf(data.progress.extras?.slices?.jobs)).toEqual(isV4 ? jobs : NEW_JOB_SLICE);
    expect(data.savedAt).toBe(isV4 ? v4.savedAt : null);
  });

  it('settings v1 → v2 → v3 end at the current shape with new keys defaulted', () => {
    const v1s = { quality: 'low', showStats: true };
    const v2s = { ...v1s, v: 2, debug: false, keys: { jump: 'KeyJ' } };
    const v3s = { ...v2s, v: 3, keys: { jump: 'KeyJ' } };
    expect(parseSettings(v1s)).toEqual({ ...DEFAULT_SETTINGS, quality: 'low', showStats: true, debug: true });
    // Rebinding arrived in v3: anything a v2 save held under `keys` is dropped.
    expect(parseSettings(v2s)).toEqual({ ...DEFAULT_SETTINGS, quality: 'low', showStats: true });
    const current = parseSettings(v3s);
    expect(Object.keys(current).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
    expect(current.quality).toBe('low');
  });
});

describe('corrupted save recovery', () => {
  it('flags a profile read back from the backup, and a new browser not at all', async () => {
    expect(new LocalBackend().restored).toBe(false);
    store.setItem(BAK, JSON.stringify({ character: DEFAULT_CHARACTER, progress: PROGRESS }));
    store.setItem(KEY, '{"character":');
    const local = new LocalBackend();
    expect(local.restored).toBe(true);
    expect((await local.load()).progress).toEqual(PROGRESS);
  });

  it('tells the player through the session notice', async () => {
    store.setItem(BAK, JSON.stringify({ character: DEFAULT_CHARACTER, progress: PROGRESS }));
    vi.stubGlobal('navigator', { onLine: false });
    const session = await resolveSession({ local: new LocalBackend(), notice: null, onImportOffer: vi.fn() });
    expect(session.notice).toBe('restored');
  });
});

describe('storage full', () => {
  it('gives the backup slot to a primary that would not fit otherwise', async () => {
    const local = new LocalBackend();
    await local.saveProgress(PROGRESS);
    const size = (store.getItem(KEY) ?? '').length + KEY.length;
    vi.stubGlobal('localStorage', (store = Object.assign(new LimitedStorage(size + 40), { items: store.items })));
    await local.saveProgress({ ...PROGRESS, cash: 9001 });
    expect(JSON.parse(store.getItem(KEY) ?? '{}').progress.cash).toBe(9001);
    expect(store.getItem(BAK)).toBeNull();
  });

  it('rejects with StorageFullError and keeps the save in memory, no throw', async () => {
    vi.stubGlobal('localStorage', new LimitedStorage(10));
    const local = new LocalBackend();
    await expect(local.saveProgress(PROGRESS)).rejects.toBeInstanceOf(StorageFullError);
    expect((await local.load()).progress).toEqual(PROGRESS);
  });
});

describe('cloud vs local: newest wins, the other is kept', () => {
  const cloud = { progress: PROGRESS, savedAt: 1000 };
  const newer = { ...PROGRESS, cash: 12_000 };

  it('keeps the cloud when the local copy was confirmed or is older', () => {
    expect(reconcileMirror(cloud, null)).toEqual({ winner: 'cloud', kept: null });
    const base = { userId: 'u1', progress: newer };
    expect(reconcileMirror(cloud, { ...base, savedAt: 2000, pending: false }).winner).toBe('cloud');
    expect(reconcileMirror(cloud, { ...base, savedAt: 500, pending: true })).toEqual({
      winner: 'cloud',
      kept: { progress: newer, savedAt: 500 },
    });
  });

  it('takes a newer unconfirmed local copy and keeps the cloud one', () => {
    expect(reconcileMirror(cloud, { userId: 'u1', progress: newer, savedAt: 2000, pending: true })).toEqual({
      winner: 'local',
      kept: cloud,
    });
  });

  it('at sign-in plays and uploads the newer local copy, backing up the cloud save', async () => {
    store.setItem(MIRROR, JSON.stringify({ userId: 'u1', progress: newer, savedAt: Date.now(), pending: true }));
    const puts: unknown[] = [];
    vi.stubGlobal('location', { search: '' });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if (url === '/api/auth/config') return Promise.resolve(Response.json({ enabled: true }));
        if (url === '/api/progress') {
          puts.push(JSON.parse(String(init?.body)));
          return Promise.resolve(Response.json({}));
        }
        return Promise.resolve(
          Response.json({
            user: { id: 'u1' },
            character: DEFAULT_CHARACTER,
            progress: PROGRESS,
            savedAt: '2020-01-01',
          }),
        );
      }),
    );
    const session = await resolveSession({ local: new LocalBackend(false), notice: null, onImportOffer: vi.fn() });
    expect(session.notice).toBe('newerLocal');
    expect((await session.backend.load()).progress).toEqual(newer);
    expect(puts).toEqual([newer]);
    expect(JSON.parse(store.getItem(MIRROR) ?? '{}').pending).toBe(false);
    expect(JSON.parse(store.getItem(MIRROR_BAK) ?? '{}').progress).toEqual(PROGRESS);
  });

  it('stash leaves a pending copy for the next start when the page closes', async () => {
    vi.stubGlobal('location', { search: '' });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          url === '/api/auth/config'
            ? Response.json({ enabled: true })
            : Response.json({ user: { id: 'u1' }, character: DEFAULT_CHARACTER, progress: PROGRESS }),
        ),
      ),
    );
    const session = await resolveSession({ local: new LocalBackend(false), notice: null, onImportOffer: vi.fn() });
    session.backend.stash?.(newer);
    expect(JSON.parse(store.getItem(MIRROR) ?? '{}')).toMatchObject({ userId: 'u1', progress: newer, pending: true });
  });
});
