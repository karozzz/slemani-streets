import {
  EVENT_KINDS,
  STREET_EVENT_KINDS,
  STREET_EVENT_TUNING,
  type EventPerson,
  type StreetEventKind,
} from '../../content/streetEvents';
import type { GameMode } from '../state/GameStore';
import type { FeatureHost } from './host';

/** A point on the ground. */
export interface Spot {
  x: number;
  y: number;
  z: number;
}

/** What the director needs to know about the player each step (the feature world has these fields). */
export interface EventPlayer {
  mode: GameMode;
  x: number;
  y: number;
  z: number;
  heat: number;
  knockedOut: boolean;
  travelling: boolean;
  missionActive: boolean;
  indoors: boolean;
  /** A side job (taxi, delivery) is running: no street events meanwhile (filled by the feature hub). */
  jobActive?: boolean;
}

/** A circle where nothing happens (world metres). */
export interface QuietZone {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** What an event does to the game; the owner of the director implements it. */
export interface EventSink {
  /** A line spoken by a person (`nameKey`) or a plain notice (`null`). */
  say(nameKey: string | null, lineKey: string): void;
  /** The elder's tea was accepted: heal and count it. */
  teaServed(): void;
  /** An errand began: guide the player to `at`. */
  errandStarted(at: Spot): void;
  /** The errand was completed: pay `reward`, count the help and drop the guide. */
  errandDone(reward: number): void;
  /** The errand ended without being completed: drop the guide if it is still ours. */
  errandEnded(): void;
  /** Objective text while carrying (`goalKey` null: nothing to show) with the live distance in metres. */
  objective(goalKey: string | null, distance: number): void;
}

export type EventPhase = 'wait' | 'seek' | 'carry' | 'linger';

/** Where the next event is retried after a spawn found no pavement (s of eligible roaming). */
const RETRY_SECONDS = 10;
/** Feet this far above or below a spot (m) are on another level and don't count as reaching it. */
const LEVEL_TOLERANCE = 3;

/**
 * Chooses and runs "kindness on the street" events (FEATURE_GAP #6) — pure logic, no rendering. One event at a time;
 * the first after `firstDelay` seconds of eligible roaming, then a seeded random cooldown. Eligible means: on foot,
 * outside interiors, no mission, no heat, not knocked out, not fast travelling, and not near a quiet zone (a
 * mosque, church, shrine or memorial from `LANDMARKS`). Phases: `seek` (a person or a lost wallet waits to be met), `carry` (an errand to a
 * neighbour, guided by the waypoint), `linger` (the person stays a moment after tea or thanks).
 */
export class StreetEventDirector {
  phase: EventPhase = 'wait';
  kind: StreetEventKind | null = null;
  /** The first figure's spot (elder, shopkeeper, wallet); valid in `seek` (and in `linger` for tea). */
  readonly first: Spot = { x: 0, y: 0, z: 0 };
  /** The errand recipient's spot; valid in `carry` and `linger`. */
  readonly target: Spot = { x: 0, y: 0, z: 0 };
  private waitIn: number = STREET_EVENT_TUNING.firstDelay;
  private clock = 0;
  private lingerIn = 0;
  private reportIn = 0;
  private readonly reserved: Spot = { x: 0, y: 0, z: 0 };
  private hasReserved = false;

  constructor(
    private readonly spots: Pick<FeatureHost, 'pavement' | 'settled'>,
    private readonly sink: EventSink,
    private readonly zones: readonly QuietZone[],
    private readonly rng: () => number,
  ) {}

  /** True inside a quiet zone. */
  inZone(x: number, z: number): boolean {
    for (const q of this.zones) if (Math.hypot(x - q.x, z - q.z) < q.radius) return true;
    return false;
  }

  /** Whether the player may be offered an event now. */
  eligible(p: EventPlayer): boolean {
    return (
      p.mode === 'foot' &&
      !p.missionActive &&
      p.heat <= 0 &&
      !p.knockedOut &&
      !p.travelling &&
      !p.indoors &&
      p.jobActive !== true &&
      !this.inZone(p.x, p.z)
    );
  }

  /** Who is standing in the world now, and where (null: nobody of that kind). */
  figure(person: EventPerson): Spot | null {
    const def = this.kind ? EVENT_KINDS[this.kind] : null;
    if (!def) return null;
    if (this.phase === 'seek' || (this.phase === 'linger' && !def.recipient))
      return def.first === person ? this.first : null;
    if (this.phase === 'carry' || this.phase === 'linger') return def.recipient === person ? this.target : null;
    return null;
  }

  /** The lost wallet's spot while it lies on the pavement. */
  wallet(): Spot | null {
    return this.phase === 'seek' && this.kind && EVENT_KINDS[this.kind].first === null ? this.first : null;
  }

  /** Where the teal marker floats: the person or wallet to go to. */
  markerSpot(): Spot | null {
    if (this.phase === 'seek') return this.first;
    if (this.phase === 'carry') return this.target;
    return null;
  }

  step(dt: number, p: EventPlayer): void {
    switch (this.phase) {
      case 'wait':
        if (!this.eligible(p)) return;
        this.waitIn -= dt;
        if (this.waitIn <= 0) this.start(this.pickKind(), p);
        return;
      case 'seek':
        this.stepSeek(dt, p);
        return;
      case 'carry':
        this.stepCarry(dt, p);
        return;
      case 'linger':
        this.lingerIn -= dt;
        if (this.lingerIn <= 0 || p.missionActive) this.finish();
        return;
    }
  }

  /** Probe / e2e: ends whatever runs and starts `kind` at once; false when no spot was found. */
  force(kind: StreetEventKind, p: EventPlayer): boolean {
    this.cancel();
    return this.start(kind, p);
  }

  /** Drops the running event without a word (a mission began, the game reset). */
  cancel(): void {
    if (this.phase === 'carry') this.sink.errandEnded();
    if (this.phase === 'carry' || this.phase === 'linger') this.sink.objective(null, 0);
    this.finish();
  }

  private pickKind(): StreetEventKind {
    let total = 0;
    for (const k of STREET_EVENT_KINDS) total += EVENT_KINDS[k].weight;
    let r = this.rng() * total;
    for (const k of STREET_EVENT_KINDS) {
      r -= EVENT_KINDS[k].weight;
      if (r < 0) return k;
    }
    return STREET_EVENT_KINDS[0] as StreetEventKind;
  }

  /** Looks for pavement around the player at a random direction and a distance in `range`. */
  private findSpot(p: EventPlayer, range: readonly [number, number], loaded: boolean, out: Spot): boolean {
    const t = STREET_EVENT_TUNING;
    for (let i = 0; i < t.attempts; i++) {
      const angle = this.rng() * Math.PI * 2;
      const d = range[0] + this.rng() * (range[1] - range[0]);
      const cx = p.x + Math.cos(angle) * d;
      const cz = p.z + Math.sin(angle) * d;
      if (loaded && !this.spots.settled(cx, cz)) continue;
      const s = this.spots.pavement(cx, cz, t.snapRadius);
      if (!s || this.inZone(s.x, s.z)) continue;
      if (Math.hypot(s.x - p.x, s.z - p.z) < range[0] * 0.6) continue;
      out.x = s.x;
      out.y = s.y;
      out.z = s.z;
      return true;
    }
    return false;
  }

  private start(kind: StreetEventKind, p: EventPlayer): boolean {
    const t = STREET_EVENT_TUNING;
    const def = EVENT_KINDS[kind];
    this.hasReserved = false;
    if (!this.findSpot(p, t.nearSpawn, true, this.first)) {
      this.waitIn = RETRY_SECONDS;
      return false;
    }
    if (def.recipient) this.hasReserved = this.findSpot(p, t.errandSpawn, false, this.reserved);
    if (def.recipient && !this.hasReserved) {
      this.waitIn = RETRY_SECONDS;
      return false;
    }
    this.kind = kind;
    this.phase = 'seek';
    this.clock = 0;
    return true;
  }

  private stepSeek(dt: number, p: EventPlayer): void {
    const t = STREET_EVENT_TUNING;
    const kind = this.kind;
    if (!kind) return this.finish();
    this.clock += dt;
    const d = Math.hypot(p.x - this.first.x, p.z - this.first.z);
    const lost = p.mode !== 'foot' || p.missionActive || p.heat > 0 || p.knockedOut || p.travelling || p.indoors;
    if (lost || this.inZone(p.x, p.z) || this.clock > t.seekSeconds || d > t.seekGiveUpDistance) return this.finish();
    const def = EVENT_KINDS[kind];
    const reach = def.first === null ? t.walletReach : t.reach;
    if (d > reach || Math.abs(p.y - this.first.y) > LEVEL_TOLERANCE) return;
    if (def.contactLineKey) this.sink.say(def.firstNameKey, def.contactLineKey);
    if (!def.recipient) {
      this.sink.teaServed();
      this.phase = 'linger';
      this.lingerIn = t.lingerSeconds;
      return;
    }
    if (!this.findSpot(p, t.errandSpawn, false, this.target)) {
      this.target.x = this.reserved.x;
      this.target.y = this.reserved.y;
      this.target.z = this.reserved.z;
    }
    this.phase = 'carry';
    this.clock = 0;
    this.reportIn = 0;
    this.sink.errandStarted(this.target);
  }

  private stepCarry(dt: number, p: EventPlayer): void {
    const t = STREET_EVENT_TUNING;
    const kind = this.kind;
    if (!kind) return this.finish();
    const def = EVENT_KINDS[kind];
    if (p.missionActive || p.knockedOut) return this.cancel();
    this.clock += dt;
    const d = Math.hypot(p.x - this.target.x, p.z - this.target.z);
    if (this.clock > t.errandSeconds || d > t.errandGiveUpDistance) {
      this.sink.say(null, 'event.gaveUp');
      return this.cancel();
    }
    if (d <= t.reach && p.mode === 'foot' && Math.abs(p.y - this.target.y) <= LEVEL_TOLERANCE) {
      if (def.thanksLineKey) this.sink.say(def.recipientNameKey, def.thanksLineKey);
      this.sink.errandDone(t.reward);
      this.sink.objective(null, 0);
      this.phase = 'linger';
      this.lingerIn = t.lingerSeconds;
      return;
    }
    this.reportIn -= dt;
    if (this.reportIn <= 0) {
      this.reportIn = t.reportSeconds;
      this.sink.objective(def.goalKey, d);
    }
  }

  private finish(): void {
    const t = STREET_EVENT_TUNING;
    this.phase = 'wait';
    this.kind = null;
    this.hasReserved = false;
    this.waitIn = t.cooldown[0] + this.rng() * (t.cooldown[1] - t.cooldown[0]);
  }
}
