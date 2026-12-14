import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CharacterSchema,
  DEFAULT_CHARACTER,
  NEW_PROGRESS,
  PROGRESS_LIMITS,
  ProgressSchema,
  salvageCharacter,
} from '../../src/content/character';
import { LocalBackend, resolveSession, StorageFullError } from '../../src/game/state/Account';
import { salvageProgress } from '../../src/game/state/SaveMigrations';

const KEY = 'shar.profile.v1';
const BAK = 'shar.profile.v1.bak';

class MemoryStorage {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

class ThrowingStorage {
  getItem(): string | null {
    throw new Error('storage blocked');
  }
  setItem(): void {
    throw new Error('storage blocked');
  }
}

let store: MemoryStorage;

beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal('localStorage', store);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const GOOD_PROGRESS = { cash: 48250, xp: 3200, completed: ['ch1_homecoming', 'ch2_collectors'] };

async function loaded(backend: LocalBackend) {
  return backend.load();
}

describe('salvageProgress', () => {
  it('keeps a valid checkpoint and drops an invalid one, marking the save repaired', () => {
    const good = salvageProgress({ ...GOOD_PROGRESS, checkpoint: { mission: 'ch3_x', step: 2 } });
    expect(good.progress.checkpoint).toEqual({ mission: 'ch3_x', step: 2 });
    expect(good.repaired).toBe(false);
    for (const bad of [{ mission: 'Bad Id', step: 1 }, { mission: 'ok', step: 65 }, { mission: 'ok', step: -1 }, 'x']) {
      const r = salvageProgress({ ...GOOD_PROGRESS, checkpoint: bad });
      expect(r.progress).not.toHaveProperty('checkpoint');
      expect(r.repaired).toBe(true);
    }
  });

  it('drops only the bad completed id', () => {
    const { progress, repaired } = salvageProgress({
      ...GOOD_PROGRESS,
      completed: [...GOOD_PROGRESS.completed, 'Side-Job'],
    });
    expect(progress).toEqual(GOOD_PROGRESS);
    expect(repaired).toBe(true);
  });

  it('clamps and rounds numbers, defaults non-numbers to zero', () => {
    expect(salvageProgress({ cash: -5, xp: 1e12, completed: [] }).progress).toEqual({
      cash: 0,
      xp: PROGRESS_LIMITS.xp,
      completed: [],
    });
    expect(salvageProgress({ cash: 10.6, xp: 'abc', completed: [] }).progress).toEqual({
      cash: 11,
      xp: 0,
      completed: [],
    });
    expect(salvageProgress({ cash: 1e15, xp: Number.NaN }).progress.cash).toBe(PROGRESS_LIMITS.cash);
    expect(salvageProgress({ cash: '120', xp: 4, completed: [] }).progress.cash).toBe(120);
  });

  it('dedupes, caps the list, ignores non-strings and long ids', () => {
    const many = Array.from({ length: PROGRESS_LIMITS.missions + 20 }, (_, i) => `m_${i}`);
    const { progress } = salvageProgress({ cash: 1, xp: 1, completed: ['a', 'a', 7, null, 'x'.repeat(65), ...many] });
    expect(progress.completed).toHaveLength(PROGRESS_LIMITS.missions);
    expect(progress.completed[0]).toBe('a');
    expect(progress.completed.filter((id) => id === 'a')).toHaveLength(1);
  });

  it('treats an absent object as a new game and a clean one as unrepaired', () => {
    expect(salvageProgress(undefined)).toEqual({ progress: NEW_PROGRESS, repaired: false });
    expect(salvageProgress(null).progress).toEqual(NEW_PROGRESS);
    expect(salvageProgress('junk')).toEqual({ progress: NEW_PROGRESS, repaired: true });
    expect(salvageProgress(GOOD_PROGRESS).repaired).toBe(false);
  });

  it('migrates legacy ids and always passes the schema', () => {
    const { progress } = salvageProgress({ cash: 1, xp: 1, completed: ['welcome_home'] });
    expect(progress.completed).toEqual(['ch1_homecoming']);
    for (const raw of [{}, { cash: [] }, { completed: 'x' }, { cash: {}, xp: null, completed: [1, 2] }]) {
      expect(ProgressSchema.safeParse(salvageProgress(raw).progress).success).toBe(true);
    }
  });
});

describe('salvageCharacter', () => {
  it('defaults only the broken field', () => {
    const mine = { ...DEFAULT_CHARACTER, name: 'Shilan', outfit: 'f_modern', skin: 4, hair: 'long', moustache: true };
    const out = salvageCharacter({ ...mine, outfit: 'f_renamed_outfit' });
    expect(out).toEqual({ ...mine, outfit: DEFAULT_CHARACTER.outfit });
  });

  it('defaults an out-of-range palette index and fills missing fields', () => {
    const out = salvageCharacter({ name: 'Dilan', skin: 99, top: 3 });
    expect(out).toEqual({ ...DEFAULT_CHARACTER, name: 'Dilan', top: 3 });
  });

  it('returns null when there is no character yet', () => {
    expect(salvageCharacter(undefined)).toBeNull();
    expect(salvageCharacter(null)).toBeNull();
    expect(salvageCharacter('Karwan')).toBeNull();
    expect(salvageCharacter([])).toBeNull();
    expect(salvageCharacter({})).toBeNull();
    expect(salvageCharacter({ unrelated: true })).toBeNull();
  });

  it('migrates a save from before beards and builds: still clean, moustache kept, no beard, average build', () => {
    const old: Record<string, unknown> = { ...DEFAULT_CHARACTER, name: 'Hemin', moustache: true };
    delete old.beard;
    delete old.build;
    expect(CharacterSchema.safeParse(old).success).toBe(true);
    expect(salvageCharacter(old)).toEqual({ ...old, beard: false, build: 1 });
    // The two new fields alone are no character.
    expect(salvageCharacter({ beard: true, build: 2 })).not.toBeNull();
    expect(salvageCharacter({ beard: undefined })).toBeNull();
  });

  it('keeps a sound character untouched', () => {
    expect(salvageCharacter(DEFAULT_CHARACTER)).toEqual(DEFAULT_CHARACTER);
  });
});

describe('local profile storage', () => {
  it('keeps cash, xp and valid chapters when one completed id is bad', async () => {
    const character = { ...DEFAULT_CHARACTER, name: 'Shilan' };
    store.setItem(
      KEY,
      JSON.stringify({
        character,
        progress: { ...GOOD_PROGRESS, completed: [...GOOD_PROGRESS.completed, 'Side-Job'] },
      }),
    );
    const data = await loaded(new LocalBackend());
    expect(data.progress).toEqual(GOOD_PROGRESS);
    expect(data.character?.name).toBe('Shilan');
  });

  it('clamps out-of-range cash instead of discarding the save', async () => {
    store.setItem(KEY, JSON.stringify({ character: null, progress: { ...GOOD_PROGRESS, cash: 9e15 } }));
    const data = await loaded(new LocalBackend());
    expect(data.progress.cash).toBe(PROGRESS_LIMITS.cash);
    expect(data.progress.completed).toEqual(GOOD_PROGRESS.completed);
  });

  it('keeps a character whose outfit id is unknown, defaulting only the outfit', async () => {
    const character = { ...DEFAULT_CHARACTER, name: 'Aram', skin: 3, top: 7, outfit: 'm_gone' };
    store.setItem(KEY, JSON.stringify({ character, progress: GOOD_PROGRESS }));
    const data = await loaded(new LocalBackend());
    expect(data.character).toEqual({ ...DEFAULT_CHARACTER, name: 'Aram', skin: 3, top: 7 });
  });

  it('opens the creator (null character) for a new player', async () => {
    const data = await loaded(new LocalBackend());
    expect(data.character).toBeNull();
    expect(data.progress).toEqual(NEW_PROGRESS);
  });

  it('restores from the backup when the primary is truncated JSON', async () => {
    const good = JSON.stringify({ character: DEFAULT_CHARACTER, progress: GOOD_PROGRESS });
    store.setItem(BAK, good);
    store.setItem(KEY, good.slice(0, good.length - 20));
    const data = await loaded(new LocalBackend());
    expect(data.progress).toEqual(GOOD_PROGRESS);
    expect(data.character).toEqual(DEFAULT_CHARACTER);
  });

  it('restores from the backup when the primary is missing', async () => {
    store.setItem(BAK, JSON.stringify({ character: DEFAULT_CHARACTER, progress: GOOD_PROGRESS }));
    expect((await loaded(new LocalBackend())).progress).toEqual(GOOD_PROGRESS);
  });

  it('does not overwrite the backup with a corrupt primary', async () => {
    const good = JSON.stringify({ character: DEFAULT_CHARACTER, progress: GOOD_PROGRESS });
    store.setItem(BAK, good);
    store.setItem(KEY, '{"character":');
    const backend = new LocalBackend();
    await backend.saveProgress({ ...GOOD_PROGRESS, cash: 50000 });
    expect(store.getItem(BAK)).toBe(good);
    expect(JSON.parse(store.getItem(KEY) ?? '{}').progress.cash).toBe(50000);
  });

  it('does not copy a repaired primary over the backup either', async () => {
    const good = JSON.stringify({ character: DEFAULT_CHARACTER, progress: GOOD_PROGRESS });
    store.setItem(BAK, good);
    store.setItem(
      KEY,
      JSON.stringify({ character: DEFAULT_CHARACTER, progress: { ...GOOD_PROGRESS, completed: ['Bad Id'] } }),
    );
    const backend = new LocalBackend();
    await backend.saveProgress({ ...GOOD_PROGRESS, cash: 1 });
    expect(store.getItem(BAK)).toBe(good);
  });

  it('merges what a sound backup knows into a damaged primary', async () => {
    store.setItem(BAK, JSON.stringify({ character: DEFAULT_CHARACTER, progress: GOOD_PROGRESS }));
    store.setItem(
      KEY,
      JSON.stringify({ character: 'oops', progress: { cash: 'x', xp: 10, completed: ['ch1_homecoming'] } }),
    );
    const data = await loaded(new LocalBackend());
    expect(data.character).toEqual(DEFAULT_CHARACTER);
    expect(data.progress).toMatchObject(GOOD_PROGRESS);
  });

  it('copies the previous sound value to the backup before overwriting', async () => {
    const first = JSON.stringify({ character: DEFAULT_CHARACTER, progress: GOOD_PROGRESS });
    store.setItem(KEY, first);
    const backend = new LocalBackend();
    await backend.saveProgress({ ...GOOD_PROGRESS, cash: 60000 });
    expect(store.getItem(BAK)).toBe(first);
    await backend.saveProgress({ ...GOOD_PROGRESS, cash: 70000 });
    expect(JSON.parse(store.getItem(BAK) ?? '{}').progress.cash).toBe(60000);
    expect(JSON.parse(store.getItem(KEY) ?? '{}').progress.cash).toBe(70000);
  });

  it('writes a valid character through to storage', async () => {
    const backend = new LocalBackend();
    await backend.saveCharacter(DEFAULT_CHARACTER);
    expect(CharacterSchema.safeParse(JSON.parse(store.getItem(KEY) ?? '{}').character).success).toBe(true);
  });

  it('falls back to memory when storage throws', async () => {
    vi.stubGlobal('localStorage', new ThrowingStorage());
    const backend = new LocalBackend(true, DEFAULT_CHARACTER);
    await expect(backend.saveProgress(GOOD_PROGRESS)).rejects.toBeInstanceOf(StorageFullError);
    const data = await backend.load();
    expect(data.progress).toEqual(GOOD_PROGRESS);
    expect(data.character).toEqual(DEFAULT_CHARACTER);
  });

  it('never touches storage when persistence is off', async () => {
    const backend = new LocalBackend(false);
    await backend.saveProgress(GOOD_PROGRESS);
    expect(store.items.size).toBe(0);
  });
});

describe('online session start', () => {
  it('salvages a save with a bad field instead of starting over', async () => {
    const character = { ...DEFAULT_CHARACTER, outfit: 'gone' };
    vi.stubGlobal('location', { search: '' });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (url === '/api/auth/config') return Promise.resolve(Response.json({ enabled: true }));
        return Promise.resolve(
          Response.json({
            user: { id: 'u1', email: 'a@b.c' },
            character,
            progress: { ...GOOD_PROGRESS, completed: ['ch1_homecoming', 'Bad-Id'] },
          }),
        );
      }),
    );
    const session = await resolveSession({ local: new LocalBackend(false), notice: null, onImportOffer: vi.fn() });
    expect(session.accounts).toBe('ready');
    expect(session.backend.online).toBe(true);
    const data = await session.backend.load();
    expect(data.user?.email).toBe('a@b.c');
    expect(data.character).toEqual(DEFAULT_CHARACTER);
    expect(data.progress).toEqual({ ...GOOD_PROGRESS, completed: ['ch1_homecoming'] });
  });
});

describe('local backend bookkeeping', () => {
  it('stores savedAt on every save and reads it back', async () => {
    const backend = new LocalBackend();
    expect((await backend.load()).savedAt).toBeNull();
    await backend.saveProgress(GOOD_PROGRESS);
    const saved = (await backend.load()).savedAt;
    expect(saved).toBeGreaterThan(0);
    expect((await loaded(new LocalBackend())).savedAt).toBe(saved);
  });

  it('deleteData erases the profile and its backup', async () => {
    const backend = new LocalBackend();
    await backend.saveCharacter(DEFAULT_CHARACTER);
    await backend.saveProgress(GOOD_PROGRESS);
    await backend.saveProgress({ ...GOOD_PROGRESS, cash: 5 });
    await backend.deleteData();
    expect(store.getItem(KEY)).toBeNull();
    expect(store.getItem(BAK)).toBeNull();
    const data = await backend.load();
    expect(data.character).toBeNull();
    expect(data.progress).toEqual(NEW_PROGRESS);
  });
});
