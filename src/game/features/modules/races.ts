import { AdditiveBlending, Mesh, MeshBasicMaterial, TorusGeometry } from 'three/webgpu';
import { createStore } from 'zustand/vanilla';
import { RACE_ROUTES, RACE_TUNING, type RaceRoute, type RouteId } from '../../../content/races';
import type { MapPoint } from '../../state/GameStore';
import type { FeatureCar } from '../../vehicles/featureCar';
import { RaceDirector, medalFor, nextBest, raceBlocked, toCentis, type Medal } from '../raceDirector';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import { livePalette } from '../../a11y';
import { awardXp } from './xp';

export interface RaceResult {
  readonly route: RouteId;
  readonly cs: number;
  readonly medal: Medal;
  readonly bestCs: number;
  readonly newBest: boolean;
  readonly cash: number;
}

/** The HUD slot's view (published at most every tenth of a second, never per frame). */
export interface RaceHud {
  readonly route: RouteId | null;
  readonly phase: 'idle' | 'countdown' | 'running';
  readonly countdown: number;
  readonly tenths: number;
  readonly checkpoint: number;
  readonly total: number;
  readonly result: RaceResult | null;
}

export const raceHud = createStore<RaceHud>(() => ({
  route: null,
  phase: 'idle',
  countdown: 0,
  tenths: 0,
  checkpoint: 0,
  total: 0,
  result: null,
}));

/** UI → module requests (the phone, Escape, retry); the module acts on them in its next step. */
export const raceCommands = {
  pending: null as RouteId | null,
  /** The pending start may fast-travel to the gate (retry) instead of only pointing the GPS there (phone). */
  travel: false,
  cancel: false,
  start(id: RouteId): void {
    this.pending = id;
    this.travel = false;
  },
  retry(id: RouteId): void {
    this.pending = id;
    this.travel = true;
  },
  stop(): void {
    this.cancel = true;
  },
};

/** Best time (centiseconds) and medal saved for a route, as the phone lists them. */
export const raceBests = createStore<Partial<Record<RouteId, { cs: number; medal: number }>>>(() => ({}));

const HIDDEN_Y = -500;
const PLACE_KIND = 'raceStart';

/**
 * Backlog G11, checkpoint time trials: a start gate per route (B / D-pad down in a car, or the phone), 3-2-1, glowing
 * rings for the next checkpoint and a dim one after it, the GPS line to the next one, medals and a saved best.
 * Traffic and the police stay as they are; leaving the car or Escape ends the run. The car is held through 3-2-1.
 */
export default function createRaces(): FeatureModule {
  let host: ModuleHost | null = null;
  const director = new RaceDirector(RACE_TUNING.passRadius);
  let routes: Array<{ route: RaceRoute; pts: Array<{ x: number; z: number; y: number | null }> }> = [];
  let active: (typeof routes)[number] | null = null;
  let mine: MapPoint | null = null;
  let heldCar: FeatureCar | null = null;
  /** A retry's fast travel to this gate: `seen` once the travel has begun, so its end can start the run. */
  let arriving: { r: (typeof routes)[number]; seen: boolean } | null = null;
  const geo = new TorusGeometry(RACE_TUNING.ringRadius, 0.35, 8, 40);
  const mat = (color: number, opacity: number): MeshBasicMaterial =>
    new MeshBasicMaterial({ color, transparent: true, opacity, blending: AdditiveBlending, depthWrite: false });
  const mats: MeshBasicMaterial[] = [];
  const ring = (color: number, opacity: number, name: string): Mesh => {
    const m = mat(color, opacity);
    mats.push(m);
    const r = new Mesh(geo, m);
    r.name = `race_ring_${name}`;
    r.position.y = HIDDEN_Y;
    return r;
  };
  const nextRing = ring(0xffc23d, 0.95, 'next');
  const afterRing = ring(0xffc23d, 0.35, 'after');
  const gateRing = ring(0x2fb8b0, 0.8, 'gate');
  const rings = [nextRing, afterRing, gateRing];
  let paletteSeen = -1;

  const nearStart = (x: number, z: number): (typeof routes)[number] | null => {
    for (const r of routes) {
      const s = r.pts[0];
      if (s && Math.hypot(s.x - x, s.z - z) <= RACE_TUNING.startRadius) return r;
    }
    return null;
  };
  const point = (x: number, z: number): void => {
    if (!host) return;
    mine = { x, z };
    host.setWaypoint(mine);
  };
  const releasePoint = (): void => {
    if (host && mine && host.waypoint() === mine) host.setWaypoint(null);
    mine = null;
  };
  const publish = (): void => {
    const s = raceHud.getState();
    const next: RaceHud = {
      route: director.phase === 'idle' ? null : (active?.route.id ?? null),
      phase: director.phase,
      countdown: Math.ceil(director.countdown),
      tenths: Math.floor(director.elapsed * 10),
      checkpoint: Math.max(0, director.next - 1),
      total: director.total - 1,
      result: s.result,
    };
    if (
      next.route !== s.route ||
      next.phase !== s.phase ||
      next.countdown !== s.countdown ||
      next.tenths !== s.tenths ||
      next.checkpoint !== s.checkpoint
    )
      raceHud.setState(next);
  };
  const publishBests = (): void => {
    if (!host) return;
    const h = host;
    raceBests.setState(
      Object.fromEntries(
        RACE_ROUTES.map((r) => [r.id, { cs: h.stat(`lap_${r.id}_cs`), medal: h.stat(`lap_${r.id}_m`) }]),
      ),
      true,
    );
  };
  const release = (): void => {
    if (heldCar) heldCar.holds.delete('race');
    heldCar = null;
  };
  const end = (noteKey: string | null): void => {
    director.cancel();
    release();
    active = null;
    releasePoint();
    nextRing.position.y = HIDDEN_Y;
    afterRing.position.y = HIDDEN_Y;
    if (noteKey && host) host.notify(noteKey);
    publish();
  };
  const begin = (r: (typeof routes)[number]): void => {
    active = r;
    release();
    heldCar = host?.car() ?? null;
    if (heldCar) heldCar.holds.add('race');
    director.start(r.pts, RACE_TUNING.countdownSeconds);
    raceHud.setState({ result: null });
    const second = r.pts[1];
    if (second) point(second.x, second.z);
    host?.sound('chime');
    publish();
  };
  const finish = (seconds: number): void => {
    if (!host || !active) return;
    const id = active.route.id;
    const cs = toCentis(seconds);
    const medal = medalFor(seconds, active.route.medals);
    const savedCs = host.stat(`lap_${id}_cs`);
    const savedMedal = host.stat(`lap_${id}_m`);
    const bestCs = nextBest(savedCs, cs);
    host.record('races', 1);
    if (bestCs !== savedCs) host.setStat(`lap_${id}_cs`, bestCs);
    // A medal pays once: only the first time it (or a better one) is reached.
    const cash = medal > savedMedal ? (RACE_TUNING.medalCash[medal - 1] ?? 0) : 0;
    if (medal > savedMedal) host.setStat(`lap_${id}_m`, medal);
    if (cash > 0) {
      host.addCash(cash);
      host.record('cashEarned', cash);
      host.sound('coin');
    } else host.sound('chime');
    awardXp(host, RACE_TUNING.finishXp);
    raceHud.setState({ result: { route: id, cs, medal, bestCs, newBest: bestCs === cs && bestCs !== savedCs, cash } });
    publishBests();
    end(null);
  };
  /** A ring upright on the road at checkpoint `i` of the active run, facing the way to the one after. */
  const placeRing = (ring: Mesh, pts: (typeof routes)[number]['pts'], i: number, fallbackY: number): void => {
    const p = pts[i];
    if (!p || !host) {
      ring.position.y = HIDDEN_Y;
      return;
    }
    p.y ??= host.pavement(p.x, p.z, 40)?.y ?? null;
    const to = pts[i + 1] ?? p;
    const from = pts[i - 1] ?? p;
    ring.position.set(p.x, (p.y ?? fallbackY) + RACE_TUNING.ringLift, p.z);
    ring.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
  };

  return {
    id: 'races',
    placeWhileDrivingOrWanted: true,
    bind(h) {
      host = h;
      routes = RACE_ROUTES.map((route) => ({
        route,
        pts: route.checkpoints.map(([lat, lon]) => ({ ...h.toWorld(lat, lon), y: null })),
      }));
      for (const r of rings) h.root.add(r);
      publishBests();
    },
    step(dt, w) {
      if (!host) return;
      if (paletteSeen !== livePalette.version) {
        paletteSeen = livePalette.version;
        const p = livePalette.current;
        // `mats` follows ring creation order: next, after, gate.
        mats[0]?.color.set(p.checkpoint);
        mats[1]?.color.set(p.checkpoint);
        mats[2]?.color.set(p.gate);
      }
      const asked = raceCommands.pending;
      const travel = raceCommands.travel;
      raceCommands.pending = null;
      if (raceCommands.cancel) {
        raceCommands.cancel = false;
        if (director.phase !== 'idle') end('races.cancelled');
      }
      if (asked && director.phase === 'idle') {
        const r = routes.find((x) => x.route.id === asked);
        const s = r?.pts[0];
        if (r && s) {
          if (w.mode !== 'drive') host.notify('races.needCar');
          else if (raceBlocked(w)) host.notify('races.busy');
          else if (nearStart(w.x, w.z) === r) begin(r);
          else if (travel) {
            arriving = { r, seen: false };
            host.fastTravel({ x: s.x, z: s.z }, `features:races.route.${r.route.id}`);
          } else {
            point(s.x, s.z);
            host.notify(`races.toStart.${r.route.id}`);
          }
        }
      }
      if (arriving) {
        if (w.travelling) arriving.seen = true;
        else if (arriving.seen) {
          const r = arriving.r;
          arriving = null;
          if (w.mode === 'drive' && nearStart(w.x, w.z) === r) begin(r);
          else raceCommands.start(r.route.id);
        }
      }
      if (director.phase === 'idle') return;
      if (w.mode !== 'drive' || w.travelling || w.knockedOut) {
        end('races.cancelled');
        return;
      }
      const e = director.step(dt, w.x, w.z);
      if (e?.kind === 'go') release();
      if (e?.kind === 'finish') finish(e.seconds);
      else {
        if (e?.kind === 'checkpoint') host.sound('chime');
        if (e) {
          const p = active?.pts[director.next];
          if (p) point(p.x, p.z);
        }
        publish();
      }
    },
    render(_dt, x, z) {
      if (!host) return;
      const y = host.player().y;
      if (active && director.phase !== 'idle') {
        placeRing(nextRing, active.pts, director.next, y);
        placeRing(afterRing, active.pts, director.next + 1, y);
        gateRing.position.y = HIDDEN_Y;
        return;
      }
      // Idle: the start gate of the closest route within sight.
      let best: (typeof routes)[number] | null = null;
      let bestD = 400;
      for (const r of routes) {
        const s = r.pts[0];
        const d = s ? Math.hypot(s.x - x, s.z - z) : Infinity;
        if (d < bestD) {
          bestD = d;
          best = r;
        }
      }
      if (best) placeRing(gateRing, best.pts, 0, y);
      else gateRing.position.y = HIDDEN_Y;
    },
    place(w) {
      if (director.phase !== 'idle' || w.mode !== 'drive' || w.travelling || raceBlocked(w)) return null;
      const r = nearStart(w.x, w.z);
      return r ? { kind: PLACE_KIND, labelKey: `races.start.${r.route.id}` } : null;
    },
    usePlace(kind) {
      if (kind !== PLACE_KIND || !host) return;
      const p = host.player();
      const r = nearStart(p.x, p.z);
      if (r && p.mode === 'drive') begin(r);
    },
    blips(out) {
      for (const r of routes) {
        const s = r.pts[0];
        if (s) out.push({ x: s.x, z: s.z, color: '#e2a53a', shape: 'ring' });
      }
    },
    sync() {
      arriving = null;
      end(null);
      raceHud.setState({ result: null });
      publishBests();
    },
    dispose() {
      end(null);
      for (const r of rings) r.removeFromParent();
      geo.dispose();
      for (const m of mats) m.dispose();
      host = null;
    },
  };
}
