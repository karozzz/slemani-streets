import { z } from 'zod';
import type { StartPoint } from '../features/module';

/**
 * Where Continue resumes (backlog G04, amends ADR-016): the last outdoor spot, the clock and the vitals. Kept as the
 * `resume` module's save slice, so the hub schema-checks it on every read-back and a damaged one falls back to Shar
 * Park; it rides along with the normal save, so the server schema stays as it is.
 */
export const ResumePointSchema = z
  .object({
    x: z.number().finite(),
    z: z.number().finite(),
    /** Facing (radians, as `OnFootPlayer.yaw`). */
    yaw: z.number().finite(),
    mode: z.enum(['foot', 'drive']),
    hour: z.number().min(0).max(24),
    health: z.number().min(0).max(1000),
    armor: z.number().min(0).max(1000),
  })
  .nullable();
export type ResumePoint = z.infer<typeof ResumePointSchema>;

export const RESUME = z
  .object({
    /** Never resume nearly dead: health is raised to at least this. */
    minHealth: z.number().positive(),
    /** A new point is written only after moving this far (m), or when the clock or the vitals changed. */
    moveM: z.number().nonnegative(),
  })
  .parse({ minHealth: 25, moveM: 2 });

/** The Continue start for a saved point, or null (none saved, or outside the city). */
export function resumeStart(p: ResumePoint, inCity: (x: number, z: number) => boolean): StartPoint | null {
  if (!p || !inCity(p.x, p.z)) return null;
  return {
    x: p.x,
    z: p.z,
    yaw: p.yaw,
    mode: p.mode,
    hour: p.hour,
    health: Math.max(RESUME.minHealth, p.health),
    armor: p.armor,
  };
}

/** True when `next` differs enough from the saved point to be worth a save. */
export function worthWriting(prev: ResumePoint, next: NonNullable<ResumePoint>): boolean {
  if (!prev) return true;
  return (
    Math.hypot(prev.x - next.x, prev.z - next.z) >= RESUME.moveM ||
    prev.mode !== next.mode ||
    Math.abs(prev.hour - next.hour) >= 1 / 60 ||
    Math.round(prev.health) !== Math.round(next.health) ||
    Math.round(prev.armor) !== Math.round(next.armor)
  );
}
