import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHARACTER, NEW_PROGRESS } from '../../src/content/character';
import { STORY_CHAPTERS } from '../../src/content/missions';
import {
  chooseSave,
  decidedFor,
  fingerprint,
  hasProgress,
  nextChapterOf,
  planImport,
  rememberDecision,
  summarize,
  type SaveSnapshot,
} from '../../src/game/state/guestImport';
import { levelForXp } from '../../src/game/state/PlayerProgress';

const EMPTY: SaveSnapshot = { character: null, progress: NEW_PROGRESS, savedAt: null };
const PLAYED: SaveSnapshot = {
  character: DEFAULT_CHARACTER,
  progress: { cash: 4200, xp: 900, completed: ['ch1_homecoming'], playSeconds: 3700 },
  savedAt: 1_700_000_000_000,
};
const OTHER: SaveSnapshot = {
  character: DEFAULT_CHARACTER,
  progress: { cash: 9000, xp: 2500, completed: ['ch1_homecoming', 'ch2_collectors'], playSeconds: 9000 },
  savedAt: 1_700_100_000_000,
};

describe('hasProgress', () => {
  it('is false for a brand-new profile', () => {
    expect(hasProgress(EMPTY)).toBe(false);
  });
  it('is true for a character, xp, finished jobs, changed cash or real play time', () => {
    expect(hasProgress({ ...EMPTY, character: DEFAULT_CHARACTER })).toBe(true);
    expect(hasProgress({ ...EMPTY, progress: { ...NEW_PROGRESS, xp: 1 } })).toBe(true);
    expect(hasProgress({ ...EMPTY, progress: { ...NEW_PROGRESS, completed: ['ch1_homecoming'] } })).toBe(true);
    expect(hasProgress({ ...EMPTY, progress: { ...NEW_PROGRESS, cash: NEW_PROGRESS.cash + 1 } })).toBe(true);
    expect(hasProgress({ ...EMPTY, progress: { ...NEW_PROGRESS, playSeconds: 61 } })).toBe(true);
  });
  it('ignores a moment of play', () => {
    expect(hasProgress({ ...EMPTY, progress: { ...NEW_PROGRESS, playSeconds: 60 } })).toBe(false);
  });
});

describe('planImport', () => {
  it('does nothing when the guest save is empty', () => {
    expect(planImport(EMPTY, PLAYED, null)).toBe('none');
    expect(planImport(EMPTY, EMPTY, null)).toBe('none');
  });
  it('offers when the account is empty', () => {
    expect(planImport(PLAYED, EMPTY, null)).toBe('offer');
  });
  it('asks which to keep when both have progress', () => {
    expect(planImport(PLAYED, OTHER, null)).toBe('conflict');
  });
  it('does nothing when the player already decided about this exact guest save', () => {
    expect(planImport(PLAYED, OTHER, fingerprint(PLAYED))).toBe('none');
  });
  it('asks again once the guest save has changed since the decision', () => {
    expect(planImport(OTHER, PLAYED, fingerprint(PLAYED))).toBe('conflict');
  });
  it('does nothing when the account already holds the same save', () => {
    expect(planImport(PLAYED, { ...PLAYED, savedAt: 5 }, null)).toBe('none');
  });
});

describe('chooseSave', () => {
  it('keeps one save whole', () => {
    expect(chooseSave('guest', PLAYED, OTHER)).toBe(PLAYED);
    expect(chooseSave('cloud', PLAYED, OTHER)).toBe(OTHER);
  });
});

describe('summaries', () => {
  it('finds the next unfinished chapter', () => {
    const first = STORY_CHAPTERS[0];
    expect(first?.chapter).toBeDefined();
    expect(nextChapterOf([])?.chapter).toBe(first?.chapter);
    const next = nextChapterOf(['ch1_homecoming']);
    expect(next?.chapter).toBeGreaterThan(first?.chapter ?? 0);
    expect(next?.titleKey).toMatch(/^mission\./);
  });
  it('reports a finished story as null', () => {
    expect(nextChapterOf(STORY_CHAPTERS.map((m) => m.id))).toBeNull();
  });
  it('summarizes a save for the cards', () => {
    const s = summarize(PLAYED);
    expect(s.characterName).toBe(DEFAULT_CHARACTER.name);
    expect(s.level).toBe(levelForXp(900));
    expect(s.cash).toBe(4200);
    expect(s.playSeconds).toBe(3700);
    expect(s.savedAt).toBe(PLAYED.savedAt);
    expect(s.chapter).not.toBeNull();
  });
  it('has an empty name and zero play time for a bare save', () => {
    const s = summarize(EMPTY);
    expect(s.characterName).toBe('');
    expect(s.playSeconds).toBe(0);
  });
});

describe('remembered decisions', () => {
  const items = new Map<string, string>();
  beforeEach(() => {
    items.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('remembers per account and per guest save content', () => {
    expect(decidedFor('u1')).toBeNull();
    rememberDecision('u1', PLAYED);
    expect(decidedFor('u1')).toBe(fingerprint(PLAYED));
    expect(decidedFor('u2')).toBeNull();
    rememberDecision('u2', OTHER);
    expect(decidedFor('u1')).toBe(fingerprint(PLAYED));
  });
  it('survives corrupted storage and blocked storage', () => {
    items.set('shar.import.v1', '[1,2');
    expect(decidedFor('u1')).toBeNull();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(decidedFor('u1')).toBeNull();
    expect(() => rememberDecision('u1', PLAYED)).not.toThrow();
  });
  it('fingerprints the same content the same way regardless of key order and duplicate or reordered ids', () => {
    const reordered = Object.fromEntries(Object.entries(DEFAULT_CHARACTER).reverse()) as typeof DEFAULT_CHARACTER;
    const a: SaveSnapshot = { ...PLAYED, progress: { ...PLAYED.progress, completed: ['b_two', 'a_one'] } };
    const b: SaveSnapshot = {
      ...PLAYED,
      character: reordered,
      progress: { ...PLAYED.progress, completed: ['a_one', 'b_two', 'a_one'] },
    };
    expect(fingerprint(a)).toBe(fingerprint(b));
    expect(planImport(b, a, null)).toBe('none');
  });

  it('fingerprints content, not save time', () => {
    expect(fingerprint({ ...PLAYED, savedAt: 1 })).toBe(fingerprint({ ...PLAYED, savedAt: 2 }));
    expect(fingerprint(PLAYED)).not.toBe(fingerprint(OTHER));
  });
});
