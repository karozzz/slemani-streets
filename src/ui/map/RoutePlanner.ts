import { ROUTE, type RouteTunables } from '../../content/map';
import type { LoadedMap } from './cityMap';
import { findRoute, type RouteGraph } from './RouteGraph';

export interface Point2 {
  readonly x: number;
  readonly z: number;
}

/** A planned route; `first` is the index of the first point still ahead of the player. */
export interface ActiveRoute {
  /** x, z pairs from the start of the plan to the goal. */
  readonly points: Float32Array;
  /** Cumulative length (m) at each point. */
  readonly cumulative: Float32Array;
  first: number;
  /** Metres left from the player along the route. */
  remaining: number;
}

const LOOKAHEAD = 12;

function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/**
 * Keeps the GPS route for one goal: plans it when the goal changes, re-plans when the player strays from it
 * (at most every `minIntervalMs`), and otherwise just trims the part already driven. Shared by both map views.
 */
export class RoutePlanner {
  private graph: RouteGraph | null = null;
  private route: ActiveRoute | null = null;
  private goalX = NaN;
  private goalZ = NaN;
  private plannedAt = -Infinity;
  private failedAtX = NaN;
  private failedAtZ = NaN;
  private failed = false;
  private driving = false;

  /** The graph, or a promise of it (built off the frame path); until it arrives there is no route. */
  constructor(
    graph: RouteGraph | Promise<RouteGraph>,
    private readonly tunables: RouteTunables = ROUTE,
  ) {
    if (graph instanceof Promise) {
      graph.then(
        (g) => {
          this.graph = g;
        },
        (err: unknown) => console.warn('route graph failed', err),
      );
    } else {
      this.graph = graph;
    }
  }

  get ready(): boolean {
    return this.graph !== null;
  }

  /**
   * Updates for this frame; returns the active route or null (no goal, graph not built yet, unreachable, too far
   * from roads). `driving` routes along one-way streets only; getting in or out of a car re-plans at once.
   */
  update(nowMs: number, px: number, pz: number, goal: Point2 | null, driving = false): ActiveRoute | null {
    if (!this.graph) return null;
    if (!goal) {
      this.route = null;
      this.failed = false;
      this.goalX = NaN;
      this.goalZ = NaN;
      return null;
    }
    const goalChanged = !(Math.abs(goal.x - this.goalX) <= 0.5 && Math.abs(goal.z - this.goalZ) <= 0.5);
    if (goalChanged || driving !== this.driving) {
      this.driving = driving;
      this.goalX = goal.x;
      this.goalZ = goal.z;
      this.route = null;
      this.failed = false;
      this.plan(nowMs, px, pz);
      return this.route;
    }
    const due = nowMs - this.plannedAt >= this.tunables.minIntervalMs;
    if (this.failed) {
      if (due && Math.hypot(px - this.failedAtX, pz - this.failedAtZ) > this.tunables.driftM) this.plan(nowMs, px, pz);
      return this.route;
    }
    const r = this.route;
    if (!r) {
      if (due) this.plan(nowMs, px, pz);
      return this.route;
    }
    const drift = this.trim(r, px, pz);
    if (drift > this.tunables.driftM && due) this.plan(nowMs, px, pz);
    return this.route;
  }

  private plan(nowMs: number, px: number, pz: number): void {
    this.plannedAt = nowMs;
    if (!this.graph) return;
    const found = findRoute(this.graph, px, pz, this.goalX, this.goalZ, this.tunables, this.driving);
    if (!found) {
      this.route = null;
      this.failed = true;
      this.failedAtX = px;
      this.failedAtZ = pz;
      return;
    }
    this.failed = false;
    const n = found.points.length / 2;
    const cumulative = new Float32Array(n);
    for (let i = 1; i < n; i++) {
      cumulative[i] =
        (cumulative[i - 1] ?? 0) +
        Math.hypot(
          (found.points[i * 2] ?? 0) - (found.points[i * 2 - 2] ?? 0),
          (found.points[i * 2 + 1] ?? 0) - (found.points[i * 2 - 1] ?? 0),
        );
    }
    this.route = { points: found.points, cumulative, first: 1, remaining: found.length };
  }

  /** Advances `first` to the segment nearest the player; returns the distance to the route. */
  private trim(r: ActiveRoute, px: number, pz: number): number {
    const p = r.points;
    const n = p.length / 2;
    let best = Infinity;
    let bestSeg = Math.max(0, r.first - 1);
    const last = Math.min(n - 2, bestSeg + LOOKAHEAD);
    for (let i = bestSeg; i <= last; i++) {
      const d = segmentDistance(px, pz, p[i * 2] ?? 0, p[i * 2 + 1] ?? 0, p[i * 2 + 2] ?? 0, p[i * 2 + 3] ?? 0);
      if (d < best) {
        best = d;
        bestSeg = i;
      }
    }
    r.first = Math.min(n - 1, bestSeg + 1);
    const total = r.cumulative[n - 1] ?? 0;
    r.remaining =
      Math.hypot(px - (p[r.first * 2] ?? 0), pz - (p[r.first * 2 + 1] ?? 0)) + total - (r.cumulative[r.first] ?? 0);
    return best;
  }
}

const planners = new WeakMap<LoadedMap, RoutePlanner>();

/** One planner per loaded map, shared by the minimap and the full map. */
export function routePlannerFor(data: LoadedMap): RoutePlanner {
  let p = planners.get(data);
  if (!p) {
    p = new RoutePlanner(data.routeGraph);
    planners.set(data, p);
  }
  return p;
}
