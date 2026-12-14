import type * as RAPIER from '@dimforge/rapier3d';
import type { CarFootprint } from '../world/LightPropDebris';
import { POLICE_CARS } from '../../content/policeCars';
import { TRAFFIC } from '../../content/traffic';
import { PointGrid, type PointList } from '../../engine/core/PointGrid';
import { samplePolyline, type PathPose } from '../../engine/nav/NavData';
import type { LaneEdge, NavWorld } from '../../engine/nav/NavWorld';
import type { Physics } from '../../engine/physics/Physics';
import { InstanceBatch, packColor } from '../../engine/render/InstanceBatch';
import {
  TRAFFIC_MODEL_DIMENSIONS,
  createPoliceLensGeometry,
  createTrafficVehicleGeometry,
  type TrafficModelId,
  policeLensMount,
} from '../factories/createTrafficVehicleGeometry';
import { livePursuit } from '../features/policeCars';
import { signalGroup, signalLamp } from './signals';
import { pursuerRoles, pursuitSpeed, roadblockLaterals, spawnAllowed, type PoliceRole } from './policeCarMath';
import type { Threat } from './WalkerCrowd';
import {
  bezierLength,
  bezierMinRadius,
  bezierPoint,
  bezierTangent,
  cornerControl,
  obbAheadInLane,
  obbOverlap,
  predictAhead,
  smoothstep01,
  threePointTurn,
  threePointTurnRadius,
  turnSpeedCap,
  type LocalPose,
  type Vec2,
} from './trafficMath';

/** The player as traffic sees them; the extra fields come from Game when it knows the body's real footprint. */
export interface PlayerThreat extends Threat {
  /** Radians; the forward unit vector is (-sin yaw, -cos yaw). */
  readonly yaw?: number;
  readonly halfLength?: number;
  readonly halfWidth?: number;
}

/** One traffic vehicle model (sedan, SUV, pickup, minibus…) drawn from an instance batch. */
export interface TrafficModel {
  readonly batch: InstanceBatch;
  readonly length: number;
  readonly width: number;
  readonly height: number;
  readonly colors: (rnd: () => number) => number[];
  /** Relative spawn weight. */
  readonly weight: number;
  /** The player can take this car (a class in `TAKEN_CLASS` drives it); taxi livery when `taxi`. */
  readonly carjackable: boolean;
  readonly taxi: boolean;
  /** The body, so a taken car is driven as what it looks like (G25). */
  readonly model: TrafficModelId;
}

/** A car taken out of traffic by the player (carjack). */
export interface TakenCar {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  /** Packed body colour (see packColor). */
  readonly body: number;
  readonly taxi: boolean;
  readonly model: TrafficModelId;
}

/** A planned junction turn: a quadratic Bezier from the old edge's lane into the new edge's lane. */
interface Turn {
  readonly next: LaneEdge;
  readonly nextDir: 1 | -1;
  readonly lane: number;
  readonly p0: Vec2;
  readonly p1: Vec2;
  readonly p2: Vec2;
  readonly y0: number;
  readonly y2: number;
  readonly len: number;
  readonly inLen: number;
  readonly outLen: number;
  /** Lane headings at the curve's ends; the rendered heading is blended into them so it never snaps. */
  readonly tin: Vec2;
  readonly tout: Vec2;
  /** Speed cap for the curve (m/s). */
  readonly cap: number;
  /** The plan for the next edge when it is short, so its turn can shape the speed profile early. */
  readonly after: Plan | null;
  /** The node the curve crosses, and whether other roads meet there (cars take turns crossing it). */
  readonly node: number;
  readonly junction: boolean;
  /** Distance driven along the curve; negative until the car reaches its start. */
  u: number;
}

interface Plan {
  readonly key: number;
  readonly deadEnd: boolean;
  readonly turn: Turn | null;
  age: number;
}

/** A three-point turn at a dead end, in the frame of the pose where it began. */
interface UTurn {
  t: number;
  readonly x0: number;
  readonly z0: number;
  readonly y0: number;
  readonly pitch: number;
  readonly fx: number;
  readonly fz: number;
  readonly radius: number;
  readonly swing: number;
  readonly t1: number;
  readonly total: number;
  readonly s0: number;
}

/** A patrol car's pursuit state (G14). */
interface Chase {
  role: PoliceRole;
  /** Index of its light-bar lens pair in the lens batch. */
  readonly unit: number;
  /** Seconds to the next line-of-sight check, and whether the last one saw the player. */
  sightT: number;
  sees: boolean;
  /** Seconds before it may turn back again. */
  turnBackT: number;
  /** Its officers already got out. */
  unloaded: boolean;
  /** Seconds since placed (roadblocks). */
  age: number;
  /** Roadblocks: the player's driving direction when it was placed (the block is passed once they are beyond it). */
  fx: number;
  fz: number;
}

interface Car {
  model: number;
  slot: number;
  edge: number;
  dir: 1 | -1;
  s: number;
  speed: number;
  cruise: number;
  lane: number;
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  blocked: number;
  body: RAPIER.RigidBody;
  paint: number;
  /** Tail lamps lit as brake lights (mirrored into the instance's flag channel). */
  brakeLit: boolean;
  /** Seconds left in the crashed state (the car stays put). */
  crashT: number;
  /** Seconds left to ease the offsets below back to zero (0 = not easing). */
  relax: number;
  /** Displacement from the lane point (crash shove, or pose error after a three-point turn). */
  ox: number;
  oz: number;
  /** Shove velocity, decaying. */
  ovx: number;
  ovz: number;
  /** Heading offset from the lane direction (radians). */
  oyaw: number;
  plan: Plan | null;
  uturn: UTurn | null;
  /** Lateral offset from the lane centre (m, + = right): pulling over for a siren, or a pursuer's line. */
  shift: number;
  /** Seconds left pulling over for a siren behind. */
  yieldT: number;
  /** Set on patrol cars only. */
  chase: Chase | null;
  /** Junction node this car may cross (-1 = none). */
  holds: number;
  /** Seconds standing still (any reason); a car stuck this long far from the player is removed. */
  still: number;
}

/** Cars crossing a junction node: those from one approach may share it for a while, everyone else waits. */
interface JunctionLock {
  count: number;
  key: number;
  since: number;
}

export interface TrafficOptions {
  readonly spawnMin: number;
  readonly spawnMax: number;
  readonly despawn: number;
}

interface Clearance {
  /** Distance from the car's centre to the nearest obstacle in its lane. */
  gap: number;
  isPlayer: boolean;
  /** Distance to the nearest person (or animal) in the lane. */
  personGap: number;
}

/** The player's footprint for this frame. */
interface PlayerBox {
  active: boolean;
  /** Heading unknown: treat as a circle of `radius` around (x, z). */
  circle: boolean;
  radius: number;
  x: number;
  z: number;
  fx: number;
  fz: number;
  halfLength: number;
  halfWidth: number;
  vx: number;
  vz: number;
  /** On foot (a small box): braked for like any person; cars do not crash into them. */
  person: boolean;
}

interface CarBox {
  x: number;
  z: number;
  fx: number;
  fz: number;
  halfLength: number;
  halfWidth: number;
}

/**
 * Traffic on the lane graph (handoff §6.3, ADR-015): right-hand lanes, cruise speed by road class, slowing for
 * junctions, keeping distance to cars, pedestrians, animals and the player ahead, random turns at junctions along
 * Bezier curves, three-point turns at dead ends, and a crash response when the player hits (or is hit by) a car.
 * Each car has a kinematic Rapier body so the player can crash into it. Stationary vehicles the player left behind
 * are fed in as static obstacle boxes that traffic queues behind.
 */
/**
 * A patrol car's 8 packed colours. Car shells never draw part 0, so its slot carries a per-car plate seed (the body
 * colour with jittered low blue bits, see `plateFor`): otherwise every patrol car would wear the same plate.
 */
export const policeColors = (body: number, stripe: number, rnd: () => number): number[] => [
  body ^ Math.floor(rnd() * 64),
  body,
  body,
  body,
  body,
  stripe,
  body,
  0,
];

export class TrafficSystem {
  private readonly cars: Car[] = [];
  private readonly bySlot: Car[][];
  private readonly pose: PathPose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  private readonly pose2: PathPose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  private readonly poseBack: PathPose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  private readonly poseFwd: PathPose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  private readonly clr: Clearance = { gap: 0, isPlayer: false, personGap: 0 };
  private readonly pb: PlayerBox = {
    active: false,
    circle: true,
    radius: TRAFFIC.playerFallbackRadius,
    x: 0,
    z: 0,
    fx: 0,
    fz: 1,
    halfLength: TRAFFIC.playerDefaultHalfLength,
    halfWidth: TRAFFIC.playerDefaultHalfWidth,
    vx: 0,
    vz: 0,
    person: false,
  };
  private readonly boxA: CarBox = { x: 0, z: 0, fx: 0, fz: 1, halfLength: 1, halfWidth: 1 };
  private readonly boxB: CarBox = { x: 0, z: 0, fx: 0, fz: 1, halfLength: 1, halfWidth: 1 };
  /** Parked or abandoned vehicles traffic must queue behind; a grow-only pool, `obstacleCount` entries are live. */
  private readonly obstacles: CarBox[] = [];
  private obstacleCount = 0;
  private readonly scratch: Vec2 = { x: 0, z: 0 };
  private readonly tan: Vec2 = { x: 0, z: 1 };
  private readonly local: LocalPose = { u: 0, w: 0, angle: 0 };
  private seed = 12345;
  /** Walkers bucketed per step so each car only checks the people near its lane ahead. */
  private readonly walkerGrid = new PointGrid(16);
  private headingX = 0;
  private headingZ = 0;
  private hasHeading = false;
  private prevVx = 0;
  private prevVz = 0;
  target = 0;
  /** Called when a car has been stuck behind the player for a while, or has just crashed (honk). */
  onHonk: ((x: number, z: number) => void) | null = null;

  /** The city's models plus the patrol car, which is last and never picked for ordinary traffic. */
  readonly models: readonly TrafficModel[];
  private readonly policeModel: number;
  /** Light-bar lenses: two per patrol car unit (A then B), parked at scale 0 while unused. */
  private readonly lenses: InstanceBatch;
  private readonly freeUnits: number[] = [];
  private readonly sirens: Car[] = [];
  private readonly roles: PoliceRole[] = [];
  private readonly aim: Vec2 = { x: 0, z: 0 };
  private readonly lensMount = policeLensMount();
  private readonly sightFrom = { x: 0, y: 0, z: 0 };
  private readonly sightDir = { x: 0, y: 0, z: 0 };
  private flashT = 0;
  private blockSearchT = 0;
  private clock = 0;
  /** Seconds of traffic time: the fixed-time signal plans (and the drawn signal heads) run on it. */
  get signalClock(): number {
    return this.clock;
  }
  private readonly locks = new Map<number, JunctionLock>();

  constructor(
    private readonly nav: NavWorld,
    private readonly physics: Physics,
    models: readonly TrafficModel[],
    private readonly opts: TrafficOptions,
  ) {
    const host = models[0];
    if (!host) throw new Error('TrafficSystem needs at least one traffic model');
    // Patrol cars share the traffic material and scene (same shader, nothing to compile) but have their own batches.
    const material = host.batch.mesh.material;
    if (Array.isArray(material)) throw new Error('TrafficSystem: traffic batches use a single material');
    const P = POLICE_CARS;
    const dims = TRAFFIC_MODEL_DIMENSIONS.sedan;
    const body = packColor(...P.body);
    const stripe = packColor(...P.stripe);
    const police: TrafficModel = {
      batch: new InstanceBatch(createTrafficVehicleGeometry('sedan', { police: true }), material, P.capacity, true),
      length: dims.length,
      width: dims.width,
      height: dims.height,
      colors: (rnd) => policeColors(body, stripe, rnd),
      weight: 0,
      carjackable: false,
      taxi: false,
      model: 'sedan',
    };
    police.batch.mesh.name = 'policeCars';
    this.lenses = new InstanceBatch(createPoliceLensGeometry(), material, P.capacity * 2, true);
    this.lenses.mesh.name = 'policeLights';
    const a = packColor(...P.lensA);
    const b = packColor(...P.lensB);
    for (let u = 0; u < P.capacity; u++) {
      this.lenses.add([a, a, a, a, a, a, a, 0]);
      this.lenses.add([b, b, b, b, b, b, b, 0]);
      this.hideLens(u);
      this.freeUnits.push(P.capacity - 1 - u);
    }
    this.lenses.commit();
    host.batch.mesh.parent?.add(police.batch.mesh, this.lenses.mesh);
    this.models = [...models, police];
    this.policeModel = models.length;
    this.bySlot = this.models.map(() => []);
  }

  get count(): number {
    return this.cars.length;
  }

  /** Forgets all static obstacles (call once per frame before re-adding the current ones). */
  clearObstacles(): void {
    this.obstacleCount = 0;
  }

  /**
   * Registers a stationary vehicle (the player's empty car, an abandoned carjacked car) as a box in the lane test, so
   * traffic brakes and queues behind it instead of driving through. `yaw` follows the player convention (forward is
   * (-sin yaw, -cos yaw)). Obstacles persist until `clearObstacles`; the pool grows once and then never allocates.
   */
  addObstacle(x: number, z: number, yaw: number, halfLength: number, halfWidth: number): void {
    let box = this.obstacles[this.obstacleCount];
    if (!box) {
      box = { x: 0, z: 0, fx: 0, fz: 1, halfLength: 1, halfWidth: 1 };
      this.obstacles.push(box);
    }
    this.obstacleCount++;
    box.x = x;
    box.z = z;
    box.fx = -Math.sin(yaw);
    box.fz = -Math.cos(yaw);
    box.halfLength = halfLength;
    box.halfWidth = halfWidth;
  }

  /** Cars as threats for pedestrians. */
  threats(out: PointList): void {
    const cars = this.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i] as Car;
      out.push(c.x, c.z, c.dx * c.speed, c.dz * c.speed);
    }
  }

  private readonly footprint = { x: 0, y: 0, z: 0, vx: 0, vz: 0, halfWidth: 0, halfLength: 0 };

  private readonly rnd = (): number => {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  };

  update(dt: number, fx: number, fz: number, player: PlayerThreat | null, walkers: PointList): void {
    this.preparePlayer(player);
    this.spawn(fx, fz, player);
    this.dispatch(dt);
    this.walkerGrid.build(walkers);
    this.clock += dt;
    const despawn2 = this.opts.despawn * this.opts.despawn;
    const hidden2 = TRAFFIC.stuck.hiddenDistance ** 2;
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i] as Car;
      const edge = this.nav.edges.get(c.edge);
      if (!edge || (c.x - fx) ** 2 + (c.z - fz) ** 2 > despawn2 || this.policeGone(c)) {
        this.remove(i);
        continue;
      }
      if (c.chase) this.watch(c, dt);
      if (c.chase?.role === 'block') {
        this.holdBlock(c, dt);
        continue;
      }
      if (!c.chase) this.checkSiren(c, dt);
      if (!this.drive(c, edge, dt, walkers)) {
        this.remove(i);
        continue;
      }
      // A car wedged for good (gridlock, crash pile-up) is quietly replaced once the player is far enough away.
      c.still = c.speed < 0.1 && !c.uturn ? c.still + dt : 0;
      if (!c.chase && c.still > TRAFFIC.stuck.seconds && (c.x - fx) ** 2 + (c.z - fz) ** 2 > hidden2) this.remove(i);
    }
    this.prevVx = this.pb.active ? this.pb.vx : 0;
    this.prevVz = this.pb.active ? this.pb.vz : 0;
    this.publishPolice();
    for (const m of this.models) m.batch.commit();
    this.lenses.commit();
  }

  /** Works out the player's footprint: the real box when the caller knows the heading, else a remembered one. */
  private preparePlayer(player: PlayerThreat | null): void {
    const pb = this.pb;
    pb.active = player !== null;
    if (!player) return;
    const speed = Math.hypot(player.vx, player.vz);
    if (player.yaw !== undefined) {
      this.headingX = -Math.sin(player.yaw);
      this.headingZ = -Math.cos(player.yaw);
      this.hasHeading = true;
    } else if (speed > 0.5) {
      this.headingX = player.vx / speed;
      this.headingZ = player.vz / speed;
      this.hasHeading = true;
    }
    pb.x = player.x;
    pb.z = player.z;
    pb.vx = player.vx;
    pb.vz = player.vz;
    pb.circle = !this.hasHeading;
    pb.radius = TRAFFIC.playerFallbackRadius;
    pb.fx = this.headingX;
    pb.fz = this.headingZ;
    pb.halfLength = player.halfLength ?? TRAFFIC.playerDefaultHalfLength;
    pb.halfWidth = player.halfWidth ?? TRAFFIC.playerDefaultHalfWidth;
    pb.person = !pb.circle && pb.halfLength < TRAFFIC.carSizedHalfLength;
  }

  private pickModel(): number {
    let total = 0;
    for (const m of this.models) total += m.weight;
    let r = this.rnd() * total;
    for (let i = 0; i < this.models.length; i++) {
      r -= (this.models[i] as TrafficModel).weight;
      if (r <= 0) return i;
    }
    return 0;
  }

  private spawn(fx: number, fz: number, player: Threat | null): void {
    const edges = this.nav.edgeList();
    if (edges.length === 0) return;
    let budget = 3;
    for (let attempt = 0; attempt < 40 && this.cars.length < this.target && budget > 0; attempt++) {
      const edge = edges[Math.floor(this.rnd() * edges.length)];
      if (!edge || edge.length < 20) continue;
      const s = 6 + this.rnd() * (edge.length - 12);
      samplePolyline(edge.points, 0, edge.lengths, s, this.pose);
      const ex = this.pose.x - fx;
      const ez = this.pose.z - fz;
      const d2 = ex * ex + ez * ez;
      if (d2 < this.opts.spawnMin * this.opts.spawnMin || d2 > this.opts.spawnMax * this.opts.spawnMax) continue;
      if (player && Math.hypot(this.pose.x - player.x, this.pose.z - player.z) < 40) continue;
      if (player && this.inView(player, this.pose.x, this.pose.z)) continue;
      if (this.cars.some((c) => Math.hypot(c.x - this.pose.x, c.z - this.pose.z) < 14)) continue;
      if (this.nearObstacle(this.pose.x, this.pose.z, 14)) continue;
      const modelIndex = this.pickModel();
      const model = this.models[modelIndex] as TrafficModel;
      if (model.batch.full) continue;
      const cruise = edge.speed * (0.8 + this.rnd() * 0.3);
      const dir = edge.oneway !== 0 ? edge.oneway : this.rnd() < 0.5 ? 1 : -1;
      const lane = Math.floor(this.rnd() * Math.max(1, edge.lanes));
      if (!this.createCar(modelIndex, edge, s, dir, lane, cruise * 0.7, cruise, null)) continue;
      budget--;
    }
  }

  /** Whether (x, z) is near enough and in front of the player to be seen popping in (the camera looks their way). */
  private inView(player: Threat, x: number, z: number): boolean {
    const dx = x - player.x;
    const dz = z - player.z;
    const d = Math.hypot(dx, dz);
    if (!this.hasHeading || d > TRAFFIC.spawnView.distance) return false;
    return (dx * this.headingX + dz * this.headingZ) / d > TRAFFIC.spawnView.cos;
  }

  /** Adds a car at `this.pose` on `edge`; null when its model's batch is full. */
  private createCar(
    modelIndex: number,
    edge: LaneEdge,
    s: number,
    dir: 1 | -1,
    lane: number,
    speed: number,
    cruise: number,
    chase: Chase | null,
  ): Car | null {
    const model = this.models[modelIndex] as TrafficModel;
    const colors = model.colors(this.rnd);
    const slot = model.batch.add(colors);
    if (slot < 0) return null;
    const body = this.physics.world.createRigidBody(
      this.physics.rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(this.pose.x, this.pose.y, this.pose.z),
    );
    const shell = this.physics.world.createCollider(
      this.physics.rapier.ColliderDesc.cuboid(model.width / 2, model.height / 2, model.length / 2).setTranslation(
        0,
        model.height / 2,
        0,
      ),
      body,
    );
    this.physics.metal.add(shell.handle);
    const car: Car = {
      model: modelIndex,
      slot,
      edge: edge.id,
      dir,
      s,
      speed,
      cruise,
      lane,
      x: this.pose.x,
      y: this.pose.y,
      z: this.pose.z,
      dx: 0,
      dz: 1,
      blocked: 0,
      body,
      paint: colors[0] ?? 0,
      brakeLit: false,
      crashT: 0,
      relax: 0,
      ox: 0,
      oz: 0,
      ovx: 0,
      ovz: 0,
      oyaw: 0,
      plan: null,
      uturn: null,
      shift: 0,
      yieldT: 0,
      chase,
      holds: -1,
      still: 0,
    };
    (this.bySlot[modelIndex] as Car[])[slot] = car;
    this.cars.push(car);
    return car;
  }

  /** Whether a static obstacle's centre is within `dist` of (x, z). */
  private nearObstacle(x: number, z: number, dist: number): boolean {
    for (let i = 0; i < this.obstacleCount; i++) {
      const o = this.obstacles[i] as CarBox;
      if ((o.x - x) ** 2 + (o.z - z) ** 2 < dist * dist) return true;
    }
    return false;
  }

  /** Nearest car the player can take within `maxDist` of (x, z), removed from traffic; null if none. */
  takeCarNear(x: number, z: number, maxDist: number): TakenCar | null {
    let best = -1;
    let bestD = maxDist;
    this.cars.forEach((c, i) => {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bestD && (this.models[c.model] as TrafficModel).carjackable) {
        best = i;
        bestD = d;
      }
    });
    const c = this.cars[best];
    if (!c) return null;
    const model = this.models[c.model] as TrafficModel;
    const taken: TakenCar = {
      x: c.x,
      y: c.y,
      z: c.z,
      yaw: Math.atan2(-c.dx, -c.dz),
      body: c.paint,
      taxi: model.taxi,
      model: model.model,
    };
    this.remove(best);
    return taken;
  }

  /** The nearest takeable car's position and driving direction (probes / tests). */
  nearestTakeable(x: number, z: number): { x: number; y: number; z: number; dx: number; dz: number } | null {
    let best: Car | null = null;
    for (const c of this.cars) {
      if (!(this.models[c.model] as TrafficModel).carjackable) continue;
      if (!best || Math.hypot(c.x - x, c.z - z) < Math.hypot(best.x - x, best.z - z)) best = c;
    }
    return best ? { x: best.x, y: best.y, z: best.z, dx: best.dx, dz: best.dz } : null;
  }

  /** Hands each car within `radius` of (x, z) to `visit` as a footprint (one reused object: read it, don't keep it). */
  footprintsNear(x: number, z: number, radius: number, visit: (car: CarFootprint) => void): void {
    const f = this.footprint;
    for (const c of this.cars) {
      if ((c.x - x) ** 2 + (c.z - z) ** 2 > radius * radius) continue;
      const m = this.models[c.model] as TrafficModel;
      f.x = c.x;
      f.y = c.y;
      f.z = c.z;
      f.vx = c.dx * c.speed;
      f.vz = c.dz * c.speed;
      f.halfWidth = m.width / 2;
      f.halfLength = m.length / 2;
      visit(f);
    }
  }

  /** Whether a takeable car is within `maxDist` (for the on-screen prompt). */
  carNear(x: number, z: number, maxDist: number): boolean {
    return this.cars.some(
      (c) => (this.models[c.model] as TrafficModel).carjackable && Math.hypot(c.x - x, c.z - z) < maxDist,
    );
  }

  private remove(i: number): void {
    const c = this.cars[i] as Car;
    this.release(c);
    if (c.chase) {
      this.hideLens(c.chase.unit);
      this.freeUnits.push(c.chase.unit);
    }
    const model = this.models[c.model] as TrafficModel;
    const slots = this.bySlot[c.model] as Car[];
    const moved = model.batch.swapRemove(c.slot);
    if (moved >= 0) {
      const other = slots[moved];
      if (other) {
        other.slot = c.slot;
        slots[c.slot] = other;
      }
    }
    slots.length = model.batch.count;
    for (let k = 0; k < c.body.numColliders(); k++) this.physics.metal.delete(c.body.collider(k).handle);
    this.physics.world.removeRigidBody(c.body);
    this.cars[i] = this.cars[this.cars.length - 1] as Car;
    this.cars.pop();
  }

  /**
   * Free distance ahead (m) before something in our lane: cars, the player's footprint, people and animals
   * (extrapolated by their velocity). Results land in `this.clr`.
   */
  private clearance(c: Car, model: TrafficModel, walkers: PointList): Clearance {
    const clr = this.clr;
    const look = TRAFFIC.lookAhead;
    clr.gap = look;
    clr.isPlayer = false;
    clr.personGap = Infinity;
    const laneHalf = model.width / 2 + TRAFFIC.bodyMargin;
    const planned = c.plan?.turn;
    const turn = planned && planned.u >= 0 ? planned : null;

    const cars = this.cars;
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i] as Car;
      if (o === c) continue;
      // A pursuer passes traffic that has pulled over (its shifted box leaves the lane) and queues behind the rest.
      // ponytail: no overtaking into the oncoming lane; a pursuer stuck behind a queue waits, the next one comes round.
      const rx = o.x - c.x;
      const rz = o.z - c.z;
      if (Math.abs(rx) > look + 6 || Math.abs(rz) > look + 6) continue;
      let ahead: number;
      if (o.crashT > 0 || o.ox !== 0 || o.oz !== 0 || o.shift !== 0 || o.chase?.role === 'block') {
        const om = this.models[o.model] as TrafficModel;
        const b = this.boxA;
        b.x = o.x;
        b.z = o.z;
        b.fx = o.dx;
        b.fz = o.dz;
        b.halfLength = om.length / 2;
        b.halfWidth = om.width / 2;
        ahead = obbAheadInLane(c, laneHalf, look, b);
      } else {
        // A car facing us is in the other lane (lanes never run head-on); a turning car's straight look-ahead
        // would otherwise catch one waiting at the stop line it is curving past, and the two would wait forever.
        if (o.dx * c.dx + o.dz * c.dz < TRAFFIC.oncomingDot) continue;
        ahead = rx * c.dx + rz * c.dz;
        if (ahead <= 0 || ahead > look || Math.abs(rx * c.dz - rz * c.dx) > TRAFFIC.carLaneHalfWidth) {
          ahead = turn ? this.aheadAfterTurn(turn, o) : Infinity;
          if (ahead === Infinity) continue;
        }
      }
      if (ahead < clr.gap) clr.gap = ahead;
    }

    for (let i = 0; i < this.obstacleCount; i++) {
      const o = this.obstacles[i] as CarBox;
      if (Math.abs(o.x - c.x) > look + o.halfLength + 6 || Math.abs(o.z - c.z) > look + o.halfLength + 6) continue;
      const ahead = obbAheadInLane(c, laneHalf, look, o);
      if (ahead < clr.gap) clr.gap = ahead;
    }

    const pb = this.pb;
    if (pb.active) {
      let ahead = Infinity;
      if (pb.circle) {
        const rx = pb.x - c.x;
        const rz = pb.z - c.z;
        const along = rx * c.dx + rz * c.dz;
        if (along > 0 && Math.abs(rx * c.dz - rz * c.dx) < laneHalf + TRAFFIC.playerFallbackReach) {
          ahead = Math.max(0, along - pb.radius);
        }
      } else {
        ahead = obbAheadInLane(c, laneHalf, look, pb);
      }
      if (ahead < clr.gap) {
        clr.gap = ahead;
        clr.isPlayer = true;
      }
      if (pb.person && ahead < clr.personGap) clr.personGap = ahead;
    }

    const walkerHalf = TRAFFIC.walkerLaneHalfWidth;
    const pred = this.scratch;
    // Only people near the box the lane sweeps, widened by how far a walker can move before the car arrives.
    const reach = walkerHalf + TRAFFIC.walkerPredictMax * TRAFFIC.walkerMaxSpeed;
    const ex = c.x + c.dx * look;
    const ez = c.z + c.dz * look;
    const grid = this.walkerGrid;
    const n = grid.query(
      Math.min(c.x, ex) - reach,
      Math.min(c.z, ez) - reach,
      Math.max(c.x, ex) + reach,
      Math.max(c.z, ez) + reach,
    );
    for (let k = 0; k < n; k++) {
      const i = grid.result[k] ?? 0;
      const wx = walkers.x[i] ?? 0;
      const wz = walkers.z[i] ?? 0;
      const wvx = walkers.vx[i] ?? 0;
      const wvz = walkers.vz[i] ?? 0;
      const rx = wx - c.x;
      const rz = wz - c.z;
      const ahead = rx * c.dx + rz * c.dz;
      if (ahead <= 0 || ahead > look) continue;
      let gap = Infinity;
      if (Math.abs(rx * c.dz - rz * c.dx) <= walkerHalf) gap = ahead;
      if (wvx !== 0 || wvz !== 0) {
        const t = Math.max(0, Math.min(TRAFFIC.walkerPredictMax, ahead / Math.max(c.speed, 1)));
        predictAhead(wx, wz, wvx, wvz, t, pred);
        const px = pred.x - c.x;
        const pz = pred.z - c.z;
        const pAhead = px * c.dx + pz * c.dz;
        if (pAhead > 0 && pAhead < gap && Math.abs(px * c.dz - pz * c.dx) <= walkerHalf) gap = pAhead;
      }
      if (gap === Infinity) continue;
      if (gap < clr.gap) {
        clr.gap = gap;
        clr.isPlayer = false;
      }
      if (gap < clr.personGap) clr.personGap = gap;
    }
    return clr;
  }

  /**
   * Path distance to car `o` when it is in the lane where our turn curve ends: the straight look-ahead of a car
   * mid-curve points off the bend and would miss a car that has just come out of it. Infinity when not there.
   */
  private aheadAfterTurn(turn: Turn, o: Car): number {
    const rx = o.x - turn.p2.x;
    const rz = o.z - turn.p2.z;
    const along = rx * turn.tout.x + rz * turn.tout.z;
    const left = turn.len - turn.u;
    if (along <= -left || along > TRAFFIC.lookAhead) return Infinity;
    if (Math.abs(rx * turn.tout.z - rz * turn.tout.x) > TRAFFIC.carLaneHalfWidth) return Infinity;
    return left + along;
  }

  private drive(c: Car, edge: LaneEdge, dt: number, walkers: PointList): boolean {
    const model = this.models[c.model] as TrafficModel;
    this.stepOffsets(c, dt);
    if (this.pb.active && c.crashT <= 0 && c.relax <= 0 && !c.uturn) this.checkCrash(c, model);
    if (c.uturn) return this.driveUTurn(c, edge, model, this.uturnBlocked(c, model, walkers) ? 0 : dt);

    const remaining = c.dir === 1 ? edge.length - c.s : c.s;
    const key = this.planKey(edge, c.dir);
    if (c.plan) {
      c.plan.age += dt;
      if (c.plan.key !== key || (c.plan.deadEnd && c.plan.age > 1)) c.plan = null;
    }
    const chasing = c.chase !== null && c.chase.role !== 'leave';
    const aim = chasing ? this.aimFor(c) : null;
    if (!c.plan && remaining < TRAFFIC.junction.planDistance) c.plan = this.planFrom(edge, c.dir, c.lane, 0, aim);
    const plan = c.plan;
    const turn = plan?.turn ?? null;
    // Searching (nobody sees the player): the car only knows the last seen spot, so it drives there and crawls round it.
    const searching = livePursuit.searching;
    const toPlayer = !this.pb.active
      ? Infinity
      : aim && searching
        ? Math.hypot(aim.x - c.x, aim.z - c.z)
        : Math.hypot(this.pb.x - c.x, this.pb.z - c.z);
    const playerSpeed = searching ? 0 : Math.hypot(this.pb.vx, this.pb.vz);
    let target = chasing ? pursuitSpeed(playerSpeed, toPlayer, POLICE_CARS) : c.cruise;
    if (c.yieldT > 0) target = Math.min(target, POLICE_CARS.yieldSpeed);
    if (turn) {
      target = Math.min(target, this.turnTarget(turn, remaining));
    } else if (plan?.deadEnd) {
      const stop = Math.max(0, remaining - TRAFFIC.deadEnd.stopMargin);
      target = Math.min(target, Math.sqrt(2 * TRAFFIC.comfortBrake * stop));
    }

    if (aim && c.chase && !turn && this.turnBack(c, aim, toPlayer)) {
      target = 0;
      if (c.speed < 0.7 && c.crashT <= 0) {
        c.chase.turnBackT = POLICE_CARS.turnBackCooldown;
        return this.startUTurn(c, edge, model);
      }
    }
    if (chasing && this.quietAhead(edge, c)) target = 0;
    this.easeShift(c, edge, model, chasing, dt);

    const { gap, isPlayer, personGap } = this.clearance(c, model, walkers);
    if (turn?.junction && !chasing && c.holds !== turn.node) {
      const toLine = turn.u >= 0 ? -Infinity : remaining - turn.inLen - TRAFFIC.junction.stopLine;
      // A car that rolls a little past the line still waits; only one that cannot stop before the curve goes on.
      const canStop = toLine + TRAFFIC.junction.stopLine > (c.speed * c.speed) / (2 * TRAFFIC.emergencyBrake);
      // Only the front car of a queue asks, so a car stuck behind one that waits never holds the junction.
      const asks = toLine < TRAFFIC.junction.claimDistance && gap > remaining - turn.inLen;
      const lockKey = this.lockKey(edge, key);
      if (asks && !(this.exitClear(c, turn, model) && this.mayEnter(c, edge, turn, lockKey)) && canStop) {
        target = Math.min(target, Math.sqrt(2 * TRAFFIC.comfortBrake * Math.max(0, toLine)));
      } else if (!canStop && c.holds !== turn.node) {
        this.join(c, turn.node, lockKey);
      }
    }

    const stopAt = TRAFFIC.gap + model.length / 2;
    let brake = chasing ? POLICE_CARS.brake : TRAFFIC.brake;
    const stopping = (c.speed * c.speed) / (2 * brake);
    if (gap < stopAt + stopping + 2) target = Math.min(target, Math.max(0, (gap - stopAt) * 0.8));
    if (personGap < Infinity && personGap - model.length / 2 < stopping + TRAFFIC.emergencyReserve) {
      brake = TRAFFIC.emergencyBrake;
      target = 0;
    }
    if (isPlayer && gap < stopAt + 4 && c.speed < 1) {
      c.blocked += dt;
      if (c.blocked > 2.5) {
        this.onHonk?.(c.x, c.z);
        c.blocked = -4 - this.rnd() * 4;
      }
    } else if (c.blocked > 0) {
      c.blocked = 0;
    }
    if (turn && turn.u >= 0 && c.speed > turn.cap + 0.5) brake = Math.max(brake, TRAFFIC.emergencyBrake);
    if (c.crashT > 0) c.speed = 0;
    else if (target > c.speed) c.speed = Math.min(target, c.speed + (chasing ? POLICE_CARS.accel : TRAFFIC.accel) * dt);
    else c.speed = Math.max(target, c.speed - brake * dt);
    // Brake lamps while slowing or held at a standstill; off as soon as the car pulls away or cruises.
    const lit = c.crashT <= 0 && target <= c.speed && (target < c.speed - 0.05 || c.speed < 0.3);
    if (lit !== c.brakeLit) {
      c.brakeLit = lit;
      model.batch.setFlag(c.slot, lit ? 1 : 0);
    }

    if (turn && turn.u >= 0) {
      turn.u += c.speed * dt;
    } else {
      c.s += c.dir * c.speed * dt;
      if (turn) {
        const left = c.dir === 1 ? edge.length - c.s : c.s;
        if (left <= turn.inLen) turn.u = turn.inLen - left;
      }
    }

    if (turn && turn.u >= 0) {
      if (turn.u >= turn.len) return this.finishTurn(c, turn, model);
      return this.placeOnTurn(c, turn, model);
    }
    if (!turn && (c.s < 0 || c.s > edge.length)) {
      c.s = Math.max(0, Math.min(edge.length, c.s));
      return this.startUTurn(c, edge, model);
    }
    if (plan?.deadEnd && c.crashT <= 0 && c.speed < 0.7) {
      const left = c.dir === 1 ? edge.length - c.s : c.s;
      if (left <= TRAFFIC.deadEnd.stopMargin + 0.8) return this.startUTurn(c, edge, model);
    }
    return this.place(c, edge, model);
  }

  /** Crash timer, shove velocity and easing of the offsets. */
  private stepOffsets(c: Car, dt: number): void {
    if (c.crashT > 0) {
      c.crashT -= dt;
      if (c.crashT <= 0) {
        c.crashT = 0;
        c.relax = TRAFFIC.crash.easeBack;
      }
    }
    if (c.ovx !== 0 || c.ovz !== 0) {
      c.ox += c.ovx * dt;
      c.oz += c.ovz * dt;
      const shove = Math.hypot(c.ox, c.oz);
      if (shove > TRAFFIC.crash.maxShove) {
        const k = TRAFFIC.crash.maxShove / shove;
        c.ox *= k;
        c.oz *= k;
        c.ovx = 0;
        c.ovz = 0;
      }
      const k = Math.exp(-TRAFFIC.crash.pushDecay * dt);
      c.ovx *= k;
      c.ovz *= k;
      if (Math.abs(c.ovx) + Math.abs(c.ovz) < 0.01) {
        c.ovx = 0;
        c.ovz = 0;
      }
    }
    if (c.crashT <= 0 && c.relax > 0) {
      if (dt >= c.relax) {
        c.relax = 0;
        c.ox = 0;
        c.oz = 0;
        c.oyaw = 0;
      } else {
        const f = dt / c.relax;
        c.ox -= c.ox * f;
        c.oz -= c.oz * f;
        c.oyaw -= c.oyaw * f;
        c.relax -= dt;
      }
    }
  }

  /** Marks the car crashed when it touches a car-sized player at a meaningful relative speed. */
  private checkCrash(c: Car, model: TrafficModel): void {
    const pb = this.pb;
    if (pb.person) return;
    const near = TRAFFIC.crash.fallbackDistance + 6;
    if (Math.abs(pb.x - c.x) > near || Math.abs(pb.z - c.z) > near) return;
    const cvx = c.dx * c.speed;
    const cvz = c.dz * c.speed;
    const rel = Math.max(Math.hypot(pb.vx - cvx, pb.vz - cvz), Math.hypot(this.prevVx - cvx, this.prevVz - cvz));
    if (rel < TRAFFIC.crash.minRelativeSpeed) return;
    let touching: boolean;
    if (pb.circle) {
      touching = Math.hypot(pb.x - c.x, pb.z - c.z) < TRAFFIC.crash.fallbackDistance;
    } else {
      const b = this.boxB;
      b.x = c.x;
      b.z = c.z;
      b.fx = c.dx;
      b.fz = c.dz;
      b.halfLength = model.length / 2;
      b.halfWidth = model.width / 2;
      touching = obbOverlap(pb, b, TRAFFIC.crash.contactMargin);
    }
    if (!touching) return;
    const faster = Math.hypot(this.prevVx, this.prevVz) > Math.hypot(pb.vx, pb.vz);
    const pvx = faster ? this.prevVx : pb.vx;
    const pvz = faster ? this.prevVz : pb.vz;
    if (c.chase && Math.hypot(pvx, pvz) >= POLICE_CARS.rammedSpeed) livePursuit.rammed = true;
    c.speed = 0;
    c.blocked = 0;
    c.crashT = TRAFFIC.crash.holdMin + this.rnd() * (TRAFFIC.crash.holdMax - TRAFFIC.crash.holdMin);
    c.relax = 0;
    c.ovx += pvx * TRAFFIC.crash.pushFactor * TRAFFIC.crash.pushDecay;
    c.ovz += pvz * TRAFFIC.crash.pushFactor * TRAFFIC.crash.pushDecay;
    this.onHonk?.(c.x, c.z);
  }

  /**
   * The lane point (and driving direction) of `edge` at distance `s`, written into `out`. The heading is averaged
   * over a short window (the chord across it), so polyline vertices inside an edge bend the lane smoothly.
   */
  private lanePoint(edge: LaneEdge, s: number, dir: 1 | -1, lane: number, out: PathPose): PathPose {
    samplePolyline(edge.points, 0, edge.lengths, s, out);
    const w = TRAFFIC.laneSmoothing;
    samplePolyline(edge.points, 0, edge.lengths, s - w, this.poseBack);
    samplePolyline(edge.points, 0, edge.lengths, s + w, this.poseFwd);
    // The chord across the window is the average heading, and unlike averaged tangents it is continuous.
    let hx = this.poseFwd.x - this.poseBack.x;
    let hz = this.poseFwd.z - this.poseBack.z;
    const len = Math.hypot(hx, hz);
    if (len > 1e-3) {
      hx /= len;
      hz /= len;
    } else {
      hx = out.dx;
      hz = out.dz;
    }
    const dx = hx * dir;
    const dz = hz * dir;
    const off = (edge.width / (2 * Math.max(1, edge.lanes))) * (lane + 0.5);
    // Right of travel direction (traffic drives on the right).
    out.x -= dz * off;
    out.z += dx * off;
    out.dx = dx;
    out.dz = dz;
    return out;
  }

  private planKey(edge: LaneEdge, dir: 1 | -1): number {
    return edge.id * 2 + (dir === 1 ? 1 : 0) + 1;
  }

  /** Picks the next edge at the far node of `edge` (driving `dir` in `lane`) and plans the turn onto it. */
  /**
   * `aim` (a pursuer's target) replaces the random pick with the greedy one: the exit whose point 60 m in (or its end)
   * lies nearest the aim, skipping exits into quiet zones. ponytail: no path search, so a pursuer can circle in a
   * dead-end grid; move the route search out of `src/ui/map/RouteGraph.ts` if that shows.
   */
  private planFrom(edge: LaneEdge, dir: 1 | -1, lane: number, depth: number, aim: Vec2 | null = null): Plan {
    const key = this.planKey(edge, dir);
    const node = dir === 1 ? edge.b : edge.a;
    const ids = this.nav.edgesAt(node).filter((id) => id !== edge.id && this.nav.edges.has(id));
    if (ids.length === 0) return { key, deadEnd: true, turn: null, age: 0 };
    // One-way streets (and roundabout rings) are only entered along their direction, unless nothing else leads on.
    const legal = ids.filter((id) => {
      const n = this.nav.edges.get(id) as LaneEdge;
      return n.oneway === 0 || n.oneway === (n.a === node ? 1 : -1);
    });
    const exits = legal.length > 0 ? legal : ids;

    const leave = this.lanePoint(edge, dir === 1 ? edge.length : 0, dir, lane, this.pose);
    const inX = leave.dx;
    const inZ = leave.dz;
    const open: LaneEdge[] = [];
    const all: LaneEdge[] = [];
    for (const id of exits) {
      const n = this.nav.edges.get(id) as LaneEdge;
      const nDir = n.a === node ? 1 : -1;
      const head = this.lanePoint(n, nDir === 1 ? 0 : n.length, nDir, 0, this.pose2);
      all.push(n);
      if (inX * head.dx + inZ * head.dz >= TRAFFIC.junction.sharpestDot) open.push(n);
    }
    const choices = open.length > 0 ? open : all;
    let next = choices[Math.floor(this.rnd() * choices.length)] as LaneEdge;
    if (aim) {
      const quiet = livePursuit.quietAt;
      let best = Infinity;
      for (const n of choices) {
        const nDir = n.a === node ? 1 : -1;
        samplePolyline(
          n.points,
          0,
          n.lengths,
          nDir === 1 ? Math.min(n.length, 60) : Math.max(0, n.length - 60),
          this.pose2,
        );
        if (!quiet || quiet(this.pose2.x, this.pose2.z)) continue;
        const d = Math.hypot(this.pose2.x - aim.x, this.pose2.z - aim.z);
        if (d < best) {
          best = d;
          next = n;
        }
      }
      if (best === Infinity) return { key, deadEnd: true, turn: null, age: 0 };
    }
    return {
      key,
      deadEnd: false,
      turn: this.buildTurn(edge, dir, lane, next, node, ids.length >= 2, depth, aim),
      age: 0,
    };
  }

  private buildTurn(
    edge: LaneEdge,
    dir: 1 | -1,
    laneIn: number,
    next: LaneEdge,
    node: number,
    junction: boolean,
    depth: number,
    aim: Vec2 | null,
  ): Turn {
    const tune = TRAFFIC.junction;
    const nextDir: 1 | -1 = next.a === node ? 1 : -1;
    const lane = Math.min(laneIn, Math.max(0, next.lanes - 1));
    const inLen = Math.min(tune.turnIn, edge.length * 0.5);
    const outLen = Math.min(tune.turnOut, next.length * 0.5);

    const start = this.lanePoint(edge, dir === 1 ? edge.length - inLen : inLen, dir, laneIn, this.pose);
    const p0 = { x: start.x, z: start.z };
    const tin = { x: start.dx, z: start.dz };
    const y0 = start.y;
    const oldNode = this.lanePoint(edge, dir === 1 ? edge.length : 0, dir, laneIn, this.pose);
    const ox = oldNode.x;
    const oz = oldNode.z;
    const newNode = this.lanePoint(next, nextDir === 1 ? 0 : next.length, nextDir, lane, this.pose);
    const nx = newNode.x;
    const nz = newNode.z;
    const end = this.lanePoint(next, nextDir === 1 ? outLen : next.length - outLen, nextDir, lane, this.pose);
    const p2 = { x: end.x, z: end.z };
    const tout = { x: end.dx, z: end.dz };
    const y2 = end.y;
    const p1 = cornerControl(p0, tin, p2, tout, 3 * (inLen + outLen)) ?? { x: (ox + nx) / 2, z: (oz + nz) / 2 };

    const len = Math.max(0.5, bezierLength(p0, p1, p2));
    const radius = Math.max(tune.minRadius, bezierMinRadius(p0, p1, p2));
    // A pursuer corners on its grip alone; traffic also slows to the junction speed.
    let cap = Math.max(tune.minTurnSpeed, turnSpeedCap(radius, aim ? POLICE_CARS.turnLateralAccel : tune.lateralAccel));
    if (junction && !aim) cap = Math.min(cap, tune.junctionSpeed);
    const after =
      depth < 2 && next.length < tune.planDistance ? this.planFrom(next, nextDir, lane, depth + 1, aim) : null;
    return {
      next,
      nextDir,
      lane,
      p0,
      p1,
      p2,
      y0,
      y2,
      len,
      inLen,
      outLen,
      tin,
      tout,
      cap,
      after,
      node,
      junction,
      u: -1,
    };
  }

  /**
   * Asks to cross junction `node` from approach `key`: granted when nobody is crossing, or when the crossing cars came
   * the same way and the junction opened for them less than `shareSeconds` ago (a queue flows, then the others go).
   * ponytail: one approach at a time, so opposing straight-on flows do not share; per-movement conflicts if it shows.
   */
  private claim(c: Car, node: number, key: number): boolean {
    const lock = this.locks.get(node);
    if (lock && (lock.key !== key || this.clock - lock.since > TRAFFIC.junction.shareSeconds)) return false;
    this.join(c, node, key);
    return true;
  }

  /** Junction lock key for crossing `turn.node` from `edge`: ring traffic shares one (0), others their approach's. */
  private lockKey(edge: LaneEdge, key: number): number {
    return edge.roundabout ? 0 : key;
  }

  /**
   * Right of way at `turn.node`: entries to a roundabout give way to ring traffic heading their way, a signal admits
   * only its green phase; then the junction lock decides (the approaches of one phase still take turns, so opposing
   * flows and turners never cross paths). ponytail: ring traffic ignores signals at signalised roundabouts so a ring
   * cannot lock up; signal it too if that shows.
   */
  private mayEnter(c: Car, edge: LaneEdge, turn: Turn, lockKey: number): boolean {
    if (!edge.roundabout && this.nav.signals.has(turn.node)) {
      if (signalLamp(this.clock, turn.node, signalGroup(this.nav, turn.node, turn.tin.x, turn.tin.z)) !== 'green')
        return false;
    } else if (!edge.roundabout && turn.next.roundabout && this.ringTrafficNear(c, turn.node)) {
      return false;
    }
    return this.claim(c, turn.node, lockKey);
  }

  /** Whether a car on a roundabout ring is heading for `node` within the give-way distance. */
  private ringTrafficNear(c: Car, node: number): boolean {
    for (const o of this.cars) {
      const e = o === c ? undefined : this.nav.edges.get(o.edge);
      if (!e?.roundabout || (o.dir === 1 ? e.b : e.a) !== node) continue;
      if ((o.dir === 1 ? e.length - o.s : o.s) < TRAFFIC.roundabout.giveWay) return true;
    }
    return false;
  }

  /**
   * Whether the lane after `turn` has room for us: a slow car within a car length and gap of the curve's end would
   * leave us stopped inside the junction, blocking every other approach (gridlock).
   */
  private exitClear(c: Car, turn: Turn, model: TrafficModel): boolean {
    const room = TRAFFIC.gap + model.length;
    for (const o of this.cars) {
      if (o === c || o.speed > TRAFFIC.junction.exitFlowSpeed) continue;
      if (o.dx * turn.tout.x + o.dz * turn.tout.z < 0) continue;
      const rx = o.x - turn.p2.x;
      const rz = o.z - turn.p2.z;
      const along = rx * turn.tout.x + rz * turn.tout.z;
      if (along < -turn.outLen || along > room) continue;
      if (Math.abs(rx * turn.tout.z - rz * turn.tout.x) <= TRAFFIC.carLaneHalfWidth) return false;
    }
    return true;
  }

  /** Takes junction `node` unconditionally (a car too close to stop goes through rather than halting inside it). */
  private join(c: Car, node: number, key: number): void {
    this.release(c);
    const lock = this.locks.get(node);
    if (lock) lock.count++;
    else this.locks.set(node, { count: 1, key, since: this.clock });
    c.holds = node;
  }

  private release(c: Car): void {
    if (c.holds < 0) return;
    const lock = this.locks.get(c.holds);
    if (lock && --lock.count <= 0) this.locks.delete(c.holds);
    c.holds = -1;
  }

  /** Highest speed now that still lets the car meet this turn's cap, and those of short edges that follow it. */
  private turnTarget(turn: Turn, remaining: number): number {
    const comfort = TRAFFIC.comfortBrake;
    const stopMargin = TRAFFIC.deadEnd.stopMargin;
    let dist = turn.u >= 0 ? -turn.u : remaining - turn.inLen;
    let t = turn;
    let best = Math.sqrt(t.cap * t.cap + 2 * comfort * Math.max(0, dist));
    for (let hop = 0; hop < 3 && t.after; hop++) {
      const next = t.after.turn;
      const room = t.next.length - t.outLen;
      if (!next) {
        best = Math.min(best, Math.sqrt(2 * comfort * Math.max(0, dist + t.len + room - stopMargin)));
        break;
      }
      dist += t.len + Math.max(0, room - next.inLen);
      best = Math.min(best, Math.sqrt(next.cap * next.cap + 2 * comfort * Math.max(0, dist)));
      t = next;
    }
    return best;
  }

  private placeOnTurn(c: Car, turn: Turn, model: TrafficModel): boolean {
    const t = turn.u / turn.len;
    const p = bezierPoint(turn.p0, turn.p1, turn.p2, t, this.scratch);
    const x = p.x;
    const z = p.z;
    this.tan.x = c.dx;
    this.tan.z = c.dz;
    const tan = bezierTangent(turn.p0, turn.p1, turn.p2, t, this.tan);
    // Blend into the lane headings over the first and last stretch so the yaw is continuous with the lane.
    const ws = 1 - smoothstep01(t / 0.3);
    const we = smoothstep01((t - 0.7) / 0.3);
    let hx = tan.x + (turn.tin.x - tan.x) * ws + (turn.tout.x - tan.x) * we;
    let hz = tan.z + (turn.tin.z - tan.z) * ws + (turn.tout.z - tan.z) * we;
    const len = Math.hypot(hx, hz);
    if (len > 1e-6) {
      hx /= len;
      hz /= len;
    } else {
      hx = tan.x;
      hz = tan.z;
    }
    const y = turn.y0 + (turn.y2 - turn.y0) * t;
    this.writePose(c, model, x, y, z, hx, hz, Math.atan2(turn.y2 - turn.y0, turn.len), true);
    return true;
  }

  /** The curve is done: continue on the new edge, keeping whatever distance was driven past its end. */
  private finishTurn(c: Car, turn: Turn, model: TrafficModel): boolean {
    this.release(c);
    const next = this.nav.edges.get(turn.next.id);
    if (!next) return false;
    const overflow = turn.u - turn.len;
    c.edge = next.id;
    c.dir = turn.nextDir;
    const along = Math.min(next.length, turn.outLen + overflow);
    c.s = c.dir === 1 ? along : next.length - along;
    c.cruise = next.speed * (0.8 + this.rnd() * 0.3);
    c.lane = turn.lane;
    c.plan = turn.after;
    return this.place(c, next, model);
  }

  /** Stopped at a dead end: start a three-point turn (cars past the despawn reach were already removed). */
  private startUTurn(c: Car, edge: LaneEdge, model: TrafficModel): boolean {
    const tune = TRAFFIC.deadEnd;
    const off = (edge.width / (2 * Math.max(1, edge.lanes))) * (c.lane + 0.5);
    const swing = (tune.swingDegrees * Math.PI) / 180;
    const radius = threePointTurnRadius(2 * off, swing);
    const arc1 = radius * swing;
    const arc2 = radius * (Math.PI - swing);
    samplePolyline(edge.points, 0, edge.lengths, c.s + c.dir * 2, this.pose2);
    c.uturn = {
      t: 0,
      x0: c.x,
      z0: c.z,
      y0: c.y,
      pitch: Math.atan2(this.pose2.y - c.y, 2),
      fx: c.dx,
      fz: c.dz,
      radius,
      swing,
      t1: (tune.turnSeconds * arc1) / (arc1 + arc2),
      total: tune.turnSeconds,
      s0: c.s,
    };
    c.speed = 0;
    c.ox = 0;
    c.oz = 0;
    c.ovx = 0;
    c.ovz = 0;
    c.oyaw = 0;
    c.relax = 0;
    c.plan = null;
    // The turn skips the per-frame lamp update, so show the manoeuvre's standstill state now, not the cruise one.
    if (!c.brakeLit) {
      c.brakeLit = true;
      model.batch.setFlag(c.slot, 1);
    }
    this.release(c);
    return this.driveUTurn(c, edge, model, 0);
  }

  /** Whether the player or a walker (person or animal) is close enough to the car that its turn would sweep them. */
  private uturnBlocked(c: Car, model: TrafficModel, walkers: PointList): boolean {
    const reach = model.length / 2 + TRAFFIC.deadEnd.clearance;
    const pb = this.pb;
    if (pb.active) {
      const r = reach + (pb.circle ? pb.radius : Math.max(pb.halfLength, pb.halfWidth));
      if ((pb.x - c.x) ** 2 + (pb.z - c.z) ** 2 < r * r) return true;
    }
    const grid = this.walkerGrid;
    const n = grid.query(c.x - reach, c.z - reach, c.x + reach, c.z + reach);
    for (let k = 0; k < n; k++) {
      const i = grid.result[k] ?? 0;
      if (((walkers.x[i] ?? 0) - c.x) ** 2 + ((walkers.z[i] ?? 0) - c.z) ** 2 < reach * reach) return true;
    }
    return false;
  }

  /** Advances a three-point turn by `dt` (0 holds it where it is). */
  private driveUTurn(c: Car, edge: LaneEdge, model: TrafficModel, dt: number): boolean {
    const u = c.uturn as UTurn;
    if (c.crashT <= 0) u.t += dt;
    c.speed = 0;
    const done = u.t >= u.total;
    let progress = 2;
    if (!done) {
      progress = u.t < u.t1 ? smoothstep01(u.t / u.t1) : 1 + smoothstep01((u.t - u.t1) / (u.total - u.t1));
    }
    const pose = threePointTurn(u.radius, u.swing, progress, this.local);
    // Left of the starting heading is (fz, -fx), the mirror of the right-hand lane offset.
    const lx = u.fz;
    const lz = -u.fx;
    const x = u.x0 + u.fx * pose.u + lx * pose.w;
    const z = u.z0 + u.fz * pose.u + lz * pose.w;
    const cos = Math.cos(pose.angle);
    const sin = Math.sin(pose.angle);
    const hx = u.fx * cos + lx * sin;
    const hz = u.fz * cos + lz * sin;
    if (!done) {
      this.writePose(c, model, x, u.y0, z, hx, hz, u.pitch, false);
      return true;
    }
    const oldDir = c.dir;
    c.uturn = null;
    c.dir = oldDir === 1 ? -1 : 1;
    c.s = Math.max(0, Math.min(edge.length, u.s0 + oldDir * pose.u));
    const lane = this.lanePoint(edge, c.s, c.dir, c.lane, this.pose);
    c.ox = x - lane.x;
    c.oz = z - lane.z;
    c.oyaw = Math.atan2(lane.dx * hz - lane.dz * hx, lane.dx * hx + lane.dz * hz);
    c.relax = TRAFFIC.deadEnd.blendSeconds;
    return this.place(c, edge, model);
  }

  private place(c: Car, edge: LaneEdge, model: TrafficModel): boolean {
    const p = this.lanePoint(edge, c.s, c.dir, c.lane, this.pose);
    samplePolyline(edge.points, 0, edge.lengths, c.s + c.dir * 2, this.pose2);
    const pitch = Math.atan2(this.pose2.y - p.y, 2);
    this.writePose(c, model, p.x - p.dz * c.shift, p.y, p.z + p.dx * c.shift, p.dx, p.dz, pitch, true);
    return true;
  }

  /** Writes the car's pose to its fields, the instance batch and the kinematic body. */
  private writePose(
    c: Car,
    model: TrafficModel,
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    pitch: number,
    withOffsets: boolean,
  ): void {
    let hx = dx;
    let hz = dz;
    let px = x;
    let pz = z;
    if (withOffsets) {
      px += c.ox;
      pz += c.oz;
      if (c.oyaw !== 0) {
        const cos = Math.cos(c.oyaw);
        const sin = Math.sin(c.oyaw);
        hx = dx * cos - dz * sin;
        hz = dx * sin + dz * cos;
      }
    }
    c.x = px;
    c.y = y;
    c.z = pz;
    c.dx = hx;
    c.dz = hz;
    const yaw = Math.atan2(-hx, -hz);
    model.batch.set(c.slot, px, y, pz, yaw, 1, 0, 0, pitch);
    c.body.setNextKinematicTranslation({ x: px, y, z: pz });
    c.body.setNextKinematicRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
  }

  dispose(): void {
    for (let i = this.cars.length - 1; i >= 0; i--) this.remove(i);
    livePursuit.count = 0;
    livePursuit.carsSee = false;
  }

  // ── Patrol cars (G14) ────────────────────────────────────────────────────────────────────────────────────────

  /** Wanted: sends missing pursuers and, at high heat, a roadblock; not wanted: every patrol car drives off. */
  private dispatch(dt: number): void {
    const lp = livePursuit;
    const pb = this.pb;
    this.flashT += dt;
    lp.carsSee = false;
    const wanted = lp.level > 0 && pb.active;
    this.sirens.length = 0;
    let tails = 0;
    let cutoffs = 0;
    for (const c of this.cars) {
      if (!c.chase) continue;
      if (!wanted && c.chase.role !== 'block') c.chase.role = 'leave';
      if (c.chase.role === 'tail') tails++;
      else if (c.chase.role === 'cutoff') cutoffs++;
      if (c.chase.role === 'tail' || c.chase.role === 'cutoff') this.sirens.push(c);
    }
    if (!wanted || !lp.quietAt) return;
    const inCar = !pb.person;
    if (inCar || !lp.officerNear) {
      for (const role of pursuerRoles(lp.level, POLICE_CARS, this.roles)) {
        if (role === 'tail' && tails-- > 0) continue;
        if (role === 'cutoff' && cutoffs-- > 0) continue;
        this.spawnPursuer(role, lp.quietAt);
        break;
      }
    }
    if (inCar && lp.level >= POLICE_CARS.blockFrom) this.placeRoadblock(dt, lp.quietAt);
  }

  /** One pursuer on a loaded edge in the spawn band, out of the player's view and out of quiet zones. */
  private spawnPursuer(role: PoliceRole, quiet: (x: number, z: number) => boolean): void {
    const edges = this.nav.edgeList();
    const pb = this.pb;
    if (edges.length === 0 || this.freeUnits.length === 0) return;
    for (let attempt = 0; attempt < 30; attempt++) {
      const edge = edges[Math.floor(this.rnd() * edges.length)];
      if (!edge || edge.length < 20) continue;
      const s = 6 + this.rnd() * (edge.length - 12);
      samplePolyline(edge.points, 0, edge.lengths, s, this.pose);
      const hx = this.hasHeading ? pb.fx : 0;
      const hz = this.hasHeading ? pb.fz : 0;
      if (!spawnAllowed(pb.x, pb.z, hx, hz, this.pose.x, this.pose.z, POLICE_CARS)) continue;
      if (quiet(this.pose.x, this.pose.z) || this.carWithin(this.pose.x, this.pose.z, 14)) continue;
      const dir = (pb.x - this.pose.x) * this.pose.dx + (pb.z - this.pose.z) * this.pose.dz >= 0 ? 1 : -1;
      const unit = this.freeUnits.pop() as number;
      const chase: Chase = { role, unit, sightT: 0, sees: false, turnBackT: 0, unloaded: false, age: 0, fx: 0, fz: 0 };
      const car = this.createCar(this.policeModel, edge, s, dir, 0, POLICE_CARS.approach * 0.6, edge.speed, chase);
      if (!car) {
        this.freeUnits.push(unit);
        return;
      }
      this.place(car, edge, this.models[this.policeModel] as TrafficModel);
      return;
    }
  }

  /**
   * Two patrol cars parked across an arterial 250–400 m ahead of the driving player, at the kerbs with a gap a car
   * wide between them (`roadblockLaterals`); never in a quiet zone, never on a car. One block at a time.
   */
  private placeRoadblock(dt: number, quiet: (x: number, z: number) => boolean): void {
    this.blockSearchT -= dt;
    if (this.blockSearchT > 0) return;
    this.blockSearchT = POLICE_CARS.blockSearchEvery;
    for (const c of this.cars) if (c.chase?.role === 'block') return;
    const pb = this.pb;
    const speed = Math.hypot(pb.vx, pb.vz);
    if (speed < 5) return;
    const vx = pb.vx / speed;
    const vz = pb.vz / speed;
    const edges = this.nav.edgeList();
    const P = POLICE_CARS;
    const police = this.models[this.policeModel] as TrafficModel;
    for (let attempt = 0; attempt < 40; attempt++) {
      const edge = edges[Math.floor(this.rnd() * edges.length)];
      if (!edge || edge.cls > P.blockMaxClass || edge.length < 20) continue;
      samplePolyline(edge.points, 0, edge.lengths, edge.length / 2, this.pose);
      const dx = this.pose.x - pb.x;
      const dz = this.pose.z - pb.z;
      const d = Math.hypot(dx, dz);
      if (d < P.blockMin || d > P.blockMax || (dx * vx + dz * vz) / d < P.blockAheadCos) continue;
      const laterals = roadblockLaterals(edge.width, edge.lanes, police.length, police.width, P.blockGap);
      if (!laterals || this.freeUnits.length < laterals.length) continue;
      const rx = -this.pose.dz;
      const rz = this.pose.dx;
      let clear = !quiet(this.pose.x, this.pose.z);
      for (const l of laterals) {
        const x = this.pose.x + rx * l;
        const z = this.pose.z + rz * l;
        if (quiet(x, z) || this.carWithin(x, z, 8)) clear = false;
      }
      if (!clear) continue;
      const cx = this.pose.x;
      const cy = this.pose.y;
      const cz = this.pose.z;
      for (const l of laterals) {
        this.pose.x = cx + rx * l;
        this.pose.z = cz + rz * l;
        const unit = this.freeUnits.pop() as number;
        const chase: Chase = {
          role: 'block',
          unit,
          sightT: 0,
          sees: false,
          turnBackT: 0,
          unloaded: false,
          age: 0,
          fx: vx,
          fz: vz,
        };
        const car = this.createCar(this.policeModel, edge, edge.length / 2, 1, 0, 0, 0, chase);
        if (!car) {
          this.freeUnits.push(unit);
          return;
        }
        // Across the road, nose toward the kerb it stands at.
        const side = l < 0 ? -1 : 1;
        this.writePose(car, police, this.pose.x, cy, this.pose.z, rx * side, rz * side, 0, false);
      }
      return;
    }
  }

  /** Whether any car's centre is within `dist` of (x, z). */
  private carWithin(x: number, z: number, dist: number): boolean {
    for (const c of this.cars) if ((c.x - x) ** 2 + (c.z - z) ** 2 < dist * dist) return true;
    return this.nearObstacle(x, z, dist);
  }

  /** A patrol car that has done its job: driven off out of reach, lost, or a lifted roadblock out of sight. */
  private policeGone(c: Car): boolean {
    if (!c.chase) return false;
    const pb = this.pb;
    const d = pb.active ? Math.hypot(c.x - pb.x, c.z - pb.z) : Infinity;
    if (d > POLICE_CARS.lostDistance) return true;
    if (c.chase.role === 'leave') return d > POLICE_CARS.leaveDistance;
    if (c.chase.role !== 'block') return false;
    const P = POLICE_CARS;
    const passed = pb.active && (c.x - pb.x) * c.chase.fx + (c.z - pb.z) * c.chase.fz < 0 && d > P.blockPassed;
    const lifted = c.chase.age > P.blockSeconds || livePursuit.level < P.blockFrom || passed;
    if (!lifted) return false;
    const seen = this.hasHeading && d > 0 && ((c.x - pb.x) * pb.fx + (c.z - pb.z) * pb.fz) / d > P.spawnViewCos;
    return d > 120 || !seen;
  }

  /** A roadblock holds its place; the player can still crash into it. */
  private holdBlock(c: Car, dt: number): void {
    const chase = c.chase as Chase;
    chase.age += dt;
    const model = this.models[c.model] as TrafficModel;
    if (this.pb.active && c.crashT <= 0) this.checkCrash(c, model);
    c.crashT = Math.max(0, c.crashT - dt);
    c.speed = 0;
    this.writePose(c, model, c.x, c.y, c.z, c.dx, c.dz, 0, false);
  }

  /** Line of sight to the player a few times a second, and letting officers out once both stand still nearby. */
  private watch(c: Car, dt: number): void {
    const chase = c.chase as Chase;
    const pb = this.pb;
    const P = POLICE_CARS;
    chase.turnBackT = Math.max(0, chase.turnBackT - dt);
    if (chase.role === 'leave' || !pb.active) {
      chase.sees = false;
      return;
    }
    const dx = pb.x - c.x;
    const dz = pb.z - c.z;
    const d = Math.hypot(dx, dz);
    chase.sightT -= dt;
    if (chase.sightT <= 0) {
      chase.sightT = P.sightInterval;
      chase.sees = d < P.sightRange && this.lineOfSight(c, dx, dz, d);
    }
    if (chase.sees) livePursuit.carsSee = true;
    if (!chase.unloaded && chase.sees && d < P.doorRange && c.speed < 0.5 && Math.hypot(pb.vx, pb.vz) < 1) {
      chase.unloaded = true;
      // The driver's side faces the road's centre: officers step out on the kerb side (right of travel).
      livePursuit.doors += P.doors;
      livePursuit.doorX = c.x - c.dz * 1.8;
      livePursuit.doorY = c.y;
      livePursuit.doorZ = c.z + c.dx * 1.8;
    }
  }

  /** A clear ray from the car's roof to the player (stopping short of the player's own body or car). */
  private lineOfSight(c: Car, dx: number, dz: number, d: number): boolean {
    if (d < 4) return true;
    const from = this.sightFrom;
    from.x = c.x;
    from.y = c.y + 1.3;
    from.z = c.z;
    const dy = livePursuit.y + 1.1 - from.y;
    const len = Math.hypot(dx, dy, dz);
    const dir = this.sightDir;
    dir.x = dx / len;
    dir.y = dy / len;
    dir.z = dz / len;
    return this.physics.castRay(from, dir, len - 3, c.body) === null;
  }

  /** Where a pursuer heads: the player's position `lead` seconds ahead, or the last seen spot while searching. */
  private aimFor(c: Car): Vec2 {
    if (livePursuit.searching) {
      this.aim.x = livePursuit.lkpX;
      this.aim.z = livePursuit.lkpZ;
      return this.aim;
    }
    const lead = c.chase?.role === 'cutoff' ? POLICE_CARS.cutoffLead : POLICE_CARS.tailLead;
    this.aim.x = this.pb.x + this.pb.vx * lead;
    this.aim.z = this.pb.z + this.pb.vz * lead;
    return this.aim;
  }

  /** The aim lies behind and far enough: brake, then turn round (not twice in a row). */
  private turnBack(c: Car, aim: Vec2, toPlayer: number): boolean {
    const chase = c.chase as Chase;
    if (chase.turnBackT > 0 || toPlayer < POLICE_CARS.turnBackMin) return false;
    const ax = aim.x - c.x;
    const az = aim.z - c.z;
    const d = Math.hypot(ax, az);
    return d > 1 && (ax * c.dx + az * c.dz) / d < POLICE_CARS.turnBackCos;
  }

  /** Whether the road 25 m ahead lies in a quiet zone: a pursuer stops at its edge and waits there. */
  private quietAhead(edge: LaneEdge, c: Car): boolean {
    const quiet = livePursuit.quietAt;
    if (!quiet) return true;
    samplePolyline(edge.points, 0, edge.lengths, c.s + c.dir * 25, this.pose2);
    return quiet(this.pose2.x, this.pose2.z);
  }

  /** Ordinary traffic with a siren close behind in the same direction pulls over and slows for a moment. */
  private checkSiren(c: Car, dt: number): void {
    c.yieldT = Math.max(0, c.yieldT - dt);
    const reach = POLICE_CARS.yieldReach;
    for (const k of this.sirens) {
      const rx = c.x - k.x;
      const rz = c.z - k.z;
      const along = rx * k.dx + rz * k.dz;
      if (along <= 0 || along > reach || Math.abs(rx * k.dz - rz * k.dx) > 4) continue;
      if (c.dx * k.dx + c.dz * k.dz < 0.5) continue;
      c.yieldT = 1;
      return;
    }
  }

  /** Eases the lateral shift: toward the kerb while yielding, left of the lane while chasing, else back to 0. */
  private easeShift(c: Car, edge: LaneEdge, model: TrafficModel, chasing: boolean, dt: number): void {
    let want = 0;
    if (chasing) want = -POLICE_CARS.chaseShift;
    else if (c.yieldT > 0) {
      const laneOff = (edge.width / (2 * Math.max(1, edge.lanes))) * (c.lane + 0.5);
      want = Math.max(0, Math.min(POLICE_CARS.yieldShift, edge.width / 2 - laneOff - model.width / 2 - 0.1));
    }
    const step = 1.5 * dt;
    c.shift = Math.abs(want - c.shift) <= step ? want : c.shift + Math.sign(want - c.shift) * step;
  }

  private hideLens(unit: number): void {
    this.lenses.set(unit * 2, 0, -1000, 0, 0, 0, 0, 0, 0);
    this.lenses.set(unit * 2 + 1, 0, -1000, 0, 0, 0, 0, 0, 0);
  }

  /** Light bars (alternating sides while the siren is on) and the radar's list of patrol cars. */
  private publishPolice(): void {
    const lp = livePursuit;
    const m = this.lensMount;
    const flashA = Math.floor(this.flashT * POLICE_CARS.flashHz * 2) % 2 === 0;
    let n = 0;
    let nearest = Infinity;
    for (const c of this.cars) {
      const chase = c.chase;
      if (!chase) continue;
      const lit = chase.role !== 'leave';
      const yaw = Math.atan2(-c.dx, -c.dz);
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      for (let side = 0; side < 2; side++) {
        const lx = side === 0 ? -m.half : m.half;
        const on = lit && (side === 0) === flashA;
        this.lenses.set(
          chase.unit * 2 + side,
          c.x + lx * cos + m.z * sin,
          c.y + m.y,
          c.z - lx * sin + m.z * cos,
          yaw,
          on ? 1 : 0,
          0,
          0,
          0,
        );
      }
      if (lit && this.pb.active) nearest = Math.min(nearest, Math.hypot(c.x - this.pb.x, c.z - this.pb.z));
      let view = lp.cars[n];
      if (!view) {
        view = { x: 0, z: 0, dx: 0, dz: 1, block: false, siren: false };
        lp.cars.push(view);
      }
      view.x = c.x;
      view.z = c.z;
      view.dx = c.dx;
      view.dz = c.dz;
      view.block = chase.role === 'block';
      view.siren = lit;
      n++;
    }
    lp.count = n;
    lp.nearest = nearest;
  }
}
