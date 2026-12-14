import { Mesh, MeshStandardMaterial, OctahedronGeometry } from 'three/webgpu';
import { BAKERY_SPOTS, FARE_LOOKS, JOB_TUNING, isRunKind, type JobKind } from '../../content/jobs';
import { FOOD_STALLS } from '../../content/food';
import { SHOP_SPOTS } from '../../content/shops';
import type { StatId } from '../../content/features';
import { STREET_EVENT_TUNING } from '../../content/streetEvents';
import { LANDMARKS } from '../../content/landmarks';
import { landmarkZones, quietZones } from '../combat/noWeaponZones';
import { MAP_PLACES } from '../../content/map';
import { CROWD_LOD } from '../../content/pedestrians';
import { packColor } from '../../engine/render/InstanceBatch';
import { createPedestrianGeometry } from '../factories/createPedestrianGeometry';
import { createPedestrianLowGeometry } from '../factories/createPedestrianLowGeometry';
import { gameCommands, gameStore, type MapPoint } from '../state/GameStore';
import { encodeGait } from '../world/CrowdMaterial';
import { LodBatch } from '../world/LodBatch';
import { mulberry32 } from '../world/dressingPlacement';
import { featureStore } from './featureStore';
import type { GameHost } from './host';
import {
  JOB_XP,
  dailyJob,
  finishJob,
  jobPay,
  jobSliceOf,
  jobUnlockLevel,
  localDay,
  type JobSlice,
} from '../../content/progression';
import { awardXp } from './modules/xp';
import { carriedGoods } from './modules/bazaarShop';
import { guestTea } from '../../content/hospitality';
import {
  JobDirector,
  type JobCantReason,
  type JobEndReason,
  type JobPhase,
  type JobPlayer,
  type JobReadout,
  type JobSink,
} from './jobDirector';
import type { Spot } from './streetEventDirector';

const HIDDEN_Y = -500;
const TEAL = { color: 0x2fb8b0, emissive: 0x137a74 };
const AMBER = { color: 0xe2a53a, emissive: 0x8a5a12 };

interface FareView {
  readonly batch: LodBatch;
  yaw: number;
  phase: number;
  shown: boolean;
}

/**
 * Side jobs in the world (taxi, guest rides, kulicha / tea / bread runs) (FEATURE_GAP #8): owns the director, one batch per fare look and the
 * marker. Everything is hidden under the ground when unused and nothing allocates per frame. The sink applies results
 * through the host and the feature hub.
 */
export class Jobs implements JobSink {
  readonly director: JobDirector;
  private readonly fares: FareView[];
  private readonly marker: Mesh;
  private readonly tealMat = new MeshStandardMaterial({ ...TEAL, roughness: 0.4 });
  private readonly amberMat = new MeshStandardMaterial({ ...AMBER, roughness: 0.4 });
  private readonly markerGeo = new OctahedronGeometry(0.22, 0);
  private readonly disposables: Array<{ dispose(): void }> = [];
  private time = 0;
  private noteId = 0;
  /** Seconds until the queued daily-goal bonus note shows (0 = none queued), and its amount. */
  private dailyIn = 0;
  private dailyBonus = 0;
  private reported = '';
  /** Total IQD of the latest payout (probe). */
  lastPay = 0;
  /** The waypoint this feature set, so only that one is cleared again. */
  private mine: MapPoint | null = null;

  constructor(
    private readonly host: GameHost,
    private readonly record: (id: StatId, amount: number) => void,
    seed: number,
    /** The saved slice (streak, today's finished jobs): read raw, written whole. */
    private readonly save: { load(): unknown; store(s: JobSlice): void },
  ) {
    const zones = quietZones(
      landmarkZones(LANDMARKS, (lat, lon) => host.toWorld(lat, lon)),
      STREET_EVENT_TUNING.quietMargin,
    );
    const places = MAP_PLACES.map((p) => {
      const w = host.toWorld(p.lat, p.lon);
      return { id: p.id, nameKey: p.nameKey, kind: p.kind, x: w.x, z: w.z };
    });
    const world = (p: { lat: number; lon: number }): { x: number; z: number } => host.toWorld(p.lat, p.lon);
    // Tea goes to the tea stalls, the tailor and barber and the markets; bread too, loaded at a bakery first.
    const drops = [...FOOD_STALLS, ...SHOP_SPOTS, ...MAP_PLACES.filter((p) => p.kind === 'market')].map(world);
    this.director = new JobDirector(host, this, places, zones, mulberry32(seed), {
      drops,
      bakeries: BAKERY_SPOTS.map(world),
    });
    this.publishDay(this.slice());
    const rules = { near: CROWD_LOD.giverNear, hysteresis: CROWD_LOD.hysteresis, castShadowNear: true };
    this.fares = FARE_LOOKS.map((look, i) => {
      const batch = new LodBatch(
        createPedestrianGeometry(look.outfit),
        createPedestrianLowGeometry(look.outfit),
        host.humanMaterial,
        1,
        rules,
      );
      batch.object.name = `job_fare_${i}`;
      const c = look.colors;
      const pack = (v: readonly [number, number, number]): number => packColor(v[0], v[1], v[2]);
      batch.add([
        pack(c.skin),
        pack(c.hair),
        pack(c.top),
        pack(c.bottom),
        pack(c.shoes),
        pack(c.accent),
        pack(c.headwear),
        0,
      ]);
      batch.set(0, 0, HIDDEN_Y, 0, 0, 1, 0, 0, 0);
      batch.commit();
      host.root.add(batch.object);
      this.disposables.push(batch);
      return { batch, yaw: 0, phase: Math.random() * 6, shown: false };
    });
    this.marker = new Mesh(this.markerGeo, this.tealMat);
    this.marker.name = 'job_marker';
    this.marker.position.set(0, HIDDEN_Y, 0);
    host.root.add(this.marker);
    this.disposables.push(this.markerGeo, this.tealMat, this.amberMat);
  }

  /** Starts `kind` now; false (with a notice) when it can't start. */
  start(kind: JobKind, w: JobPlayer, errand: boolean): boolean {
    const need = jobUnlockLevel(kind);
    if (this.host.level() < need) {
      this.note('job.cant.locked', need, 0);
      return false;
    }
    const why: JobCantReason | null = this.director.start(kind, w, errand);
    if (why) {
      this.note(`job.cant.${why}`, 0, 0);
      return false;
    }
    return true;
  }

  step(dt: number, w: JobPlayer): void {
    this.director.step(dt, w);
    if (this.dailyIn > 0) {
      this.dailyIn -= dt;
      if (this.dailyIn <= 0) this.note('job.paid.daily', this.dailyBonus, 0);
    }
  }

  /** The save was replaced (sign-in, new game): the Jobs app shows its day, and the old save's queued note goes. */
  sync(): void {
    this.dailyIn = 0;
    this.publishDay(this.slice());
  }

  /** Probe: what the running job is doing. */
  get probe(): { kind: JobKind | null; phase: JobPhase; fare: Spot | null; target: Spot | null; drop: number } {
    const d = this.director;
    return {
      kind: d.kind,
      phase: d.phase,
      fare: d.phase === 'pickup' ? d.fare : null,
      target: d.phase === 'ride' || d.phase === 'drop' ? d.target : null,
      drop: d.drop,
    };
  }

  render(dt: number, px: number, pz: number): void {
    this.time += dt;
    const d = this.director;
    const fig = d.figure();
    for (let i = 0; i < this.fares.length; i++) this.drawFare(i, fig && fig.look === i ? fig.spot : null, dt, px, pz);
    const at = d.markerSpot();
    if (at) {
      const mat = d.kind !== null && isRunKind(d.kind) ? this.amberMat : this.tealMat;
      if (this.marker.material !== mat) this.marker.material = mat;
      this.marker.position.set(at.x, at.y + JOB_TUNING.markerLift + Math.sin(this.time * 2.4) * 0.08, at.z);
      this.marker.rotation.y = this.time * 1.8;
    } else if (this.marker.position.y !== HIDDEN_Y) this.marker.position.set(0, HIDDEN_Y, 0);
  }

  private drawFare(i: number, at: Spot | null, dt: number, px: number, pz: number): void {
    const v = this.fares[i];
    if (!v) return;
    if (!at) {
      if (v.shown) {
        v.batch.set(0, 0, HIDDEN_Y, 0, 0, 1, 0, 0, 0);
        v.batch.commit();
        v.shown = false;
      }
      return;
    }
    if (!v.shown) {
      v.shown = true;
      v.yaw = Math.atan2(-(px - at.x), -(pz - at.z));
    }
    if (Math.hypot(px - at.x, pz - at.z) < 30) {
      const want = Math.atan2(-(px - at.x), -(pz - at.z));
      const delta = Math.atan2(Math.sin(want - v.yaw), Math.cos(want - v.yaw));
      v.yaw += delta * Math.min(1, dt * 4);
    }
    v.phase += dt * 0.6;
    v.batch.setViewer(px, pz);
    v.batch.set(0, at.x, at.y, at.z, v.yaw, 1, v.phase, encodeGait(0.06, 'none'), 0);
    v.batch.commit();
  }

  started(kind: JobKind): void {
    this.reported = '';
    this.lastPay = 0;
    featureStore.setState({ jobNote: null });
    this.readout({
      kind,
      goalKey: this.director.loading
        ? 'job.goal.bakery'
        : isRunKind(kind)
          ? 'job.goal.drop'
          : kind === 'guest'
            ? 'job.goal.guestWait'
            : 'job.goal.nextFare',
      placeKey: null,
      step: isRunKind(kind) ? 1 : 0,
      total: isRunKind(kind) ? JOB_TUNING[kind].drops : 0,
      distance: 0,
      timeLeft: null,
    });
  }

  guide(at: Spot | null): void {
    if (at) {
      this.mine = { x: at.x, z: at.z };
      gameCommands.setWaypoint(this.mine);
    } else this.releaseWaypoint();
  }

  line(key: string): void {
    this.note(key, 0, 0);
  }

  paid(base: number, quickTip: number, kind: 'fare' | 'drop'): void {
    // A guest offered a tea pack from the bazaar is touched by it and adds to the tip (one pack is used).
    const tea = this.director.kind === 'guest' && kind === 'fare' ? guestTea(carriedGoods.held()) : null;
    if (tea && tea.tip > 0) carriedGoods.set(tea.held);
    const teaTip = tea?.tip ?? 0;
    const extra = quickTip + teaTip;
    // G03: the fare or drop itself grows with the level (and on the job of the day); a tip or a bonus stays what the
    // director said. Doing it well (quickTip > 0) keeps the streak going.
    const s = this.slice();
    const streak = quickTip > 0 ? s.streak + 1 : 0;
    this.save.store({ ...s, streak });
    const daily = this.director.kind === dailyJob(localDay());
    const { amount, streakBonus } = jobPay(base, this.host.level(), streak, daily);
    const total = amount + extra + streakBonus;
    this.lastPay = total;
    this.host.addCash(total);
    this.record('cashEarned', total);
    if (kind === 'fare') this.record('fares', 1);
    const key =
      teaTip > 0
        ? 'job.paid.guestTea'
        : extra > 0
          ? kind === 'fare'
            ? 'job.paid.fareTip'
            : 'job.paid.dropBonus'
          : `job.paid.${kind}`;
    this.note(key, amount, extra, streakBonus > 0 ? streak : 0, streakBonus);
    if (this.director.kind === 'taxi') this.finished('taxi');
  }

  runDone(kind: JobKind): void {
    if (kind !== 'guest') this.record('deliveries', 1);
    this.finished(kind);
  }

  /** A job is finished: its XP, one more towards today's goal, and the goal bonus once it is reached. */
  private finished(kind: JobKind): void {
    awardXp(this.host, JOB_XP[kind]);
    const { slice, bonus } = finishJob(this.slice(), localDay());
    this.save.store(slice);
    this.publishDay(slice);
    if (bonus === 0) return;
    this.host.addCash(bonus);
    this.record('cashEarned', bonus);
    this.dailyBonus = bonus;
    this.dailyIn = JOB_TUNING.dailyNoteDelay;
  }

  private slice(): JobSlice {
    return jobSliceOf(this.save.load());
  }

  private publishDay(s: JobSlice): void {
    featureStore.setState({ jobDay: { day: s.day, done: s.done } });
  }

  ended(reason: JobEndReason): void {
    this.reported = '';
    featureStore.setState({ job: null });
    if (reason !== 'done' && reason !== 'sync') {
      const s = this.slice();
      if (s.streak > 0) this.save.store({ ...s, streak: 0 });
    }
    if (reason === 'sync') featureStore.setState({ jobNote: null });
    else if (reason !== 'done') this.note(`job.end.${reason}`, 0, 0);
  }

  readout(r: JobReadout): void {
    const step = JOB_TUNING.reportStepM;
    const distance = Math.round(r.distance / step) * step;
    const timeLeft = r.timeLeft === null ? null : Math.ceil(r.timeLeft);
    const key = `${r.kind}:${r.goalKey}:${r.placeKey}:${r.step}:${distance}:${timeLeft}`;
    if (key === this.reported) return;
    this.reported = key;
    featureStore.setState({
      job: { kind: r.kind, goalKey: r.goalKey, placeKey: r.placeKey, step: r.step, total: r.total, distance, timeLeft },
    });
  }

  private note(key: string, amount: number, extra: number, streak = 0, bonus = 0): void {
    this.noteId++;
    featureStore.setState({ jobNote: { id: this.noteId, key, amount, extra, streak, bonus } });
  }

  private releaseWaypoint(): void {
    if (this.mine && gameStore.getState().waypoint === this.mine) gameCommands.setWaypoint(null);
    this.mine = null;
  }

  dispose(): void {
    this.director.end('sync');
    for (const v of this.fares) v.batch.object.removeFromParent();
    this.marker.removeFromParent();
    for (const d of this.disposables) d.dispose();
    featureStore.setState({ job: null, jobNote: null });
  }
}
