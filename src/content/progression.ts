import { z } from 'zod';
import { StatIdSchema, type StatId } from './features';
import { JOB_KINDS, JobKindSchema, type JobKind } from './jobs';

/**
 * XP in free roam (backlog G03): everything the city thanks you for gives XP, levels open things. First guesses for
 * tuning. Nothing that counts harm (knockouts, heat) ever gives XP (`tests/unit/xp.test.ts`).
 */

/** XP per unit of a stat, awarded by the `xp` module as the stat is recorded. Side jobs give `JOB_XP` instead. */
export const XP_PER_STAT: Readonly<Partial<Record<StatId, number>>> = z
  .partialRecord(StatIdSchema, z.number().int().positive())
  .parse({ streetHelp: 20, dominoWins: 15 });

/**
 * XP per finished job, scaled to the effort: a taxi fare, a guest ride (pickup plus a long drive to a landmark), a
 * whole drop run (tea: three short legs on foot; delivery: three drives; bread: the bakery plus four longer legs).
 */
export const JOB_XP: Readonly<Record<JobKind, number>> = z
  .record(JobKindSchema, z.number().int().positive())
  .parse({ taxi: 15, guest: 40, tea: 15, delivery: 30, bread: 45 });

/**
 * XP for things that are not a stat increment, awarded by the feature that sees them (list tasks by `dayList`, lap
 * medals by `races`, album stamps by `album`).
 */
export const XP_AWARDS = z
  .object({
    listTask: z.number().int().positive(),
    /** Bronze, silver, gold. */
    lapMedal: z.tuple([z.number().int().positive(), z.number().int().positive(), z.number().int().positive()]),
    albumStamp: z.number().int().positive(),
  })
  .parse({ listTask: 20, lapMedal: [30, 50, 80], albumStamp: 25 });

export const PerkIdSchema = z.enum([
  'guestJob',
  'paints',
  'smg',
  'breadJob',
  'shotgun',
  'flat2',
  'rifle',
  'flat3',
  'smartWear',
]);
export type PerkId = z.infer<typeof PerkIdSchema>;

/** What a level opens; announced when reached (`xp.perk.<id>`), enforced by the feature that owns the thing. */
export const LEVEL_PERKS: ReadonlyArray<{ readonly level: number; readonly id: PerkId }> = z
  .array(z.object({ level: z.number().int().min(2), id: PerkIdSchema }))
  .parse([
    { level: 2, id: 'guestJob' },
    { level: 3, id: 'paints' },
    { level: 3, id: 'smg' },
    { level: 4, id: 'breadJob' },
    { level: 5, id: 'shotgun' },
    { level: 5, id: 'smartWear' },
    { level: 6, id: 'flat2' },
    { level: 8, id: 'rifle' },
    { level: 10, id: 'flat3' },
  ]);

/** Job pay grows by `perLevel` for each level above the first, up to `cap` (taxi and delivery pay). */
export const JOB_PAY_BY_LEVEL = z
  .object({ perLevel: z.number().nonnegative(), cap: z.number().nonnegative() })
  .parse({ perLevel: 0.02, cap: 0.2 });

/** XP for `amount` units of a stat (0 for stats that give none). */
export function xpFor(stat: StatId, amount: number): number {
  const per = XP_PER_STAT[stat] ?? 0;
  return amount > 0 ? Math.round(per * amount) : 0;
}

/** Perks open at `level`. */
export function perksAt(level: number): PerkId[] {
  return LEVEL_PERKS.filter((p) => p.level <= level).map((p) => p.id);
}

/** Perks reached by going from level `from` to level `to`. */
export function perksBetween(from: number, to: number): PerkId[] {
  return LEVEL_PERKS.filter((p) => p.level > from && p.level <= to).map((p) => p.id);
}

/** Job pay multiplier at `level`: +2 % a level above the first, at most +20 %. */
export function payMultiplier(level: number): number {
  const p = JOB_PAY_BY_LEVEL;
  return 1 + Math.min(p.cap, p.perLevel * Math.max(0, Math.floor(level) - 1));
}

/**
 * The side-job loop: a streak of jobs done well (tip or on time) adds `streakStep` of the pay per job after the first,
 * up to `streakCap`; the job of the day pays `dailyBoost` more.
 */
export const JOB_LOOP = z
  .object({ streakStep: z.number().min(0), streakCap: z.number().min(0), dailyBoost: z.number().min(0) })
  .parse({ streakStep: 0.05, streakCap: 0.25, dailyBoost: 0.25 });

/** Level a perk opens at (1 for an id with no perk). */
export function perkLevel(id: string): number {
  return LEVEL_PERKS.find((p) => p.id === id)?.level ?? 1;
}

/** Level a job opens at: its `<kind>Job` perk, or 1. */
export function jobUnlockLevel(kind: JobKind): number {
  return perkLevel(`${kind}Job`);
}

/** Local calendar day number at `ms` (days since the epoch; `tzOffsetMin` as `Date.getTimezoneOffset()`: minutes behind UTC). */
export function localDay(ms: number = Date.now(), tzOffsetMin: number = new Date(ms).getTimezoneOffset()): number {
  return Math.floor((ms - tzOffsetMin * 60_000) / 86_400_000);
}

/** The job of the day for day number `day` (days since the epoch): every kind once in five days. */
export function dailyJob(day: number): JobKind {
  const n = JOB_KINDS.length;
  return JOB_KINDS[(((day * 3) % n) + n) % n] ?? 'taxi';
}

/** Pay for a fare or drop of `base` IQD: level growth, job of the day, then the streak bonus on top. */
export function jobPay(
  base: number,
  level: number,
  streak: number,
  daily: boolean,
): { amount: number; streakBonus: number } {
  const L = JOB_LOOP;
  const amount = Math.round(base * payMultiplier(level) * (daily ? 1 + L.dailyBoost : 1));
  const share = Math.min(L.streakCap, L.streakStep * Math.max(0, streak - 1));
  return { amount, streakBonus: Math.round(amount * share) };
}

/** The daily goal: finish `jobs` jobs (a fare, a guest ride or a whole drop run) in one local day for `bonus` IQD. */
export const DAILY_GOAL = z
  .object({ jobs: z.number().int().positive(), bonus: z.number().int().positive() })
  .parse({ jobs: 3, bonus: 1500 });

/** What the side jobs keep in the save: the streak, and the day number with the jobs finished on it. */
export const JobSliceSchema = z.object({
  streak: z.number().int().min(0).max(999),
  day: z.number().int().min(0),
  done: z.number().int().min(0).max(999),
});
export type JobSlice = z.infer<typeof JobSliceSchema>;
export const NEW_JOB_SLICE: JobSlice = { streak: 0, day: 0, done: 0 };

/** A saved slice, or a fresh one when absent (a save from before the slice) or damaged. */
export function jobSliceOf(raw: unknown): JobSlice {
  const parsed = JobSliceSchema.safeParse(raw);
  return parsed.success ? parsed.data : NEW_JOB_SLICE;
}

/** Jobs finished on `today` by the slice (0 when it counts another day). */
export function jobsToday(s: JobSlice, today: number): number {
  return s.day === today ? s.done : 0;
}

/** One more job finished on `today`: the new slice and the goal bonus, paid once on the day the goal is reached. */
export function finishJob(s: JobSlice, today: number): { slice: JobSlice; bonus: number } {
  const done = jobsToday(s, today) + 1;
  return { slice: { ...s, day: today, done }, bonus: done === DAILY_GOAL.jobs ? DAILY_GOAL.bonus : 0 };
}
