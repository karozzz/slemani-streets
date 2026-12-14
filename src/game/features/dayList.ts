import type { Task } from '../../content/dayList';
import { rng } from './dominoes';

/** `n` different tasks for `day`: the same day and seed always give the same ones. */
export function pickTasks(day: number, seed: number, pool: readonly Task[], n: number): Task[] {
  const order = pool.map((_, i) => i);
  const rnd = rng((seed ^ Math.imul(day, 0x9e3779b1)) >>> 0);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const a = order[i] as number;
    order[i] = order[j] as number;
    order[j] = a;
  }
  return order.slice(0, n).map((i) => pool[i] as Task);
}

/** Every bit below `n` set. */
export function allBits(n: number): number {
  return (1 << n) - 1;
}

/** The saved state of Today's list. */
export interface DayState {
  readonly day: number;
  readonly done: number;
  readonly streak: number;
}

/**
 * The streak a new day starts with: kept when yesterday's list was finished, otherwise back to zero (never scolded,
 * just a fresh count).
 */
export function streakOnNewDay(prev: DayState, today: number, n: number): number {
  return prev.day === today - 1 && prev.done === allBits(n) ? prev.streak : 0;
}

/** How far a counted task is: the growth of its stats' sum since the baseline, never below zero. */
export function taskProgress(sum: number, baseline: number): number {
  return Math.max(0, sum - baseline);
}
