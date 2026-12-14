import { NEW_PROGRESS, type Character, type Progress } from '../../content/character';
import { STORY_CHAPTERS } from '../../content/missions';
import type { SaveSummary } from './GameStore';
import { levelForXp } from './PlayerProgress';
import { migrateProgress } from './SaveMigrations';

/**
 * Bringing guest progress into an account on first sign-in (ADR-032). Pure functions: what a save holds, whether
 * it is worth offering, and which way the player chose. The two saves are never mixed — one is kept whole.
 */
export interface SaveSnapshot {
  readonly character: Character | null;
  readonly progress: Progress;
  /** Epoch ms of the last save, or null when unknown. */
  readonly savedAt: number | null;
}

/** Played-for-a-moment saves (under a minute, nothing done) are not worth asking about. */
const TRIVIAL_PLAY_SECONDS = 60;

/** True when the save holds anything a player would miss: a character, a finished job, XP, money or real play time. */
export function hasProgress(s: SaveSnapshot): boolean {
  const p = s.progress;
  return (
    s.character !== null ||
    p.completed.length > 0 ||
    p.xp > 0 ||
    p.cash !== NEW_PROGRESS.cash ||
    (p.playSeconds ?? 0) > TRIVIAL_PLAY_SECONDS
  );
}

/**
 * Identity of a save's content (not when it was saved, nor key or list order), to remember a decision until the guest
 * save changes.
 */
export function fingerprint(s: SaveSnapshot): string {
  const p = s.progress;
  const character = s.character === null ? null : Object.entries(s.character).sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify([character, p.cash, p.xp, [...new Set(p.completed)].sort()]);
}

export type ImportPlan = 'none' | 'offer' | 'conflict';

/**
 * `offer` when the guest save has progress and the account has none; `conflict` when both do (and differ);
 * `none` otherwise, or when the player already decided about this exact guest save (`decided` = its fingerprint).
 */
export function planImport(guest: SaveSnapshot, cloud: SaveSnapshot, decided: string | null): ImportPlan {
  if (!hasProgress(guest)) return 'none';
  const print = fingerprint(guest);
  if (decided === print || print === fingerprint(cloud)) return 'none';
  return hasProgress(cloud) ? 'conflict' : 'offer';
}

export type ImportChoice = 'guest' | 'cloud';

/** The save the account carries on with: the guest's whole save, or the account's own. */
export function chooseSave(choice: ImportChoice, guest: SaveSnapshot, cloud: SaveSnapshot): SaveSnapshot {
  return choice === 'guest' ? guest : cloud;
}

/** The first story chapter not finished yet, or null when the story is done. */
export function nextChapterOf(completed: readonly string[]): { chapter: number; titleKey: string } | null {
  const done = new Set(migrateProgress({ cash: 0, xp: 0, completed: [...completed] }).completed);
  const next = STORY_CHAPTERS.find((m) => !done.has(m.id));
  return next?.chapter === undefined ? null : { chapter: next.chapter, titleKey: next.titleKey };
}

export function summarize(s: SaveSnapshot): SaveSummary {
  const next = nextChapterOf(s.progress.completed);
  return {
    characterName: s.character?.name ?? '',
    chapter: next?.chapter ?? null,
    chapterTitleKey: next?.titleKey ?? null,
    level: levelForXp(s.progress.xp),
    cash: s.progress.cash,
    playSeconds: s.progress.playSeconds ?? 0,
    savedAt: s.savedAt,
  };
}

const DECIDED_KEY = 'shar.import.v1';

function readDecisions(): Record<string, string> {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(DECIDED_KEY) ?? '{}');
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(data)) if (typeof v === 'string') out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/** The fingerprint of the guest save the player last decided about for this account, if any. */
export function decidedFor(userId: string): string | null {
  return readDecisions()[userId] ?? null;
}

export function rememberDecision(userId: string, guest: SaveSnapshot): void {
  try {
    localStorage.setItem(DECIDED_KEY, JSON.stringify({ ...readDecisions(), [userId]: fingerprint(guest) }));
  } catch {
    // Storage blocked: the offer may come back next time, which is harmless.
  }
}
