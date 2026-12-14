import { STREET_EVENT_TUNING } from '../../content/streetEvents';
import {
  FARE_LOOKS,
  GUEST_PLACE_IDS,
  JOB_TUNING,
  isRunKind,
  TAXI_AROUND_LINE_KEY,
  TAXI_EXCLUDED_KINDS,
  taxiLineKey,
  type JobKind,
  type RunKind,
} from '../../content/jobs';
import type { GameMode } from '../state/GameStore';
import type { FeatureHost } from './host';
import type { QuietZone, Spot } from './streetEventDirector';

const T = JOB_TUNING;

/** What the director needs to know about the player each step (the feature world has these fields). */
export interface JobPlayer {
  mode: GameMode;
  x: number;
  y: number;
  z: number;
  /** Speed (m/s) of the car while driving. */
  carSpeed: number;
  heat: number;
  knockedOut: boolean;
  travelling: boolean;
  missionActive: boolean;
  indoors: boolean;
  /** A time trial runs (its 3-2-1 or the clock): the mirror of `raceBlocked`. */
  raceActive?: boolean;
}

/** A named map place in world metres (taxi destinations). */
export interface JobPlace {
  readonly id: string;
  readonly nameKey: string;
  readonly kind: string;
  readonly x: number;
  readonly z: number;
}

/** Real places a run may stop at: drops (tea stalls, shops, markets) and the bakeries the bread round starts from. */
export interface JobStops {
  readonly drops: ReadonlyArray<{ readonly x: number; readonly z: number }>;
  readonly bakeries: ReadonlyArray<{ readonly x: number; readonly z: number }>;
}

export type JobPhase = 'idle' | 'gap' | 'pickup' | 'ride' | 'drop';
/** Why a job ended; `sync` (a save was replaced) is silent. */
export type JobEndReason = 'user' | 'mission' | 'heat' | 'down' | 'travel' | 'done' | 'sync';
/** Why a job cannot start now. */
export type JobCantReason = 'mission' | 'heat' | 'down' | 'travel' | 'indoors' | 'quiet' | 'errand' | 'race';

/** What the chip shows; one object reused and handed to the sink every `reportSeconds`. */
export interface JobReadout {
  kind: JobKind;
  goalKey: string;
  /** Place name key (common namespace) filling the goal, or null. */
  placeKey: string | null;
  /** Current drop (1-based) and the number of drops; 0 for the taxi. */
  step: number;
  total: number;
  distance: number;
  /** Seconds left for the current drop; null for the taxi. */
  timeLeft: number | null;
}

/** What a job does to the game; the owner of the director implements it. */
export interface JobSink {
  started(kind: JobKind): void;
  /** Guide the player to `at` (a waypoint), or drop the guide (null) if it is still ours. */
  guide(at: Spot | null): void;
  /** A line spoken by the fare (translation key). */
  line(key: string): void;
  /** A fare was paid (`amount`, plus `extra`: tip or on-time bonus), or a delivery drop. */
  paid(amount: number, extra: number, kind: 'fare' | 'drop'): void;
  /** A whole drop run (all drops) or a guest ride is finished. */
  runDone(kind: JobKind): void;
  ended(reason: JobEndReason): void;
  readout(r: JobReadout): void;
}

/** A point to drive or walk to; far points get snapped onto the pavement once their area is streamed in. */
interface Target extends Spot {
  snapped: boolean;
  /** Snap tries that found no usable pavement. */
  tries: number;
  /** A named place: its coordinates are kept, never jittered. */
  fixed: boolean;
  /** Its height is known (it sat on the pavement); otherwise arrival ignores height. */
  level: boolean;
}

function newTarget(): Target {
  return { x: 0, y: 0, z: 0, snapped: false, tries: 0, fixed: false, level: false };
}

/** IQD for a fare over `distM` metres of straight line, rounded to the pay step. */
export function farePay(distM: number): number {
  const k = T.taxi;
  return Math.round((k.basePay + (k.perKm * distM) / 1000) / k.payStep) * k.payStep;
}

/** Seconds a fare over `distM` is expected to take (with slack). */
export function expectedSeconds(distM: number): number {
  return (distM / T.taxi.expectedSpeed) * T.taxi.slack;
}

/** Tip (IQD) for a fare of `pay` that took `elapsed` seconds over `distM`: none at the expected time, full when quick. */
export function fareTip(pay: number, elapsed: number, distM: number): number {
  const k = T.taxi;
  const ratio = elapsed / expectedSeconds(distM);
  if (ratio >= 1) return 0;
  const frac = ratio <= k.tipFastRatio ? k.tipMax : (k.tipMax * (1 - ratio)) / (1 - k.tipFastRatio);
  return Math.round(pay * frac);
}

/** Seconds allowed for a drop-run leg of `legM` metres. */
export function dropSeconds(legM: number, kind: RunKind = 'delivery'): number {
  return legM / T[kind].pace + T[kind].grace;
}

/** A random place a taxi may go to, `range` metres from (x, z); null when none qualifies. */
export function chooseDestination(
  places: readonly JobPlace[],
  x: number,
  z: number,
  range: readonly [number, number],
  rng: () => number,
): JobPlace | null {
  const ok = places.filter((p) => {
    if (TAXI_EXCLUDED_KINDS.includes(p.kind)) return false;
    const d = Math.hypot(p.x - x, p.z - z);
    return d >= range[0] && d <= range[1];
  });
  return ok.length === 0 ? null : (ok[Math.floor(rng() * ok.length)] ?? null);
}

/**
 * Runs the rides (taxi shift, guest to a landmark) and the drop runs (kulicha, tea tray, bread round; FEATURE_GAP #8) — pure logic, no rendering. One job at a time.
 * Taxi phases: `gap` (waiting for the next fare), `pickup` (a fare waits on the pavement), `ride` (fare aboard,
 * driving to the destination). Delivery has one phase, `drop`. A mission, heat, a knock-out or fast travel end any job.
 */
export class JobDirector {
  kind: JobKind | null = null;
  phase: JobPhase = 'idle';
  /** The waiting fare's spot (valid in `pickup`). */
  readonly fare: Spot = { x: 0, y: 0, z: 0 };
  /** Index into `FARE_LOOKS` of the current fare. */
  look = 0;
  /** Where the current fare / drop is going (valid in `ride` and `drop`). */
  readonly target: Target = newTarget();
  /** The destination place of the current ride (null: a pavement point). */
  place: JobPlace | null = null;
  /** The current drop (0-based). */
  drop = 0;
  /** The bread round is still on its way to the bakery (no drop yet). */
  loading = false;
  private gapIn = 0;
  private waitClock = 0;
  private hold = 0;
  private clock = 0;
  private limit = 0;
  private rideDist = 0;
  private reportIn = 0;
  private resolveIn = 0;
  private readonly guestPlaces: readonly JobPlace[];
  private readonly read: JobReadout = {
    kind: 'taxi',
    goalKey: '',
    placeKey: null,
    step: 0,
    total: 0,
    distance: 0,
    timeLeft: null,
  };

  constructor(
    private readonly spots: Pick<FeatureHost, 'pavement' | 'settled' | 'inCity'>,
    private readonly sink: JobSink,
    private readonly places: readonly JobPlace[],
    private readonly zones: readonly QuietZone[],
    private readonly rng: () => number,
    private readonly stops: JobStops = { drops: [], bakeries: [] },
  ) {
    this.guestPlaces = places.filter((p) => GUEST_PLACE_IDS.includes(p.id));
  }

  get active(): boolean {
    return this.kind !== null;
  }

  /** Why a job can't start now (null: it can). `errand`: a street-event errand is running. */
  cantStart(p: JobPlayer, errand: boolean): JobCantReason | null {
    if (p.missionActive) return 'mission';
    if (p.raceActive === true) return 'race';
    if (p.heat > 0) return 'heat';
    if (p.knockedOut) return 'down';
    if (p.travelling) return 'travel';
    if (p.indoors) return 'indoors';
    // CLAUDE.md §11: no job starts at a mosque, shrine, the Citadel or a memorial. Only the protected circle
    // itself counts here, not the drop-off margin, so the Shar Park spawn below the Citadel can still start jobs.
    if (this.inZone(p.x, p.z, STREET_EVENT_TUNING.quietMargin)) return 'quiet';
    return errand ? 'errand' : null;
  }

  /** Starts `kind`, ending any running job first; the reason it can't start, or null once it did. */
  start(kind: JobKind, p: JobPlayer, errand: boolean): JobCantReason | null {
    const why = this.cantStart(p, errand);
    if (why) return why;
    if (this.active) this.end('sync');
    this.kind = kind;
    this.reportIn = 0;
    this.resolveIn = 0;
    if (!isRunKind(kind)) {
      this.phase = 'gap';
      this.gapIn = T.taxi.firstFare;
    } else {
      this.phase = 'drop';
      this.drop = 0;
      this.loading = kind === 'bread' && this.toBakery(p.x, p.y, p.z);
      if (!this.loading) this.nextDrop(p.x, p.y, p.z, kind);
    }
    // After the setup, so the sink's first readout knows whether the bread round is still loading.
    this.sink.started(kind);
    return null;
  }

  /** Ends the running job (`sync` is silent); no-op when idle. */
  end(reason: JobEndReason): void {
    if (this.kind === null) return;
    this.sink.guide(null);
    this.kind = null;
    this.phase = 'idle';
    this.place = null;
    this.hold = 0;
    this.loading = false;
    this.sink.ended(reason);
  }

  /** Where the marker floats: the waiting fare, or the destination / drop. */
  markerSpot(): Spot | null {
    if (this.phase === 'pickup') return this.fare;
    if (this.phase === 'ride' || this.phase === 'drop') return this.target;
    return null;
  }

  /** The fare standing on the pavement (look index and spot), null otherwise. */
  figure(): { look: number; spot: Spot } | null {
    return this.phase === 'pickup' ? { look: this.look, spot: this.fare } : null;
  }

  step(dt: number, p: JobPlayer): void {
    if (this.kind === null) return;
    if (p.missionActive) return this.end('mission');
    if (p.heat > 0) return this.end('heat');
    if (p.knockedOut) return this.end('down');
    if (p.travelling) return this.end('travel');
    if (isRunKind(this.kind)) this.stepDelivery(dt, p, this.kind);
    else this.stepTaxi(dt, p);
  }

  private stepTaxi(dt: number, p: JobPlayer): void {
    const k = T.taxi;
    const driving = p.mode === 'drive';
    if (this.phase === 'gap') {
      if (!driving) return this.report(dt, 'job.goal.needCar', 0);
      this.gapIn -= dt;
      if (this.gapIn <= 0) this.spawnFare(p);
      return this.report(dt, this.kind === 'guest' ? 'job.goal.guestWait' : 'job.goal.nextFare', 0);
    }
    if (this.phase === 'pickup') {
      this.waitClock += dt;
      const d = Math.hypot(p.x - this.fare.x, p.z - this.fare.z);
      if (this.waitClock > k.fareWaitSeconds || d > k.fareGiveUpDistance) {
        this.toGap();
        return;
      }
      if (!driving) return this.report(dt, 'job.goal.needCar', d);
      const near = d <= k.pickupReach && Math.abs(p.y - this.fare.y) <= T.levelTolerance;
      this.hold = near && p.carSpeed < k.stopSpeed ? this.hold + dt : 0;
      if (this.hold >= k.holdSeconds) return this.board(p);
      return this.report(dt, this.kind === 'guest' ? 'job.goal.pickupGuest' : 'job.goal.pickup', d);
    }
    if (!driving) {
      this.sink.line('job.taxi.walkOut');
      this.sink.guide(null);
      this.toGap();
      return;
    }
    this.clock += dt;
    this.resolve(dt, p);
    const d = Math.hypot(p.x - this.target.x, p.z - this.target.z);
    const here = this.target.snapped && d <= k.arriveReach && this.atLevel(p.y);
    this.hold = here && p.carSpeed < k.stopSpeed ? this.hold + dt : 0;
    if (this.hold >= k.holdSeconds) return this.arrive();
    this.report(dt, this.place ? 'job.goal.toPlace' : 'job.goal.toAround', d);
  }

  private toGap(): void {
    this.phase = 'gap';
    this.hold = 0;
    this.place = null;
    this.gapIn = T.taxi.nextFare[0] + this.rng() * (T.taxi.nextFare[1] - T.taxi.nextFare[0]);
  }

  /** A fare appears on the pavement around the player; retried shortly when no pavement is streamed in there. */
  private spawnFare(p: JobPlayer): void {
    const k = T.taxi;
    for (let i = 0; i < T.attempts; i++) {
      const angle = this.rng() * Math.PI * 2;
      const d = k.fareSpawn[0] + this.rng() * (k.fareSpawn[1] - k.fareSpawn[0]);
      const cx = p.x + Math.cos(angle) * d;
      const cz = p.z + Math.sin(angle) * d;
      if (!this.spots.settled(cx, cz)) continue;
      const s = this.spots.pavement(cx, cz, T.snapRadius);
      if (!s || this.inZone(s.x, s.z)) continue;
      if (Math.hypot(s.x - p.x, s.z - p.z) < k.fareSpawn[0] * 0.6) continue;
      this.fare.x = s.x;
      this.fare.y = s.y;
      this.fare.z = s.z;
      this.look = Math.floor(this.rng() * FARE_LOOKS.length);
      this.phase = 'pickup';
      this.waitClock = 0;
      this.hold = 0;
      this.reportIn = 0;
      return;
    }
    this.gapIn = T.retrySeconds;
  }

  /** The fare gets in: a destination is chosen, said aloud and set as the waypoint. */
  private board(p: JobPlayer): void {
    const k = T.taxi;
    const guest = this.kind === 'guest';
    const place = guest
      ? chooseDestination(this.guestPlaces, this.fare.x, this.fare.z, T.guest.destRange, this.rng)
      : chooseDestination(this.places, this.fare.x, this.fare.z, k.destRange, this.rng);
    const t = this.target;
    t.snapped = false;
    t.tries = 0;
    this.place = place;
    if (place) {
      t.x = place.x;
      t.z = place.z;
      t.fixed = true;
    } else {
      t.x = this.fare.x;
      t.z = this.fare.z;
      for (let i = 0; i < T.attempts; i++) {
        const angle = this.rng() * Math.PI * 2;
        const d = k.fallbackRange[0] + this.rng() * (k.fallbackRange[1] - k.fallbackRange[0]);
        const x = this.fare.x + Math.cos(angle) * d;
        const z = this.fare.z + Math.sin(angle) * d;
        if (!this.spots.inCity(x, z)) continue;
        t.x = x;
        t.z = z;
        break;
      }
      t.fixed = false;
    }
    t.level = false;
    t.y = p.y;
    this.rideDist = Math.hypot(t.x - this.fare.x, t.z - this.fare.z);
    this.phase = 'ride';
    this.clock = 0;
    this.hold = 0;
    this.reportIn = 0;
    this.resolveIn = 0;
    this.sink.line(place ? taxiLineKey(place.id) : TAXI_AROUND_LINE_KEY);
    this.sink.guide(t);
    // The chip must not keep "pick up your guest" until the next step.
    this.report(0, place ? 'job.goal.toPlace' : 'job.goal.toAround', this.rideDist);
  }

  /** The player is at the target's level (or its level is unknown: it never sat on the pavement). */
  private atLevel(y: number): boolean {
    return !this.target.level || Math.abs(y - this.target.y) <= T.levelTolerance;
  }

  private arrive(): void {
    const guest = this.kind === 'guest';
    const fare = farePay(this.rideDist);
    const pay = guest ? Math.round((fare * T.guest.payFactor) / T.taxi.payStep) * T.taxi.payStep : fare;
    this.sink.paid(pay, fareTip(pay, this.clock, this.rideDist), 'fare');
    this.sink.guide(null);
    if (!guest) return this.toGap();
    this.sink.runDone('guest');
    this.end('done');
  }

  private stepDelivery(dt: number, p: JobPlayer, kind: RunKind): void {
    const k = T[kind];
    this.clock += dt;
    this.resolve(dt, p);
    const d = Math.hypot(p.x - this.target.x, p.z - this.target.z);
    if (k.footOnly && p.mode !== 'foot') return this.report(dt, 'job.goal.onFoot', d);
    const stopped = p.mode === 'foot' || (p.mode === 'drive' && p.carSpeed < k.stopSpeed);
    if (this.target.snapped && d <= k.reach && stopped && this.atLevel(p.y)) {
      if (this.loading) {
        this.loading = false;
        this.sink.line('job.bread.loaded');
        this.nextDrop(this.target.x, this.target.y, this.target.z, kind);
        return;
      }
      const onTime = this.clock <= this.limit;
      this.sink.paid(k.dropPay, onTime ? k.onTimeBonus : 0, 'drop');
      this.drop++;
      if (this.drop >= k.drops) {
        this.sink.runDone(kind);
        return this.end('done');
      }
      this.nextDrop(this.target.x, this.target.y, this.target.z, kind);
      return;
    }
    this.report(dt, this.loading ? 'job.goal.bakery' : 'job.goal.drop', d);
  }

  /** A random stop from `list` within `range` of (x, z), off the protected zones; null when none qualifies. */
  private pickStop(
    list: JobStops['drops'],
    x: number,
    z: number,
    range: readonly [number, number],
  ): { x: number; z: number } | null {
    const ok = list.filter((s) => {
      const d = Math.hypot(s.x - x, s.z - z);
      return d >= range[0] && d <= range[1] && !this.inZone(s.x, s.z);
    });
    return ok.length === 0 ? null : (ok[Math.floor(this.rng() * ok.length)] ?? null);
  }

  /** Guides to the nearest bakery off the zones; false when none is within reach (the round starts loaded). */
  private toBakery(x: number, y: number, z: number): boolean {
    let best: { x: number; z: number } | null = null;
    let bestD = T.stops.bakeryMax;
    for (const b of this.stops.bakeries) {
      const d = Math.hypot(b.x - x, b.z - z);
      if (d <= bestD && !this.inZone(b.x, b.z)) {
        best = b;
        bestD = d;
      }
    }
    if (!best) return false;
    this.aim(best.x, y, best.z, true, dropSeconds(bestD, 'bread'));
    return true;
  }

  /** Sets the run's target and clock and guides there. */
  private aim(x: number, y: number, z: number, fixed: boolean, limit: number): void {
    const t = this.target;
    t.x = x;
    t.y = y;
    t.z = z;
    t.snapped = false;
    t.tries = 0;
    t.fixed = fixed;
    t.level = false;
    this.clock = 0;
    this.limit = limit;
    this.reportIn = 0;
    this.resolveIn = 0;
    this.sink.guide(t);
  }

  /** Picks the next drop (a real stop for tea and bread, else `legRange` metres from (x, z)) and guides there. */
  private nextDrop(x: number, y: number, z: number, kind: RunKind): void {
    const k = T[kind];
    const stop = kind === 'delivery' ? null : this.pickStop(this.stops.drops, x, z, T.stops[kind]);
    if (stop) return this.aim(stop.x, y, stop.z, true, dropSeconds(Math.hypot(stop.x - x, stop.z - z), kind));
    let px = x;
    let pz = z;
    for (let i = 0; i < T.attempts; i++) {
      const angle = this.rng() * Math.PI * 2;
      const d = k.legRange[0] + this.rng() * (k.legRange[1] - k.legRange[0]);
      const cx = x + Math.cos(angle) * d;
      const cz = z + Math.sin(angle) * d;
      // Never outside the city (no pavement ever streams in there).
      if (!this.spots.inCity(cx, cz)) continue;
      px = cx;
      pz = cz;
      if (!this.inZone(px, pz)) break;
    }
    this.aim(px, y, pz, false, dropSeconds(Math.hypot(px - x, pz - z), kind));
  }

  /**
   * Far targets are raw points; once their area is streamed in and they are near enough, they snap onto the pavement
   * (a point with no pavement is jittered a few times, then kept). The guide follows the move.
   */
  private resolve(dt: number, p: JobPlayer): void {
    const t = this.target;
    if (t.snapped) return;
    t.y = p.y;
    this.resolveIn -= dt;
    if (this.resolveIn > 0) return;
    this.resolveIn = T.resolveSeconds;
    if (Math.hypot(p.x - t.x, p.z - t.z) > T.resolveDistance || !this.spots.settled(t.x, t.z)) return;
    const s = this.spots.pavement(t.x, t.z, T.resolveRadius);
    // A named place is where the fare wants to go, quiet zone or not (a drop-off there is harmless); only random
    // points avoid the zones.
    if (s && (t.fixed || !this.inZone(s.x, s.z))) {
      t.x = s.x;
      t.y = s.y;
      t.z = s.z;
      t.level = true;
      t.snapped = true;
      this.sink.guide(t);
      return;
    }
    t.tries++;
    if (t.fixed || t.tries >= T.resolveRetries) {
      t.snapped = true;
      return;
    }
    t.x += (this.rng() * 2 - 1) * T.jitterM;
    t.z += (this.rng() * 2 - 1) * T.jitterM;
    this.sink.guide(t);
  }

  private inZone(x: number, z: number, shrink = 0): boolean {
    for (const q of this.zones) if (Math.hypot(x - q.x, z - q.z) < q.radius - shrink) return true;
    return false;
  }

  private report(dt: number, goalKey: string, distance: number): void {
    this.reportIn -= dt;
    if (this.reportIn > 0) return;
    this.reportIn = T.reportSeconds;
    const r = this.read;
    r.kind = this.kind ?? 'taxi';
    r.goalKey = goalKey;
    const run = this.kind !== null && isRunKind(this.kind) ? this.kind : null;
    r.placeKey = !run && this.phase === 'ride' && this.place ? this.place.nameKey : null;
    r.step = run ? this.drop + 1 : 0;
    r.total = run ? T[run].drops : 0;
    r.distance = distance;
    r.timeLeft = run ? Math.max(0, this.limit - this.clock) : null;
    this.sink.readout(r);
  }
}
