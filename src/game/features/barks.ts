import type { NearPerson } from '../systems/WalkerCrowd';
import type { BarkTunables } from '../../content/barks';

/** What a greeting line depends on. `tea` is the serving tea spot's direction from the player, if one is close. */
export interface BarkContext {
  readonly hour: number;
  readonly shopkeeper: boolean;
  readonly bazaar: boolean;
  readonly tea: TeaDir | null;
  /** Newroz is on today (city events calendar). */
  readonly newroz?: boolean;
}

export type TeaDir = 'ahead' | 'behind' | 'left' | 'right';

function inHours(hour: number, [from, to]: readonly [number, number]): boolean {
  return hour >= from && hour < to;
}

function pick(pool: readonly string[], rnd: () => number): string {
  return pool[Math.floor(rnd() * pool.length) % pool.length] as string;
}

/**
 * The reply to a greeting: a shopkeeper talks shop, someone near a serving tea spot invites the player (most of the
 * time), otherwise an everyday line from the general pool widened by the time of day and the bazaar.
 */
export function greetLine(ctx: BarkContext, t: BarkTunables, rnd: () => number): string {
  const lines = t.lines;
  if (ctx.shopkeeper) return pick(lines.shop, rnd);
  if (ctx.tea && rnd() < 0.6) return pick(lines.tea, rnd);
  if (ctx.newroz && rnd() < 0.5) return pick(lines.newroz, rnd);
  const pools = [lines.any];
  if (inHours(ctx.hour, t.morning)) pools.push(lines.morning);
  if (inHours(ctx.hour, t.evening)) pools.push(lines.evening);
  if (ctx.bazaar) pools.push(lines.bazaar);
  return pick(pools.flat(), rnd);
}

/** Where (tx, tz) lies for a player at (px, pz) facing `yaw` (as `OnFootPlayer.yaw`: forward is (−sin, −cos)). */
export function teaDirection(px: number, pz: number, yaw: number, tx: number, tz: number): TeaDir {
  const dx = tx - px;
  const dz = tz - pz;
  const ahead = -Math.sin(yaw) * dx - Math.cos(yaw) * dz;
  const right = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
  if (Math.abs(ahead) >= Math.abs(right)) return ahead >= 0 ? 'ahead' : 'behind';
  return right >= 0 ? 'right' : 'left';
}

/** Per-person cooldowns by walker uid; expired entries are dropped as the map grows. */
export class Cooldowns {
  private readonly until = new Map<number, number>();

  ready(uid: number, now: number): boolean {
    return (this.until.get(uid) ?? -Infinity) <= now;
  }

  start(uid: number, now: number, seconds: number): void {
    if (this.until.size > 64) for (const [k, v] of this.until) if (v <= now) this.until.delete(k);
    this.until.set(uid, now + seconds);
  }

  clear(): void {
    this.until.clear();
  }
}

/**
 * The person to greet among `people[0..n)`: the nearest calm adult (never a child, never a group follower) off
 * cooldown, within `radius` of the player and, when `coneCos` > −1, inside the player's facing cone. −1 when none.
 */
export function greetTarget(
  people: readonly NearPerson[],
  n: number,
  px: number,
  pz: number,
  yaw: number,
  radius: number,
  coneCos: number,
  cooldowns: Cooldowns,
  now: number,
): number {
  let best = -1;
  let bestD = radius;
  for (let i = 0; i < n; i++) {
    const p = people[i] as NearPerson;
    if (p.child || p.follower || !p.calm || !cooldowns.ready(p.uid, now)) continue;
    const dx = p.x - px;
    const dz = p.z - pz;
    const d = Math.hypot(dx, dz);
    if (d > bestD) continue;
    if (coneCos > -1 && d > 1e-3 && (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / d < coneCos) continue;
    best = i;
    bestD = d;
  }
  return best;
}

/** A pedestrian to complain about fast driving: any adult not running from gunfire (fleeing the car is fine). */
export function complainer(people: readonly NearPerson[], n: number): number {
  for (let i = 0; i < n; i++) {
    const p = people[i] as NearPerson;
    if (!p.child && !p.scared) return i;
  }
  return -1;
}
