import {
  MISSIONS,
  MISSION_REACH,
  type LatLon,
  type Mission,
  type MissionProp,
  type Stage,
  type Step,
  type Target,
} from '../../content/missions';

type Vec3 = { x: number; y: number; z: number };

/** What the mission runner needs to know about the world each step. */
export interface MissionWorld {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly inCar: boolean;
  /** Current heat (wanted) level, 0–5. */
  readonly heat: number;
  /** Crew members of the current fight still standing. */
  readonly crewAlive: number;
  /** World position of a target, or null while it isn't available (not streamed / room not built). */
  resolve(target: Target): Vec3 | null;
}

/** One line of dialogue on screen. */
export interface DialogueLine {
  /** Cast id or 'player'. */
  readonly speaker: string;
  readonly lineKey: string;
  readonly index: number;
  readonly total: number;
  /** The step says the speaker is right there, wherever their idle spot is. */
  readonly inPerson: boolean;
}

/** Where something is, or null when it can't be told. */
export interface SpeakerSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Whether a talk line is heard over the phone: the speaker is a cast member (not the player), isn't walking with the
 * player, and is farther than `beyond` m, on another floor (|dy| > 4) or can't be located at all.
 */
export function isPhoneCall(
  speaker: string,
  companion: string | null,
  speakerAt: SpeakerSpot | null,
  player: SpeakerSpot,
  beyond: number,
): boolean {
  if (speaker === 'player' || speaker === companion) return false;
  if (!speakerAt) return true;
  if (Math.abs(speakerAt.y - player.y) > 4) return true;
  return Math.hypot(speakerAt.x - player.x, speakerAt.z - player.z) > beyond;
}

/** The stages of `mission` in force at `step` (those that started at or before it), in content order. */
export function stagesAt(mission: Mission, step: number): readonly Stage[] {
  return (mission.staging ?? []).filter((st) => st.from <= step);
}

/** The stage of one cast member at `step`: the latest entry that applies, or null when they stay at their spot. */
export function stageOf(mission: Mission, step: number, who: string): Stage | null {
  let found: Stage | null = null;
  for (const st of stagesAt(mission, step)) if (st.who === who) found = st;
  return found;
}

/** Ground offset (x east, z south, m) of a stage from its anchor: `distance` m along `bearing` degrees from north. */
export function stageOffset(st: Pick<Stage, 'distance' | 'bearing'>): { x: number; z: number } {
  const b = (st.bearing * Math.PI) / 180;
  return { x: Math.sin(b) * st.distance, z: -Math.cos(b) * st.distance };
}

/** Where a staged cast member stands: `distance` m along the stage's bearing from its resolved anchor. */
export function stagedSpot(anchor: SpeakerSpot, st: Pick<Stage, 'distance' | 'bearing'>): SpeakerSpot {
  const off = stageOffset(st);
  return { x: anchor.x + off.x, y: anchor.y, z: anchor.z + off.z };
}

/** The props of `mission` in force at `step` (those that appeared at or before it), in content order. */
export function propsAt(mission: Mission, step: number): readonly MissionProp[] {
  return (mission.props ?? []).filter((pr) => pr.from <= step);
}

export interface Objective {
  readonly textKey: string;
  readonly target: Vec3 | null;
  readonly timeLeft: number | null;
  readonly carryKey: string | null;
  /** Fight: crew members still standing (null outside a fight or before they show up). */
  readonly enemiesLeft: number | null;
  /** Escape: lose the police. */
  readonly heatGoal: boolean;
  /** Car step without a spawn: no marker, the HUD explains how to get in. */
  readonly carHint: boolean;
}

export type FailReason = 'time' | 'down';

/** Spawn request for an `eliminate` step: the game puts the crew around `at`. */
export interface CrewRequest {
  readonly target: Target;
  readonly at: Vec3;
  readonly count: number;
  readonly radius: number;
  readonly boss: boolean;
}

export type MissionEvent =
  | { readonly type: 'started'; readonly mission: Mission; readonly retry: boolean }
  | { readonly type: 'line'; readonly line: DialogueLine }
  | { readonly type: 'completed'; readonly mission: Mission; readonly cash: number; readonly xp: number }
  | { readonly type: 'failed'; readonly mission: Mission; readonly reason: FailReason }
  | { readonly type: 'spawnCrew'; readonly request: CrewRequest }
  | { readonly type: 'setHeat'; readonly level: number }
  | { readonly type: 'spawnCar'; readonly target: Target; readonly livery: 'taxi' }
  /** A fight or the mission ended: crew left over are removed. */
  | { readonly type: 'clearCrew' };

/** Where a retry puts the player: the checkpoint's street spot, or the giver (null = the giver's place). */
export interface RetryOffer {
  readonly mission: Mission;
  readonly step: number;
  readonly at: LatLon | null;
  /** The retried step needs a car (it is put on the road next to the player). */
  readonly inCar: boolean;
  /** Seconds left to take the offer. */
  readonly timeLeft: number;
}

interface Active {
  mission: Mission;
  step: number;
  line: number;
  timer: number;
  carry: string | null;
  /** Reward scale (repeat runs pay less). */
  scale: number;
  /** Latest checkpoint step reached (0 = the start). */
  checkpoint: number;
  /** Fight step: the crew has been requested / seen standing; seconds since the request. */
  spawned: boolean;
  seenAlive: boolean;
  sinceSpawn: number;
}

/** Seconds an `eliminate` step waits for its crew to show up before asking again (they couldn't be placed). */
const SPAWN_RETRY_SECONDS = 2;

/** Where a (re)start at `step` puts the player, and whether that step needs a car. */
export function startPoint(m: Mission, step: number): { at: LatLon | null; inCar: boolean } {
  const s = m.steps[step];
  const inCar = s?.kind === 'goto' ? s.vehicle === 'car' : s?.kind === 'car';
  return { at: s?.retryAt ?? null, inCar };
}

/** Carry item at a step: the latest `carry` of the goto steps before it. */
function carryBefore(m: Mission, step: number): string | null {
  let carry: string | null = null;
  for (let i = 0; i < step; i++) {
    const s = m.steps[i];
    if (s?.kind === 'goto' && s.carry) carry = s.carry;
  }
  return carry;
}

/**
 * Story chapters and jobs as a pure state machine (GDD §6.9): offered by givers (or started by the story),
 * steps advance on dialogue taps, on reaching places, when a fight is won or the police are lost; timed legs and
 * being knocked out fail the mission, which can then be retried from its last checkpoint. Completion pays money
 * and XP. No rendering, no DOM — unit-tested.
 */
const NO_STAGES: readonly Stage[] = [];
const NO_PROPS: readonly MissionProp[] = [];

export class MissionRunner {
  private active: Active | null = null;
  private failed: { mission: Mission; step: number; timeLeft: number } | null = null;
  private stagingFor: { mission: Mission; step: number; stages: readonly Stage[] } | null = null;
  private propsFor: { mission: Mission; step: number; props: readonly MissionProp[] } | null = null;

  constructor(
    private readonly missions: readonly Mission[] = MISSIONS,
    private readonly hasCompleted: (id: string) => boolean = () => false,
  ) {}

  get current(): Mission | null {
    return this.active?.mission ?? null;
  }

  /** The current step (null when no mission is running). */
  get currentStep(): Step | null {
    const a = this.active;
    return a ? (a.mission.steps[a.step] ?? null) : null;
  }

  /**
   * Cast staged in the world by the running mission's current step; the same array until the step changes (so a
   * caller can compare by reference), empty with no mission.
   */
  get staging(): readonly Stage[] {
    const a = this.active;
    if (!a) return NO_STAGES;
    if (this.stagingFor?.mission !== a.mission || this.stagingFor.step !== a.step) {
      this.stagingFor = { mission: a.mission, step: a.step, stages: stagesAt(a.mission, a.step) };
    }
    return this.stagingFor.stages;
  }

  /** Props shown by the running mission's current step; the same array until the step changes, empty with no mission. */
  get props(): readonly MissionProp[] {
    const a = this.active;
    if (!a) return NO_PROPS;
    if (this.propsFor?.mission !== a.mission || this.propsFor.step !== a.step) {
      this.propsFor = { mission: a.mission, step: a.step, props: propsAt(a.mission, a.step) };
    }
    return this.propsFor.props;
  }

  /** The giver walking along with the player right now, if any. */
  get companion(): string | null {
    return this.currentStep?.companion ?? null;
  }

  /** The next job this giver offers at this level (first match in list order), or null. */
  offer(giverId: string, level: number): Mission | null {
    if (this.active) return null;
    for (const m of this.missions) {
      if (m.giver !== giverId || level < m.minLevel) continue;
      if (!this.available(m)) continue;
      return m;
    }
    return null;
  }

  /** Givers that have a job right now (for map blips and markers). */
  giversWithWork(level: number): Set<string> {
    const out = new Set<string>();
    for (const m of this.missions) if (this.offer(m.giver, level) === m) out.add(m.giver);
    return out;
  }

  /** The story chapter to play next (lowest unfinished chapter whose requirements are met), or null when done. */
  nextChapter(): Mission | null {
    let best: Mission | null = null;
    for (const m of this.missions) {
      if (m.chapter === undefined || !this.available(m)) continue;
      if (!best || m.chapter < (best.chapter ?? 0)) best = m;
    }
    return best;
  }

  /** Every story chapter is finished. */
  get storyComplete(): boolean {
    return this.missions.every((m) => m.chapter === undefined || this.hasCompleted(m.id));
  }

  start(id: string): MissionEvent[] {
    const mission = this.missions.find((m) => m.id === id);
    if (!mission || this.active || !this.available(mission)) return [];
    this.failed = null;
    this.active = this.fresh(mission, 0);
    return [{ type: 'started', mission, retry: false }, ...this.enterStep()];
  }

  /** The failed mission that can be retried right now, or null. */
  get retryOffer(): RetryOffer | null {
    const f = this.failed;
    if (!f || this.active) return null;
    const { at, inCar } = startPoint(f.mission, f.step);
    return { mission: f.mission, step: f.step, at, inCar, timeLeft: f.timeLeft };
  }

  /**
   * Where the unfinished mission would resume: the running mission's latest checkpoint step, or, after a failure, the
   * retry offer's step until the offer expires or is dismissed. Null when nothing is in progress.
   */
  get checkpoint(): { mission: string; step: number } | null {
    const id = this.checkpointMission;
    return id === null ? null : { mission: id, step: this.checkpointStep };
  }

  /** `checkpoint.mission` without allocating (the save is compared against it every step). */
  get checkpointMission(): string | null {
    return this.active?.mission.id ?? this.failed?.mission.id ?? null;
  }

  /** `checkpoint.step` without allocating; 0 when there is no checkpoint. */
  get checkpointStep(): number {
    return this.active ? this.active.checkpoint : (this.failed?.step ?? 0);
  }

  /**
   * Starts a mission at a saved checkpoint step (after a reload). An unavailable mission starts nothing; a step that
   * is out of range or not a checkpoint falls back to the start.
   */
  resume(id: string, step: number): MissionEvent[] {
    const mission = this.missions.find((m) => m.id === id);
    if (!mission || this.active || !this.available(mission)) return [];
    const ok = Number.isInteger(step) && step > 0 && step < mission.steps.length && !!mission.steps[step]?.checkpoint;
    this.failed = null;
    this.active = this.fresh(mission, ok ? step : 0);
    return [{ type: 'started', mission, retry: true }, ...this.enterStep()];
  }

  /** Restarts the failed mission from its last checkpoint (or its start). */
  retry(): MissionEvent[] {
    const f = this.failed;
    if (!f || this.active) return [];
    this.failed = null;
    this.active = this.fresh(f.mission, f.step);
    return [{ type: 'started', mission: f.mission, retry: true }, ...this.enterStep()];
  }

  /** The requested crew stands in the world (Game placed at least one member). */
  crewPlaced(): void {
    const a = this.active;
    if (a?.spawned) a.seenAlive = true;
  }

  /** Drops the retry offer. */
  dismissRetry(): void {
    this.failed = null;
  }

  /** Dialogue on screen, if the current step is a talk. */
  get dialogue(): DialogueLine | null {
    const a = this.active;
    const step = a ? this.step(a) : null;
    if (!a || !step || step.kind !== 'talk') return null;
    return {
      speaker: step.speaker,
      lineKey: step.lines[a.line] ?? '',
      index: a.line,
      total: step.lines.length,
      inPerson: step.inPerson === true,
    };
  }

  /** Next line (tap / F / Space); finishing the last line advances the job. */
  advanceDialogue(): MissionEvent[] {
    const a = this.active;
    const step = a ? this.step(a) : null;
    if (!a || !step || step.kind !== 'talk') return [];
    a.line++;
    if (a.line < step.lines.length) {
      const line = this.dialogue;
      return line ? [{ type: 'line', line }] : [];
    }
    return this.next(a);
  }

  /** The objective on screen. `world` resolves targets for the marker (null: no marker). */
  objective(world: Pick<MissionWorld, 'resolve' | 'crewAlive'> | null): Objective | null {
    const a = this.active;
    const step = a ? this.step(a) : null;
    if (!a || !step || step.kind === 'talk') return null;
    const base = { carryKey: a.carry, enemiesLeft: null, heatGoal: false, timeLeft: null, carHint: false };
    switch (step.kind) {
      case 'car':
        return {
          ...base,
          textKey: step.objectiveKey,
          target: step.spawn && world ? world.resolve(step.spawn.target) : null,
          carHint: !step.spawn,
        };
      case 'escape':
        return { ...base, textKey: step.objectiveKey, target: null, heatGoal: true };
      case 'eliminate':
        return {
          ...base,
          textKey: step.objectiveKey,
          target: world ? world.resolve(step.target) : null,
          enemiesLeft: a.seenAlive && world ? world.crewAlive : a.spawned ? step.count : null,
        };
      case 'goto':
        return {
          ...base,
          textKey: step.objectiveKey,
          target: world ? world.resolve(step.target) : null,
          timeLeft: step.timeLimit !== undefined ? Math.max(0, step.timeLimit - a.timer) : null,
        };
    }
  }

  update(dt: number, world: MissionWorld): MissionEvent[] {
    if (this.failed && !this.active) {
      this.failed.timeLeft -= dt;
      if (this.failed.timeLeft <= 0) this.failed = null;
    }
    const a = this.active;
    const step = a ? this.step(a) : null;
    if (!a || !step || step.kind === 'talk') return [];
    a.timer += dt;
    switch (step.kind) {
      case 'car':
        return world.inCar ? this.next(a) : [];
      case 'escape':
        return world.heat === 0 ? this.next(a) : [];
      case 'eliminate':
        return this.updateFight(a, step, dt, world);
      case 'goto': {
        if (step.timeLimit !== undefined && a.timer > step.timeLimit) return this.fail('time');
        const vehicleOk = step.vehicle === 'any' || (step.vehicle === 'car') === world.inCar;
        if (!vehicleOk) return [];
        const p = world.resolve(step.target);
        if (!p) return [];
        const near = Math.hypot(p.x - world.x, p.z - world.z) <= step.radius && Math.abs(p.y - world.y) < 4;
        if (!near) return [];
        if (step.carry) a.carry = step.carry;
        return this.next(a);
      }
    }
  }

  /**
   * The mission fails (out of time, or the player was knocked out): nothing is paid, leftover crew is removed and
   * a retry from the last checkpoint is offered for `MISSION_REACH.retrySeconds`.
   */
  fail(reason: FailReason): MissionEvent[] {
    const a = this.active;
    if (!a) return [];
    this.active = null;
    this.failed = { mission: a.mission, step: a.checkpoint, timeLeft: MISSION_REACH.retrySeconds };
    return [{ type: 'clearCrew' }, { type: 'failed', mission: a.mission, reason }];
  }

  /** Gives up the current job (no reward, no retry). */
  abandon(): void {
    this.active = null;
    this.failed = null;
  }

  private available(m: Mission): boolean {
    if (!m.requires.every((r) => this.hasCompleted(r))) return false;
    return !(this.hasCompleted(m.id) && !m.repeatable);
  }

  private fresh(mission: Mission, step: number): Active {
    return {
      mission,
      step,
      line: 0,
      timer: 0,
      carry: carryBefore(mission, step),
      scale: this.hasCompleted(mission.id) ? MISSION_REACH.repeatFactor : 1,
      checkpoint: step,
      spawned: false,
      seenAlive: false,
      sinceSpawn: 0,
    };
  }

  private updateFight(
    a: Active,
    step: Extract<Step, { kind: 'eliminate' }>,
    dt: number,
    world: MissionWorld,
  ): MissionEvent[] {
    if (a.spawned) {
      a.sinceSpawn += dt;
      if (world.crewAlive > 0) a.seenAlive = true;
      if (a.seenAlive && world.crewAlive === 0) return [{ type: 'clearCrew' }, ...this.next(a)];
      // Nobody could be placed (ground not ready): ask again.
      if (!a.seenAlive && a.sinceSpawn > SPAWN_RETRY_SECONDS) a.spawned = false;
      return [];
    }
    const p = world.resolve(step.target);
    if (!p) return [];
    const room = 'interior' in step.target;
    const d = Math.hypot(p.x - world.x, p.z - world.z);
    // Inside a room: only once the player is in it (rooms sit under the street).
    if (d > MISSION_REACH.crewTrigger || (room && Math.abs(p.y - world.y) > 4)) return [];
    a.spawned = true;
    a.sinceSpawn = 0;
    return [
      {
        type: 'spawnCrew',
        request: { target: step.target, at: p, count: step.count, radius: step.radius, boss: step.boss ?? false },
      },
    ];
  }

  private step(a: Active): Step | undefined {
    return a.mission.steps[a.step];
  }

  private next(a: Active): MissionEvent[] {
    a.step++;
    a.line = 0;
    a.timer = 0;
    if (a.step >= a.mission.steps.length) {
      this.active = null;
      const cash = Math.round(a.mission.reward.cash * a.scale);
      const xp = Math.round(a.mission.reward.xp * a.scale);
      return [{ type: 'completed', mission: a.mission, cash, xp }];
    }
    return this.enterStep();
  }

  private enterStep(): MissionEvent[] {
    const a = this.active;
    const step = a ? this.step(a) : null;
    if (!a || !step) return [];
    if (step.checkpoint) a.checkpoint = a.step;
    a.spawned = false;
    a.seenAlive = false;
    a.sinceSpawn = 0;
    if (step.kind === 'escape' && step.heat !== undefined) return [{ type: 'setHeat', level: step.heat }];
    if (step.kind === 'car' && step.spawn) return [{ type: 'spawnCar', ...step.spawn }];
    const line = this.dialogue;
    return line ? [{ type: 'line', line }] : [];
  }
}
