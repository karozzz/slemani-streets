import { z } from 'zod';

/**
 * Homes (backlog G13): three places to buy, rest at and lie low in. Prices in IQD and level gates are first guesses
 * for G; positions are lat/lon GUESSES snapped to the pavement, clear of every protected zone (`homes.test.ts`).
 * Neutral names only (no real buildings or owners). No interior in v1: the door is the home.
 */

export const HomeSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  /** `features` namespace. */
  nameKey: z.string().min(1),
  lat: z.number().min(36.1).max(36.3),
  lon: z.number().min(43.9).max(44.12),
  price: z.number().int().positive(),
  /** Player level needed to buy (`LEVEL_PERKS` flat2 / flat3). */
  level: z.number().int().min(1),
});
export type Home = z.infer<typeof HomeSchema>;

export const HOMES: readonly Home[] = z.array(HomeSchema).parse([
  { id: 'bazaar_room', nameKey: 'home.name.bazaar_room', lat: 36.18684, lon: 44.00733, price: 90_000, level: 1 },
  { id: 'quiet_flat', nameKey: 'home.name.quiet_flat', lat: 36.18028, lon: 44.02458, price: 250_000, level: 6 },
  { id: 'tower_flat', nameKey: 'home.name.tower_flat', lat: 36.1985, lon: 43.9745, price: 600_000, level: 10 },
]);

export const HOME_TUNING = z
  .object({
    reach: z.number().positive(),
    snapRadius: z.number().positive(),
    drawDistance: z.number().positive(),
    /** Rest until these clock hours. */
    morning: z.number().min(0).max(24),
    evening: z.number().min(0).max(24),
    /** Lying low: stay at the door this long (s) while the police search, then the heat is gone. */
    lieLowSeconds: z.number().positive(),
    /** Rough taxi income (IQD a minute, `JOB_TUNING`: 500 + 750 per km) for the economy check. */
    taxiIqdPerMinute: z.number().positive(),
  })
  .parse({
    reach: 3,
    snapRadius: 40,
    drawDistance: 160,
    morning: 7,
    evening: 19,
    lieLowSeconds: 3,
    taxiIqdPerMinute: 1000,
  });

/** The found key that marks a home as owned. */
export function homeKey(id: string): string {
  return `home:${id}`;
}

export type BuyCheck = 'ok' | 'owned' | 'level' | 'poor';

/** Whether the player can buy `home` now. */
export function canBuy(home: Home, owned: boolean, level: number, cash: number): BuyCheck {
  if (owned) return 'owned';
  if (level < home.level) return 'level';
  if (cash < home.price) return 'poor';
  return 'ok';
}

export type LieLowCheck = 'ok' | 'notWanted' | 'seen';

/** Lying low works only while wanted and while the police search without seeing the player. */
export function canLieLow(heatLevel: number, searching: boolean): LieLowCheck {
  if (heatLevel <= 0) return 'notWanted';
  return searching ? 'ok' : 'seen';
}

/** The clock after a rest: the next morning or evening. */
export function restHour(until: 'morning' | 'evening'): number {
  return until === 'morning' ? HOME_TUNING.morning : HOME_TUNING.evening;
}

/** Minutes of taxi work a price costs (the economy check keeps these inside stated bounds). */
export function minutesOfWork(price: number): number {
  return price / HOME_TUNING.taxiIqdPerMinute;
}
