import { VEHICLE_DAMAGE, type VehicleDamage } from '../../content/vehicleDamage';

/** Condition stage the player sees: 0 fine, 1 worn, 2 failing, 3 limping, 4 dead (engine off). */
export type ConditionStage = 0 | 1 | 2 | 3 | 4;
export const DEAD_STAGE: ConditionStage = 4;

type Stage = VehicleDamage['stages'][number];

/** Condition points one crash costs for `speedLostKmh` of speed lost (0 under the threshold; grows with its square). */
export function crashLoss(speedLostKmh: number, massKg: number, d: VehicleDamage = VEHICLE_DAMAGE): number {
  const over = speedLostKmh - d.thresholdKmh;
  if (!(over > 0) || !(massKg > 0)) return 0;
  return d.perKmh2 * over * over * (d.referenceMass / massKg) ** d.massExponent;
}

export function conditionStage(condition: number, d: VehicleDamage = VEHICLE_DAMAGE): ConditionStage {
  if (!(condition > 0)) return DEAD_STAGE;
  let stage: ConditionStage = 0;
  d.stages.forEach((s, i) => {
    if (condition < s.below) stage = (i + 1) as ConditionStage;
  });
  return stage;
}

/** The stage's tunables (null when the car is fine or dead). */
export function stageTuning(stage: ConditionStage, d: VehicleDamage = VEHICLE_DAMAGE): Stage | null {
  return stage === 0 || stage === DEAD_STAGE ? null : (d.stages[stage - 1] ?? null);
}

/** What a damaged car can still do: pull share, forward speed cap (m/s, or undefined) and a dead engine. */
export interface DrivePenalty {
  power: number;
  speedCap: number | undefined;
  engineOff: boolean;
}

/** Fills `out` with the penalty of `condition` for a class whose top speed is `topSpeedKmh`. */
export function drivePenalty(
  condition: number,
  topSpeedKmh: number,
  out: DrivePenalty,
  d: VehicleDamage = VEHICLE_DAMAGE,
): DrivePenalty {
  const stage = conditionStage(condition, d);
  const t = stageTuning(stage, d);
  out.engineOff = stage === DEAD_STAGE;
  out.power = out.engineOff ? 0 : (t?.power ?? 1);
  const caps: number[] = [];
  if (t?.speedShare !== undefined) caps.push((t.speedShare * topSpeedKmh) / 3.6);
  if (t?.speedCapKmh !== undefined) caps.push(t.speedCapKmh / 3.6);
  out.speedCap = caps.length > 0 ? Math.min(...caps) : undefined;
  return out;
}

/**
 * Turns per-step crash speeds into condition loss. Steps closer than `crashGapSeconds` belong to one crash and their
 * speeds add up before the (squared) curve is applied, so a hit spread over several physics steps costs what it
 * would in one. A crash never counts more than the speed the car had when it began: the bounce back off a wall is
 * not lost speed.
 */
export class CrashMeter {
  private speedKmh = 0;
  private capKmh = 0;
  private quiet = Number.POSITIVE_INFINITY;
  private charged = 0;

  constructor(private readonly d: VehicleDamage = VEHICLE_DAMAGE) {}

  /** Condition lost in this step for `crashKmh` of speed lost in it; `speedBeforeKmh` is the speed just before it. */
  step(dt: number, crashKmh: number, massKg: number, speedBeforeKmh: number = Number.POSITIVE_INFINITY): number {
    if (crashKmh <= 0.5) {
      this.quiet += dt;
      if (this.quiet > this.d.crashGapSeconds) {
        this.speedKmh = 0;
        this.charged = 0;
      }
      return 0;
    }
    if (this.speedKmh === 0) this.capKmh = speedBeforeKmh;
    this.quiet = 0;
    this.speedKmh += crashKmh;
    const total = crashLoss(Math.min(this.speedKmh, this.capKmh), massKg, this.d);
    const loss = total - this.charged;
    this.charged = total;
    return loss;
  }

  reset(): void {
    this.speedKmh = 0;
    this.charged = 0;
    this.quiet = Number.POSITIVE_INFINITY;
  }
}

/** Condition after a roadside patch; unchanged when the car is already above the patch level. */
export function patched(condition: number, d: VehicleDamage = VEHICLE_DAMAGE): number {
  return Math.max(condition, d.patch.to);
}

/** A taken car's starting condition for a random draw `r` in [0, 1). */
export function takenCondition(r: number, d: VehicleDamage = VEHICLE_DAMAGE): number {
  const [lo, hi] = d.takenCondition;
  return Math.round(lo + (hi - lo) * Math.min(1, Math.max(0, r)));
}

/** The driver's health after a crash that cost `loss` points (never pushed below the floor, never raised). */
export function driverHealthAfter(health: number, loss: number, d: VehicleDamage = VEHICLE_DAMAGE): number {
  const over = loss - d.driverInjury.fromLoss;
  if (!(over > 0)) return health;
  return Math.max(Math.min(health, d.driverInjury.floor), health - over * d.driverInjury.perPoint);
}

/** A saved condition read back (untrusted): finite and within 0..100, else null. */
export function savedCondition(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;
}
