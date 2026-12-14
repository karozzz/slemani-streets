import {
  CheckpointSchema,
  NEW_PROGRESS,
  PROGRESS_LIMITS,
  ProgressSchema,
  type Progress,
} from '../../content/character';
import { FeatureSaveSchema } from '../../content/features';
import { LEGACY_MISSION_IDS } from '../../content/missions';

/**
 * Brings saved progress from earlier builds up to date. Saves keep only finished mission ids (the story position is
 * "the lowest unfinished chapter"), so migrations rename ids: the old first job `welcome_home` became story
 * chapter 1 `ch1_homecoming` — a player who finished it carries on with chapter 2. Idempotent; never drops ids it
 * doesn't know (a newer build's missions survive an older client).
 */
export function migrateProgress(p: Progress): Progress {
  const completed: string[] = [];
  for (const id of p.completed) {
    const next = LEGACY_MISSION_IDS[id] ?? id;
    if (!completed.includes(next)) completed.push(next);
  }
  const checkpoint = p.checkpoint
    ? { ...p.checkpoint, mission: LEGACY_MISSION_IDS[p.checkpoint.mission] ?? p.checkpoint.mission }
    : undefined;
  const time = p.playSeconds === undefined ? {} : { playSeconds: p.playSeconds };
  const extras = p.extras === undefined ? {} : { extras: p.extras };
  return checkpoint ? { ...p, completed, checkpoint } : { cash: p.cash, xp: p.xp, completed, ...time, ...extras };
}

function clampCount(value: unknown, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (Number.isNaN(n)) return 0;
  return Math.min(max, Math.max(0, Math.round(n)));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Turns whatever was found in storage (or sent by the server) into progress that always passes `ProgressSchema`,
 * keeping every field that is still usable: numbers are rounded and clamped, finished-mission ids that are not valid
 * ids are dropped one by one, then the result is migrated. `repaired` is true when anything was lost or altered
 * (the caller should then not trust the stored copy as a clean backup). An absent object is simply a new game.
 */
export function salvageProgress(raw: unknown): { progress: Progress; repaired: boolean } {
  if (raw === undefined || raw === null) return { progress: NEW_PROGRESS, repaired: false };
  if (!isRecord(raw)) return { progress: NEW_PROGRESS, repaired: true };
  const cash = clampCount(raw.cash, PROGRESS_LIMITS.cash);
  const xp = clampCount(raw.xp, PROGRESS_LIMITS.xp);
  const idSchema = ProgressSchema.shape.completed.element;
  const found: unknown[] = Array.isArray(raw.completed) ? raw.completed : [];
  const completed: string[] = [];
  for (const id of found) {
    const parsed = idSchema.safeParse(id);
    if (parsed.success && !completed.includes(parsed.data) && completed.length < PROGRESS_LIMITS.missions) {
      completed.push(parsed.data);
    }
  }
  const savedCheckpoint = CheckpointSchema.safeParse(raw.checkpoint);
  const checkpointLost = raw.checkpoint !== undefined && !savedCheckpoint.success;
  // Feature extras are all-or-nothing: a damaged block is dropped rather than half-trusted.
  const savedExtras = FeatureSaveSchema.safeParse(raw.extras);
  const extrasLost = raw.extras !== undefined && !savedExtras.success;
  const hasTime = raw.playSeconds !== undefined;
  const playSeconds = clampCount(raw.playSeconds, PROGRESS_LIMITS.playSeconds);
  const repaired =
    cash !== raw.cash ||
    xp !== raw.xp ||
    !Array.isArray(raw.completed) ||
    completed.length !== found.length ||
    checkpointLost ||
    (hasTime && playSeconds !== raw.playSeconds) ||
    extrasLost;
  const checkpoint = savedCheckpoint.success ? { checkpoint: savedCheckpoint.data } : {};
  const time = hasTime ? { playSeconds } : {};
  const extras = savedExtras.success ? { extras: savedExtras.data } : {};
  return { progress: migrateProgress({ cash, xp, completed, ...checkpoint, ...time, ...extras }), repaired };
}
