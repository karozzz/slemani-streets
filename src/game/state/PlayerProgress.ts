import { LEVEL_CURVE, PROGRESS_LIMITS, type Checkpoint, type Progress } from '../../content/character';
import { migrateProgress } from './SaveMigrations';
import { NEW_FEATURE_SAVE, type FeatureSave } from '../../content/features';

/** Unsaved play time (s) that counts as a change worth saving. */
const PLAY_TIME_SAVE_S = 60;

/** Total XP needed to reach `level` (level 1 = 0 XP). */
export function xpForLevel(level: number): number {
  let total = 0;
  for (let l = 1; l < Math.min(level, LEVEL_CURVE.maxLevel); l++)
    total += Math.round(LEVEL_CURVE.base * l ** LEVEL_CURVE.exponent);
  return total;
}

export function levelForXp(xp: number): number {
  let level = 1;
  while (level < LEVEL_CURVE.maxLevel && xp >= xpForLevel(level + 1)) level++;
  return level;
}

/** 0–1 progress from the current level to the next. */
export function levelProgress(xp: number): number {
  const level = levelForXp(xp);
  if (level >= LEVEL_CURVE.maxLevel) return 1;
  const from = xpForLevel(level);
  return (xp - from) / (xpForLevel(level + 1) - from);
}

/**
 * The player's money, XP and finished missions. Mutated by the game, saved through the account store.
 * `version` changes on every mutation so savers can tell when to write.
 */
export class PlayerProgress {
  private cashValue: number;
  private xpValue: number;
  private readonly done: Set<string>;
  private checkpointValue: Checkpoint | null;
  /** Time played (s). Not counted as a change by itself: it rides along with the next save (`PLAY_TIME_SAVE_S`). */
  private playValue: number;
  private playSinceSave = 0;
  private extrasValue: FeatureSave | null;
  version = 0;

  constructor(saved: Progress) {
    const p = migrateProgress(saved);
    this.cashValue = p.cash;
    this.xpValue = p.xp;
    this.done = new Set(p.completed);
    this.checkpointValue = p.checkpoint ?? null;
    this.playValue = p.playSeconds ?? 0;
    this.extrasValue = p.extras ?? null;
  }

  /** Replaces everything with saved progress (after signing in), migrated from older saves. */
  load(saved: Progress): void {
    const p = migrateProgress(saved);
    this.cashValue = p.cash;
    this.xpValue = p.xp;
    this.done.clear();
    for (const id of p.completed) this.done.add(id);
    this.checkpointValue = p.checkpoint ?? null;
    this.playValue = p.playSeconds ?? 0;
    this.extrasValue = p.extras ?? null;
    this.playSinceSave = 0;
    this.version++;
  }

  get playSeconds(): number {
    return Math.floor(this.playValue);
  }

  /** Counts play time; once a minute of it has gone unsaved it counts as a change, so it is saved even when idle. */
  addPlayTime(seconds: number): void {
    if (!(seconds > 0)) return;
    this.playValue = Math.min(PROGRESS_LIMITS.playSeconds, this.playValue + seconds);
    this.playSinceSave += seconds;
    if (this.playSinceSave >= PLAY_TIME_SAVE_S) {
      this.playSinceSave = 0;
      this.version++;
    }
  }

  get cash(): number {
    return this.cashValue;
  }

  get xp(): number {
    return this.xpValue;
  }

  get level(): number {
    return levelForXp(this.xpValue);
  }

  addCash(amount: number): void {
    this.cashValue = Math.max(0, Math.min(PROGRESS_LIMITS.cash, Math.round(this.cashValue + amount)));
    this.version++;
  }

  /** Takes money if there is enough; false (and nothing taken) otherwise. */
  spend(amount: number): boolean {
    if (amount > this.cashValue) return false;
    this.addCash(-amount);
    return true;
  }

  /** Adds XP; returns the new level if this crossed one, else null. */
  addXp(amount: number): number | null {
    const before = this.level;
    this.xpValue = Math.max(0, Math.min(PROGRESS_LIMITS.xp, Math.round(this.xpValue + amount)));
    this.version++;
    const after = this.level;
    return after > before ? after : null;
  }

  complete(id: string): void {
    this.done.add(id);
    this.version++;
  }

  /** The unfinished mission's resume point, if one is saved. */
  get checkpoint(): Checkpoint | null {
    return this.checkpointValue;
  }

  /** Stores (or clears, with null) the resume point; the version only moves when it actually changes. */
  setCheckpoint(c: Checkpoint | null): void {
    const cur = this.checkpointValue;
    if (cur === c || (cur && c && cur.mission === c.mission && cur.step === c.step)) return;
    this.checkpointValue = c ? { mission: c.mission, step: c.step } : null;
    this.version++;
  }

  /** Feature layer save (ADR-036), or null for a save from before it existed. */
  get extras(): FeatureSave | null {
    return this.extrasValue;
  }

  /**
   * Replaces the feature layer save (the caller hands over a fresh object it no longer mutates). `quiet` changes
   * (distance walked …) don't count as a change by themselves: like play time they ride along with the next save.
   */
  setExtras(extras: FeatureSave, quiet = false): void {
    this.extrasValue = extras;
    if (!quiet) this.version++;
  }

  hasCompleted(id: string): boolean {
    return this.done.has(id);
  }

  toJSON(): Progress {
    const out: Progress = {
      cash: this.cashValue,
      xp: this.xpValue,
      completed: Array.from(this.done).slice(0, PROGRESS_LIMITS.missions),
      playSeconds: this.playSeconds,
      // Always sent (an empty block for a new game), so the server never keeps an older save's extras.
      extras: this.extrasValue ?? NEW_FEATURE_SAVE,
    };
    return this.checkpointValue ? { ...out, checkpoint: { ...this.checkpointValue } } : out;
  }
}
