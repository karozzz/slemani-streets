import { MILESTONES, STAT_TUNING, type Milestone, type StatId } from '../../content/features';
import type { FeatureSave } from '../../content/features';
import type { PlayerProgress } from '../state/PlayerProgress';
import { gameStore, type GameMode, type MapPoint } from '../state/GameStore';
import { FeatureLedger } from './FeatureLedger';
import { featureStore, liveCrowdSpots, liveFeatureBlips, type PlaceNear } from './featureStore';
import { Shops } from './Shops';
import { SpeedFilter, TravelMeter } from './travelMeter';
import { MISSIONS } from '../../content/missions';
import { PICKUP_RULES } from '../../content/pickups';
import type { GameHost, ModuleHost } from './host';
import type { CameraPose, FeatureAction, FeatureModule, FeaturePrompt, PhotoShotView, StartPoint } from './module';
import { createModules } from './moduleRegistry';
import { Pickups } from './Pickups';
import { PoemPages, pageKey } from './PoemPages';
import { POEM_PAGES, type PoetId } from '../../content/poemPages';
import type { StreetEventKind } from '../../content/streetEvents';
import { StreetEvents } from './StreetEvents';
import { Jobs } from './Jobs';
import { raceHud } from './modules/races';
import type { JobKind } from '../../content/jobs';

/** What the game tells the feature layer every fixed step (one object, refilled by the game each step). */
export interface FeatureWorld {
  mode: GameMode;
  x: number;
  /** Feet height (on foot) or car height. */
  y: number;
  z: number;
  /** Speed (m/s) of the car while driving. */
  carSpeed: number;
  heat: number;
  /** Police searches that ran out so far (a running counter; the hub counts its increments). */
  escapes: number;
  knockedOut: boolean;
  /** Fast travel in progress (nothing counts). */
  travelling: boolean;
  /** A story chapter or side job is running. */
  missionActive: boolean;
  /** The player is inside an interior room. */
  indoors: boolean;
  /** Set by the hub each step: a side job runs, so street events wait. */
  jobActive?: boolean;
  /** Set by the hub each step: a street errand (carry a parcel to someone) runs. */
  errandActive?: boolean;
  /** Clock hour, 0–24. */
  hour: number;
  /** Horizontal speed (m/s) on foot or in the car. */
  speed: number;
  /**
   * On foot: the body's gait phase (rad, growing; a foot lands at π/2 + kπ), so footsteps sound when a foot is seen
   * landing. Missing or NaN otherwise.
   */
  gaitPhase?: number;
  /** Facing (radians, as `OnFootPlayer.yaw`): the body on foot, the car while driving. */
  yaw: number;
}

const PUBLISH_SECONDS = 0.5;
/** Dominoes are offered within this distance (m) of a teahouse tea spot. */
const TEAHOUSE_RADIUS = 10;

/**
 * Open-world feature layer (ADR-036). Owns the ledger (stats, milestones, found one-offs), writes it into
 * `PlayerProgress.extras` (immediately for unlocks, at most every `flushSeconds` for distance), and publishes a UI
 * snapshot to `featureStore`. A save loaded from elsewhere (sign-in, new game) replaces `progress.extras`; the hub
 * notices the new object and starts over from it, so it never writes stale data back.
 */
export class FeatureHub {
  private ledger: FeatureLedger;
  /** The extras object last read from or written to progress. */
  private synced: FeatureSave | null;
  private savedVersion = 0;
  private publishedVersion = -1;
  private flushIn: number = STAT_TUNING.flushSeconds;
  private publishIn = 0;
  private unlockId = 0;
  private wasDown = false;
  private readonly travel = new TravelMeter(STAT_TUNING.teleportM);
  private readonly speed = new SpeedFilter(0.4);
  private pickups: Pickups | null = null;
  private shops: Shops | null = null;
  private pages: PoemPages | null = null;
  private events: StreetEvents | null = null;
  private jobs: Jobs | null = null;
  private lastWorld: FeatureWorld | null = null;
  private pageId = 0;
  private host: GameHost | null = null;
  /** Each module's slice, checked against its schema once per loaded save. */
  private readonly slices = new Map<string, unknown>();
  /** The module whose place / prompt is the one showing (B and F go to it). */
  private placeOwner: FeatureModule | null = null;
  private promptOwner: FeatureModule | null = null;
  /** `modules` in the order their places are asked (`placeLast` ones at the end). */
  private readonly placeOrder: readonly FeatureModule[];
  private blipsIn = 0;
  private pickupId = 0;
  private lastEscapes: number | null = null;

  constructor(
    private readonly progress: PlayerProgress,
    private readonly modules: readonly FeatureModule[] = createModules(),
  ) {
    this.placeOrder = [...modules.filter((m) => !m.placeLast), ...modules.filter((m) => m.placeLast)];
    this.synced = progress.extras;
    this.ledger = this.ledgerFor(this.synced);
    this.publish();
  }

  /**
   * A ledger for a save's extras. A save from before the feature layer gets its finished chapters and side jobs
   * counted from the missions it completed, so milestones for them stay reachable.
   */
  private ledgerFor(save: FeatureSave | null): FeatureLedger {
    const ledger = new FeatureLedger(save);
    if (save) return ledger;
    for (const m of MISSIONS) {
      if (this.progress.hasCompleted(m.id)) ledger.add(m.chapter !== undefined ? 'chapters' : 'sideJobs', 1);
    }
    ledger.checkMilestones(MILESTONES);
    return ledger;
  }

  /** Gives the hub the world (scene root, map, player effects); world features start once bound. */
  bind(host: GameHost): void {
    this.pickups?.dispose();
    this.pickups = new Pickups(host);
    this.shops?.dispose();
    this.shops = new Shops(host, host.root);
    this.pages?.dispose();
    this.pages = new PoemPages(host, (key) => this.ledger.hasFound(key));
    this.events?.dispose();
    this.events = new StreetEvents(host, (id, n) => this.record(id, n), Math.floor(Math.random() * 0x7fffffff));
    this.jobs?.dispose();
    this.jobs = new Jobs(host, (id, n) => this.record(id, n), Math.floor(Math.random() * 0x7fffffff), {
      // Not a module, so the slice is read raw and checked by `jobSliceOf` on every read (a few times per job).
      load: () => this.data.slice('jobs'),
      store: (s) => {
        this.data.setSlice('jobs', s);
        this.flush(false);
      },
    });
    this.host = host;
    for (const m of this.modules) {
      m.dispose?.();
      m.bind(this.moduleHost(m, host));
    }
  }

  /** A module's door into the game: the game's calls plus its own stats, found keys and save slice. */
  private moduleHost(m: FeatureModule, host: GameHost): ModuleHost {
    return {
      ...host,
      stat: (id) => this.data.stat(id),
      record: (id, n) => this.record(id, n),
      setStat: (id, v) => {
        this.data.set(id, v);
        this.unlockReached();
        this.flush(false);
        this.publish();
      },
      hasFound: (key) => this.data.hasFound(key),
      markFound: (key) => this.markFound(key),
      foundCount: (kind) => this.data.foundCount(kind),
      openTeaNear: (x, z, radius) => this.pickups?.nearestTea(x, z, radius, true) ?? null,
      slice: () => this.sliceOf(m),
      setSlice: (value) => {
        const spec = m.save;
        if (!spec) throw new Error(`feature module ${m.id} has no save slice`);
        const checked = spec.schema.parse(value);
        this.data.setSlice(m.id, checked);
        this.slices.set(m.id, checked);
        this.flush(false);
      },
    };
  }

  /**
   * A module's slice from the save, checked against its schema (saves are untrusted: edited, from an older build or
   * damaged). A bad slice falls back to the module's initial value and is logged; the rest of the save is kept.
   */
  private sliceOf(m: FeatureModule): unknown {
    const spec = m.save;
    if (!spec) throw new Error(`feature module ${m.id} has no save slice`);
    if (this.slices.has(m.id)) return this.slices.get(m.id);
    const raw = this.data.slice(m.id);
    let value: unknown = spec.initial;
    if (raw !== undefined) {
      const parsed = spec.schema.safeParse(raw);
      if (parsed.success) value = parsed.data;
      else console.warn(`feature module ${m.id}: saved slice rejected, starting fresh`, parsed.error.issues);
    }
    this.slices.set(m.id, value);
    return value;
  }

  /** Probe: the running side job (kind, phase, where the fare / next drop is as lat/lon, last payout). */
  get jobProbe(): {
    kind: JobKind | null;
    phase: string;
    drop: number;
    /** Where the player is (lat/lon). */
    at: { lat: number; lon: number } | null;
    fare: { lat: number; lon: number } | null;
    target: { lat: number; lon: number } | null;
    pay: number;
    waypoint: MapPoint | null;
  } {
    const host = this.host;
    if (!this.jobs || !host)
      return { kind: null, phase: 'idle', drop: 0, at: null, fare: null, target: null, pay: 0, waypoint: null };
    const p = this.jobs.probe;
    return {
      kind: p.kind,
      phase: p.phase,
      drop: p.drop,
      at: this.lastWorld ? host.toGeo(this.lastWorld.x, this.lastWorld.z) : null,
      fare: p.fare ? host.toGeo(p.fare.x, p.fare.z) : null,
      target: p.target ? host.toGeo(p.target.x, p.target.z) : null,
      pay: this.jobs.lastPay,
      waypoint: gameStore.getState().waypoint,
    };
  }

  /** The Jobs app: starts a side job unless something blocks it (the chip says what). A waiting street person leaves. */
  startJob(kind: JobKind): boolean {
    const w = this.lastWorld;
    if (!this.jobs || !w) return false;
    const events = this.events?.director;
    const raceActive = raceHud.getState().phase !== 'idle';
    if (!this.jobs.start(kind, { ...w, raceActive }, events?.phase === 'carry')) return false;
    if (events && events.phase !== 'wait') events.cancel();
    return true;
  }

  /** The Jobs app ends the running side job ('user'); taking off in fly mode ends it as travel. */
  endJob(reason: 'user' | 'travel' = 'user'): void {
    const d = this.jobs?.director;
    if (d?.active) d.end(reason);
  }

  /** Probe: the running street event (kind, phase, where to go as lat/lon). */
  get eventProbe(): {
    kind: StreetEventKind | null;
    phase: string;
    first: { lat: number; lon: number } | null;
    target: { lat: number; lon: number } | null;
    waypoint: MapPoint | null;
  } {
    const host = this.host;
    if (!this.events || !host) return { kind: null, phase: 'wait', first: null, target: null, waypoint: null };
    const p = this.events.probe;
    return {
      kind: p.kind,
      phase: p.phase,
      first: p.first ? host.toGeo(p.first.x, p.first.z) : null,
      target: p.at ? host.toGeo(p.at.x, p.at.z) : null,
      waypoint: gameStore.getState().waypoint,
    };
  }

  /** Probe / e2e: starts a street event of `kind` now (needs a step since the last world update). */
  forceEvent(kind: StreetEventKind): boolean {
    const w = this.lastWorld;
    return this.events && w ? this.events.force(kind, w) : false;
  }

  /** Probe / map: placed pickups and whether each is available now. */
  get pickupProbe(): Array<{ id: string; kind: string; lat: number; lon: number; available: boolean }> {
    const host = this.host;
    if (!this.pickups || !host) return [];
    return this.pickups.field.items
      .filter((p) => p.placed)
      .map((p) => ({ id: p.spot.id, kind: p.spot.kind, ...host.toGeo(p.x, p.z), available: p.away === 0 }));
  }

  /** Draws world features; call every rendered frame with the player's (render) position. */
  render(dt: number, x: number, z: number): void {
    this.pickups?.render(dt, x, z);
    this.pages?.render(dt, x, z);
    this.events?.render(dt, x, z);
    this.jobs?.render(dt, x, z);
    for (const m of this.modules) m.render?.(dt, x, z);
  }

  /** Re-reads progress if it was replaced (sign-in, new game) and publishes at once (the game may be paused). */
  sync(): void {
    this.adoptLoaded(true);
    // A street errand belongs to the old save: drop it (and its waypoint) before the new one plays.
    this.events?.director.cancel();
    this.jobs?.director.end('sync');
    this.jobs?.sync();
    for (const m of this.modules) m.sync?.();
    this.publish();
  }

  /** The working ledger (features record into it through the hub's methods). */
  get data(): FeatureLedger {
    this.adoptLoaded();
    return this.ledger;
  }

  step(dt: number, w: FeatureWorld): void {
    this.adoptLoaded();
    const l = this.ledger;
    if (w.travelling) this.travel.reset();
    else {
      const d = this.travel.step(w.mode, w.x, w.z);
      if (d.walked > 0) l.add('walkedM', d.walked);
      if (d.driven > 0) l.add('drivenM', d.driven);
    }
    if (w.mode === 'drive') l.peak('topSpeedKmh', Math.round(this.speed.step(dt, w.carSpeed) * 3.6));
    else this.speed.reset();
    l.peak('highestHeat', w.heat);
    if (w.knockedOut && !this.wasDown) l.add('knockouts', 1);
    this.wasDown = w.knockedOut;
    if (this.lastEscapes !== null && w.escapes > this.lastEscapes) l.add('heatEscapes', w.escapes - this.lastEscapes);
    this.lastEscapes = w.escapes;
    this.stepPickups(dt, w);
    this.stepPages(dt, w);
    this.stepPlaces(dt, w);
    this.lastWorld = w;
    this.jobs?.step(dt, w);
    w.jobActive = this.jobs?.director.active ?? false;
    this.events?.step(dt, w);
    w.errandActive = this.events?.director.phase === 'carry';
    for (const m of this.modules) m.step?.(dt, w);
    this.blipsIn -= dt;
    if (this.blipsIn <= 0) {
      this.blipsIn = PUBLISH_SECONDS;
      liveFeatureBlips.length = 0;
      for (const m of this.modules) m.blips?.(liveFeatureBlips);
      liveCrowdSpots.length = 0;
      for (const m of this.modules) m.crowdSpots?.(liveCrowdSpots);
      if (this.host) this.shops?.crowdSpots(liveCrowdSpots, this.host.hour());
    }
    this.unlockReached();
    this.flushIn -= dt;
    if (this.flushIn <= 0) {
      this.flushIn = STAT_TUNING.flushSeconds;
      this.flush(false);
    }
    this.publishIn -= dt;
    if (this.publishIn <= 0) {
      this.publishIn = PUBLISH_SECONDS;
      this.publish();
    }
  }

  private stepPickups(dt: number, w: FeatureWorld): void {
    if (!this.pickups || !this.host) return;
    const onFoot = w.mode === 'foot' && !w.knockedOut && !w.travelling;
    const kind = this.pickups.step(dt, onFoot, w.x, w.y, w.z, this.host.needs());
    if (!kind) return;
    this.pickupId++;
    featureStore.setState({ pickup: { id: this.pickupId, kind } });
    this.record(PICKUP_RULES[kind].stat, 1);
  }

  /**
   * What B can be used at right now (on foot, not wanted, not in a mission, outdoors): a shop spot, a teahouse
   * table, or a module's place; a module that opts in is also asked in a car or while wanted. Published only on change.
   */
  private stepPlaces(dt: number, w: FeatureWorld): void {
    this.shops?.step(dt, w.x, w.z);
    const active = !w.missionActive && !w.knockedOut && !w.travelling;
    const open = active && !w.indoors;
    const free = open && w.mode === 'foot' && w.heat === 0;
    let place: PlaceNear | null = null;
    let owner: FeatureModule | null = null;
    if (free) {
      const shop = this.shops?.at(w.x, w.y, w.z) ?? null;
      if (shop) place = { kind: shop, labelKey: `shop.${shop}.invite` };
      else if (this.pickups?.teaNear(w.x, w.z, TEAHOUSE_RADIUS))
        place = { kind: 'teahouse', labelKey: 'dominoes.invite' };
    }
    if (active) {
      for (const m of this.placeOrder) {
        if (place) break;
        if (w.indoors ? !m.placeIndoors : !free && !m.placeWhileDrivingOrWanted) continue;
        place = m.place?.(w) ?? null;
        if (place) owner = m;
      }
    }
    this.placeOwner = owner;
    const now = featureStore.getState().placeNear;
    if (place?.kind !== now?.kind || place?.labelKey !== now?.labelKey) featureStore.setState({ placeNear: place });
  }

  /** B on a module's place: true when a module took it (the hub's own places are opened by the game). */
  usePlace(kind: string): boolean {
    const m = this.placeOwner;
    if (!m?.usePlace) return false;
    m.usePlace(kind);
    return true;
  }

  /** The first module prompt for this slot (`beforeCar`), remembered so F goes to that module. */
  prompt(w: FeatureWorld, beforeCar: boolean): FeaturePrompt | null {
    for (const m of this.modules) {
      const p = m.prompt?.(w);
      if (p && p.beforeCar === beforeCar) {
        this.promptOwner = m;
        return p;
      }
    }
    return null;
  }

  /** F for the module whose prompt for this slot shows now; true when it acted. */
  interact(w: FeatureWorld, beforeCar: boolean): boolean {
    if (!this.prompt(w, beforeCar)) return false;
    return this.promptOwner?.interact?.(w) ?? false;
  }

  /** A feature action (J, D-pad left …): the first module that takes it wins. */
  action(a: FeatureAction): boolean {
    for (const m of this.modules) if (m.onAction?.(a)) return true;
    return false;
  }

  /** A photo was saved: counts it and tells the modules where the camera was. */
  onPhoto(shot: PhotoShotView): void {
    this.record('photos', 1);
    for (const m of this.modules) m.onPhoto?.(shot);
  }

  /** Where Continue starts, if a module says (the first one that does). */
  startPoint(): StartPoint | null {
    for (const m of this.modules) {
      const p = m.startPoint?.();
      if (p) return p;
    }
    return null;
  }

  /** A module borrowing the camera this frame fills `out` and returns true. */
  camera(dt: number, out: CameraPose): boolean {
    for (const m of this.modules) if (m.camera?.(dt, out)) return true;
    return false;
  }

  /** Just before a save: modules write what they hold back, then the ledger goes into progress. */
  beforeSave(): void {
    for (const m of this.modules) m.flush?.();
    this.flush();
  }

  private stepPages(dt: number, w: FeatureWorld): void {
    if (!this.pages) return;
    const onFoot = w.mode === 'foot' && !w.knockedOut && !w.travelling;
    const page = this.pages.step(dt, onFoot, w.x, w.y, w.z);
    if (!page || !this.markFound(pageKey(page.id))) return;
    this.record('pages', 1);
    this.pageId++;
    featureStore.setState({
      page: { id: this.pageId, poet: page.poet, found: this.poetPages(page.poet) },
      pages: this.pageCounts(),
    });
  }

  /** Pages of one poet found so far. */
  private poetPages(poet: PoetId): number {
    let n = 0;
    for (const p of POEM_PAGES) if (p.poet === poet && this.ledger.hasFound(pageKey(p.id))) n++;
    return n;
  }

  private pageCounts(): Partial<Record<PoetId, number>> {
    const out: Partial<Record<PoetId, number>> = {};
    for (const p of POEM_PAGES) if (this.ledger.hasFound(pageKey(p.id))) out[p.poet] = (out[p.poet] ?? 0) + 1;
    return out;
  }

  /** Probe: placed tailor / barber spots (lat/lon). */
  get shopProbe(): Array<{ kind: string; lat: number; lon: number }> {
    const host = this.host;
    if (!this.shops || !host) return [];
    return this.shops.placed().map((p) => ({ kind: p.kind, ...host.toGeo(p.x, p.z) }));
  }

  /** Probe: poem pages placed in the world and not yet found (lat/lon). */
  get pageProbe(): Array<{ id: string; lat: number; lon: number }> {
    const host = this.host;
    if (!this.pages || !host) return [];
    return this.pages.placed().map((p) => ({ id: p.id, ...host.toGeo(p.x, p.z) }));
  }

  /** A story chapter or side job finished, paying `cash`. */
  onMissionComplete(chapter: boolean, cash: number): void {
    this.record(chapter ? 'chapters' : 'sideJobs', 1);
    this.record('cashEarned', cash);
  }

  /** Adds to a stat (an event: a fare, a cup of tea …); saved at once, shown at once. */
  record(id: StatId, amount: number): void {
    this.data.add(id, amount);
    for (const m of this.modules) m.onRecord?.(id, amount);
    this.unlockReached();
    this.flush(false);
    this.publish();
  }

  /** Marks a one-off found (`<kind>:<id>`); false if it already was. Saved at once. */
  markFound(key: string): boolean {
    if (!this.data.markFound(key)) return false;
    this.unlockReached();
    this.flush(false);
    this.publish();
    return true;
  }

  private unlockReached(): void {
    const fresh = this.ledger.checkMilestones(MILESTONES);
    if (fresh.length === 0) return;
    const last = fresh[fresh.length - 1] as Milestone;
    this.unlockId++;
    featureStore.setState({ unlock: { id: this.unlockId, milestone: last.id } });
    this.flush(false);
  }

  /**
   * Writes the ledger into progress if it changed since the last write. `quiet` (just before a save) doesn't mark
   * progress as changed, so distance alone never triggers a save more often than `flushSeconds`.
   */
  flush(quiet = true): void {
    this.adoptLoaded();
    if (this.ledger.version === this.savedVersion) return;
    this.savedVersion = this.ledger.version;
    const save = this.ledger.toSave();
    this.synced = save;
    this.progress.setExtras(save, quiet);
  }

  private publish(): void {
    const minutes = Math.floor(this.progress.playSeconds / 60);
    if (minutes !== featureStore.getState().playMinutes) featureStore.setState({ playMinutes: minutes });
    if (this.ledger.version === this.publishedVersion) return;
    this.publishedVersion = this.ledger.version;
    featureStore.setState({
      stats: this.ledger.statsRecord(),
      milestones: this.ledger.unlockedList(),
      pages: this.pageCounts(),
    });
  }

  /**
   * Progress was replaced (sign-in, new game): start over from what it holds. `force` (an explicit sync after a load)
   * rebuilds even when both saves have no extras — an old save loaded over a new game still gets its finished
   * chapters counted.
   */
  private adoptLoaded(force = false): void {
    const current = this.progress.extras;
    if (!force && current === this.synced) return;
    this.synced = current;
    this.ledger = this.ledgerFor(current);
    this.savedVersion = current ? this.ledger.version : -1;
    this.publishedVersion = -1;
    this.travel.reset();
    this.speed.reset();
    this.publishIn = 0;
    this.slices.clear();
  }
}
