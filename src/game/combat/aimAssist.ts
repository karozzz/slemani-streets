/** Soft aim assist (touch, GDD §6.4): pure maths, tunables in `content/combat.ts` (`AIM_TUNING`). */

export interface AimTarget {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface AimAssistTuning {
  /** Targets inside this cone (degrees off the view centre) and range (m) are considered. */
  readonly coneDeg: number;
  readonly range: number;
  /** Share of the remaining angle closed per second (0 = none). */
  readonly pullPerSecond: number;
  /** Inside this cone (degrees) look input is slowed by `slowScale` (easier to stay on target). */
  readonly slowConeDeg: number;
  readonly slowScale: number;
}

/** Result written into a reused object: view corrections (radians) and a look-speed factor. */
export interface AimAssistResult {
  dYaw: number;
  dPitch: number;
  lookScale: number;
  /** Index of the target being helped onto, or -1. */
  target: number;
}

const DEG = Math.PI / 180;

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * Picks the target closest to the view centre within the cone and range, and returns a gentle pull toward it plus a
 * look slowdown while near it. Yaw 0 looks north (−z); yaw = atan2(−dx, −dz), pitch = atan2(dy, horizontal).
 */
export function aimAssist(
  eye: AimTarget,
  yaw: number,
  pitch: number,
  targets: readonly AimTarget[],
  dt: number,
  t: AimAssistTuning,
  out: AimAssistResult,
): AimAssistResult {
  out.dYaw = 0;
  out.dPitch = 0;
  out.lookScale = 1;
  out.target = -1;
  let best = t.coneDeg * DEG;
  let bestYaw = 0;
  let bestPitch = 0;
  for (let i = 0; i < targets.length; i++) {
    const p = targets[i];
    if (!p) continue;
    const dx = p.x - eye.x;
    const dz = p.z - eye.z;
    const flat = Math.hypot(dx, dz);
    if (flat < 0.5 || flat > t.range) continue;
    const ty = Math.atan2(-dx, -dz);
    const tp = Math.atan2(p.y - eye.y, flat);
    const ey = wrap(ty - yaw);
    const ep = tp - pitch;
    const off = Math.hypot(ey, ep);
    if (off < best) {
      best = off;
      bestYaw = ey;
      bestPitch = ep;
      out.target = i;
    }
  }
  if (out.target < 0) return out;
  const k = 1 - Math.exp(-t.pullPerSecond * dt);
  out.dYaw = bestYaw * k;
  out.dPitch = bestPitch * k;
  if (best < t.slowConeDeg * DEG) out.lookScale = t.slowScale;
  return out;
}
