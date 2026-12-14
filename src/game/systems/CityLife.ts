import type { BufferGeometry, Group, Material } from 'three/webgpu';
import { PointList } from '../../engine/core/PointGrid';
import type { NavWorld } from '../../engine/nav/NavWorld';
import type { Physics } from '../../engine/physics/Physics';
import { InstanceBatch, packColor } from '../../engine/render/InstanceBatch';
import type { TierId } from '../../engine/render/QualityTiers';
import { ANIMAL_BALANCE, CIVILIAN_BALANCE } from '../../content/combat';
import {
  ANIMALS,
  CORE_RADIUS_M,
  CROWD_LOD,
  CROWD_MIX,
  CROWD_MOTION,
  OUTFITS,
  SKIN_TONES,
  type Outfit,
  type OutfitId,
} from '../../content/pedestrians';
import { CROWD_TARGETS } from '../../content/pedestrians';
import { REALISTIC_HUMANS, encodeLook, pickLook } from '../../content/realisticHumans';
import { SIGNAL_HEADS, TRAFFIC_MIX, TAXI_LIVERY, pickTrafficPaint } from '../../content/traffic';
import { TAKEN_CLASS } from '../../content/vehicles';
import { ANIMAL_IDLE_POSE, ANIMAL_REST_LIFT, createAnimalGeometry } from '../factories/createAnimalGeometry';
import { createPedestrianGeometry } from '../factories/createPedestrianGeometry';
import { createPedestrianFarGeometry } from '../factories/createPedestrianLowGeometry';
import {
  createRealisticCrowdMaterial,
  realisticCrowdGeometry,
  specOf,
  type RealisticModel,
} from '../factories/realisticHumans';
import { createStoolGeometry } from '../factories/createStoolGeometry';
import { TRAFFIC_MODEL_DIMENSIONS, createTrafficVehicleGeometry } from '../factories/createTrafficVehicleGeometry';
import { loadPartModel } from '../factories/loadPartModel';
import { ANIMAL_SIT_PITCH, createCrowdMaterial, trafficLampGlow } from '../world/CrowdMaterial';
import { SignalHeads } from '../world/SignalHeads';
import { TrafficPlates } from '../world/TrafficPlates';
import { LodBatch } from '../world/LodBatch';
import { TrafficSystem, type PlayerThreat, type TrafficModel } from './TrafficSystem';
import { WalkerCrowd, crowdLevel, type PersonThreat, type WalkerKind } from './WalkerCrowd';
import { assetUrl, hasAsset } from '../../engine/streaming/assetUrl';
import { BLENDER_PART_URL } from '../../content/blenderParts';

const TARGETS = CROWD_TARGETS;

/** Stool slots: at most this many people sit at once. */
const MAX_STOOLS = 24;

type Rgb = readonly [number, number, number];

function pick<T>(list: readonly T[], rnd: () => number): T {
  return list[Math.floor(rnd() * list.length) % list.length] as T;
}

function packed(c: Rgb, jitter: number, rnd: () => number): number {
  const j = 1 + (rnd() * 2 - 1) * jitter;
  return packColor(c[0] * j, c[1] * j, c[2] * j);
}

export function outfitColors(o: Outfit, rnd: () => number): number[] {
  const top = pick(o.top, rnd);
  const bottom = o.matchingSuit ? top : pick(o.bottom, rnd);
  return [
    packed(pick(SKIN_TONES, rnd), 0.04, rnd),
    packed(pick(o.hair, rnd), 0.05, rnd),
    packed(top, 0.08, rnd),
    packed(bottom, o.matchingSuit ? 0.03 : 0.08, rnd),
    packed(pick(o.shoes, rnd), 0.05, rnd),
    packed(pick(o.accent, rnd), 0.06, rnd),
    packed(pick(o.headwear, rnd), 0.05, rnd),
    0,
  ];
}

function weightedIndex(weights: readonly number[], rnd: () => number): number {
  let total = 0;
  for (const w of weights) total += w;
  let r = rnd() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i] ?? 0;
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

/**
 * Brings the city to life: pedestrians in Kurdish and modern dress, street cats and dogs, and traffic,
 * all spawned around the player from the streamed nav data and drawn as GPU-animated instance batches.
 */
/** Procedural walkers swapped for the realistic cast: at least this far away and more than 80 degrees off the view axis. */
const RECYCLE_MIN_DIST_M = 45;
const RECYCLE_MIN_DOT = Math.cos((80 * Math.PI) / 180);

export class CityLife {
  readonly root: Group;
  readonly peds: WalkerCrowd;
  readonly animals: WalkerCrowd;
  readonly traffic: TrafficSystem;
  /** Licence plates of every traffic car (one draw); `update` after the batches are interpolated. */
  readonly plates: TrafficPlates;
  private readonly batches: InstanceBatch[] = [];
  /** The pedestrian batches that switch between the detailed and the cheap mesh by distance. */
  private readonly pedLods: LodBatch[] = [];
  private pedKinds: WalkerKind[] = [];
  private readonly realKinds: { outfit: OutfitId; models: number }[] = [];
  private readonly realModels: RealisticModel[] = [];
  private coreWeights: number[] = [];
  private cityWeights: number[] = [];
  /** Reused every step (no per-step garbage): walkers as obstacles for traffic, vehicles as threats for walkers. */
  private readonly walkerThreats = new PointList(512);
  private readonly carThreats = new PointList(64);
  private readonly signalHeads: SignalHeads;
  private readonly nav: NavWorld;
  /** The quality tier's pedestrian target before the time-of-day schedule scales it. */
  private tierPeds = 0;

  /** Shared GPU-animated ped material (the player and police use it too, so they share its shader). */
  readonly humanMaterial: Material;

  constructor(root: Group, nav: NavWorld, physics: Physics, realistic: readonly RealisticModel[] = []) {
    this.root = root;
    const humanMat = createCrowdMaterial({ bob: true });
    this.humanMaterial = humanMat;
    const staticMat = createCrowdMaterial({ bob: false });
    staticMat.emissiveNode = trafficLampGlow();
    const max = TARGETS.high;

    const pedKinds: WalkerKind[] = OUTFITS.map((o) => {
      const batch = new LodBatch(
        createPedestrianGeometry(o.id),
        createPedestrianFarGeometry(o.id),
        humanMat,
        Math.ceil(max.peds * 0.45),
        { ...CROWD_LOD.high, hysteresis: CROWD_LOD.hysteresis },
      );
      batch.object.name = `peds_${o.id}`;
      this.root.add(batch.object);
      this.pedLods.push(batch);
      return {
        batch,
        colors: (rnd: () => number) => outfitColors(o, rnd),
        speed: o.speed,
        scale: o.scale,
        stride: o.id === 'k_child' ? 0.95 : 1.4,
        idleChance: o.id === 'm_rank_choxa' ? 0.35 : 0.18,
        lateral: 0.55,
        fleeSpeed: 3.2,
        height: 1.75,
        // Children never take damage (CLAUDE.md §11): bullets pass through, they flee and despawn.
        immune: o.id === 'k_child',
        health: CIVILIAN_BALANCE.health,
        bodySeconds: CIVILIAN_BALANCE.bodySeconds,
        fall: 'back',
        // Old men in rank u choxa and formal wear sit on street stools in the old core.
        canSit: o.id === 'm_rank_choxa' || o.id === 'm_formal',
      };
    });
    this.pedKinds = pedKinds;
    this.addRealisticKinds(realistic);
    const stools = this.batch(createStoolGeometry(), staticMat, MAX_STOOLS);
    this.peds = new WalkerCrowd(
      nav,
      pedKinds,
      {
        stools,
        sitHere: (x, z) => Math.hypot(x, z) < CORE_RADIUS_M || this.nearOpenStall(x, z),
        spawnMin: 35,
        spawnMax: 110,
        despawn: 140,
        pickKind: (x, z, rnd) =>
          weightedIndex(Math.hypot(x, z) < CORE_RADIUS_M ? this.coreWeights : this.cityWeights, rnd),
      },
      7,
    );

    const animalKinds: WalkerKind[] = ANIMALS.map((a) => {
      const batch = this.batch(createAnimalGeometry(a.id), humanMat, max.animals);
      return {
        batch,
        colors: (rnd: () => number) => {
          const coat = packed(pick(a.coat, rnd), 0.08, rnd);
          return [coat, coat, coat, coat, coat, packed(pick(a.secondary, rnd), 0.05, rnd), coat, 0];
        },
        speed: a.speed,
        scale: a.scale,
        stride: a.id === 'cat' ? 0.45 : 0.8,
        idleChance: a.id === 'cat' ? 0.55 : 0.35,
        lateral: 0.8,
        fleeSpeed: a.id === 'cat' ? 4 : 4.5,
        height: 0.5,
        immune: false,
        health: ANIMAL_BALANCE.health,
        bodySeconds: ANIMAL_BALANCE.bodySeconds,
        fall: 'side',
        rest: {
          pose: ANIMAL_IDLE_POSE[a.id],
          lift: ANIMAL_REST_LIFT[a.id],
          pitch: ANIMAL_IDLE_POSE[a.id] === 'animalSit' ? ANIMAL_SIT_PITCH : 0,
        },
      };
    });
    const animalCore = ANIMALS.map((a) => a.coreShare);
    const animalCity = ANIMALS.map((a) => a.cityShare);
    this.animals = new WalkerCrowd(
      nav,
      animalKinds,
      {
        spawnMin: 30,
        spawnMax: 100,
        despawn: 130,
        pickKind: (x, z, rnd) => weightedIndex(Math.hypot(x, z) < CORE_RADIUS_M ? animalCore : animalCity, rnd),
      },
      99,
    );

    const models: TrafficModel[] = TRAFFIC_MIX.map((m) => {
      const dims = TRAFFIC_MODEL_DIMENSIONS[m.model];
      const batch = this.batch(
        createTrafficVehicleGeometry(m.model, { taxi: m.taxi }),
        staticMat,
        Math.ceil(max.cars * 0.7),
      );
      return {
        batch,
        length: dims.length,
        width: dims.width,
        height: dims.height,
        weight: m.weight,
        carjackable: m.model in TAKEN_CLASS,
        taxi: m.taxi,
        model: m.model,
        colors: (rnd: () => number) => {
          const body = m.taxi ? TAXI_LIVERY.body : pickTrafficPaint(rnd);
          const accent = m.taxi ? TAXI_LIVERY.accent : body;
          const b = packed(body, 0.03, rnd);
          return [b, b, b, b, b, packed(accent, 0, rnd), b, 0];
        },
      };
    });
    this.traffic = new TrafficSystem(nav, physics, models, { spawnMin: 50, spawnMax: 240, despawn: 320 });
    // Detailed Blender cars (tools/landmarks/build_cars.py) replace the procedural bodies once loaded; the
    // procedural ones stay if a model can't be fetched.
    TRAFFIC_MIX.forEach((m, i) => {
      const batch = models[i]?.batch;
      if (!batch) return;
      const path = BLENDER_PART_URL.car(m.model, m.taxi);
      // Not every traffic model has a Blender body yet (the hatchback): it keeps the procedural one.
      if (!hasAsset(path)) return;
      const url = assetUrl(path);
      loadPartModel(url).then(
        (g) => batch.setBase(g),
        (err: unknown) => console.error(`${url}: keeping the procedural car`, err),
      );
    });
    this.plates = new TrafficPlates(this.traffic.models);
    root.add(this.plates.mesh);
    this.nav = nav;
    // Lamps glow with their own colour (crowd shader plus an emissive term: one extra program, shared by every head).
    const lampMat = createCrowdMaterial({ bob: false });
    lampMat.emissiveNode = lampMat.colorNode?.mul(SIGNAL_HEADS.glow) ?? null;
    this.signalHeads = new SignalHeads(root, staticMat, lampMat, physics);
    this.setTier('high');
  }

  /**
   * Realistic models (ADR-045): near mesh = lod1, far = lod2, each its own textured material. Each model walks as every
   * crowd outfit it stands in for (that outfit's colours and behaviour), and the realistic models of an outfit share
   * `crowdShare` of its place in the mix. Rebuilds the mix weights from every model added so far.
   */
  private addRealisticKinds(models: readonly RealisticModel[]): void {
    const max = TARGETS.high;
    this.realModels.push(...models);
    for (const model of models) {
      const spec = specOf(model.id);
      const batch = new LodBatch(
        realisticCrowdGeometry(model, 1),
        realisticCrowdGeometry(model, 2),
        createRealisticCrowdMaterial(model),
        Math.ceil(max.peds * REALISTIC_HUMANS.crowdShare * 0.5),
        { ...CROWD_LOD.high, hysteresis: CROWD_LOD.hysteresis },
      );
      batch.object.name = `peds_${model.id}`;
      this.root.add(batch.object);
      this.pedLods.push(batch);
      for (const outfitId of spec.crowd) {
        const i = OUTFITS.findIndex((o) => o.id === outfitId);
        const kind = this.pedKinds[i];
        const outfit = OUTFITS[i];
        if (!kind || !outfit) continue;
        this.pedKinds.push({
          ...kind,
          batch,
          // Slot 7 is free on realistic models: it carries the person's hair style, facial hair and build.
          colors: (rnd) => {
            const colors = outfitColors(outfit, rnd);
            colors[7] = encodeLook(pickLook(spec, rnd));
            return colors;
          },
        });
        this.realKinds.push({ outfit: outfitId, models: 0 });
      }
    }
    const share = REALISTIC_HUMANS.crowdShare;
    const modelsOf = (outfitId: OutfitId): number =>
      this.realModels.filter((m) => specOf(m.id).crowd.includes(outfitId)).length;
    for (const k of this.realKinds) k.models = modelsOf(k.outfit);
    const realOutfits = new Set(this.realKinds.map((k) => k.outfit));
    const mixWeights = (key: 'core' | 'city'): number[] => [
      ...OUTFITS.map((o) => (CROWD_MIX[key][o.id] ?? 0) * (realOutfits.has(o.id) ? 1 - share : 1)),
      ...this.realKinds.map((k) => ((CROWD_MIX[key][k.outfit] ?? 0) * share) / k.models),
    ];
    this.coreWeights = mixWeights('core');
    this.cityWeights = mixWeights('city');
  }

  /** Adds the realistic cast after the crowd is already walking (they stream in once play has started). */
  addRealistic(models: readonly RealisticModel[]): void {
    const first = this.pedKinds.length;
    this.addRealisticKinds(models);
    this.peds.addKinds(this.pedKinds.slice(first));
    const withCast = new Set(this.realKinds.map((k) => k.outfit));
    this.peds.setRecyclable(OUTFITS.flatMap((o, i) => (withCast.has(o.id) ? [i] : [])));
  }

  private batch(geometry: BufferGeometry, material: Material, capacity: number): InstanceBatch {
    // Poses are written once per simulation step; drawn interpolated between steps.
    const b = new InstanceBatch(geometry, material, capacity, true);
    this.root.add(b.mesh);
    this.batches.push(b);
    return b;
  }

  /** Tea outside the old core: street stools are allowed beside an open food stall. */
  private nearOpenStall(x: number, z: number): boolean {
    const r = CROWD_MOTION.stallSitRadius;
    return this.peds.spots.some((s) => s.open && !s.shop && (s.x - x) ** 2 + (s.z - z) ** 2 <= r * r);
  }

  /** `share` is the player's crowd density setting (0–1 of the tier's targets). */
  setTier(tier: TierId, share = 1): void {
    const t = TARGETS[tier];
    this.tierPeds = Math.round(t.peds * share);
    this.peds.target = this.tierPeds;
    this.animals.target = Math.round(t.animals * share);
    this.traffic.target = Math.round(t.cars * share);
    this.plates.enabled = tier !== 'low';
    const lod = CROWD_LOD[tier];
    for (const b of this.pedLods) b.setRules({ ...lod, hysteresis: CROWD_LOD.hysteresis });
  }

  get stats(): { peds: number; animals: number; cars: number } {
    return { peds: this.peds.count, animals: this.animals.count, cars: this.traffic.count };
  }

  set onHonk(fn: ((x: number, z: number) => void) | null) {
    this.traffic.onHonk = fn;
  }

  /** Gunfire at (x, z): people and animals nearby run from it. */
  panicAt(x: number, z: number, radius: number, seconds: number): void {
    this.peds.panicAt(x, z, radius, seconds);
    this.animals.panicAt(x, z, radius, seconds);
  }

  /** `person` is the on-foot player (walkers step around them); `player` is the car or person traffic reacts to. */
  /** `hour` is the clock (0–24): it sets how many people are out where the player is (`CROWD_SCHEDULE`), scaled by `boost` (city events). */
  update(
    dt: number,
    fx: number,
    fz: number,
    player: PlayerThreat | null,
    person: PersonThreat | null = null,
    hour = 12,
    boost: { readonly people: number; readonly groups: number } = { people: 1, groups: 0 },
    view: { readonly dx: number; readonly dz: number } | null = null,
  ): void {
    const level = crowdLevel(hour, Math.hypot(fx, fz) < CORE_RADIUS_M);
    // the tier's target stays the ceiling: a calendar boost fills up to it, never past the §13 budget
    this.peds.target = Math.round(this.tierPeds * Math.min(1, level.people * boost.people));
    this.peds.groupChance = Math.max(level.groups, boost.groups);
    this.carThreats.clear();
    this.traffic.threats(this.carThreats);
    if (player) this.carThreats.push(player.x, player.z, player.vx, player.vz);
    for (const b of this.pedLods) b.setViewer(fx, fz);
    this.peds.update(dt, fx, fz, this.carThreats, person);
    if (view) this.peds.recycleBehind(fx, fz, view.dx, view.dz, RECYCLE_MIN_DIST_M, RECYCLE_MIN_DOT);
    this.animals.update(dt, fx, fz, this.carThreats, person);
    this.walkerThreats.clear();
    this.peds.positions(this.walkerThreats);
    this.animals.positions(this.walkerThreats);
    this.traffic.update(dt, fx, fz, player, this.walkerThreats);
    this.signalHeads.update(this.nav, this.traffic.signalClock);
  }
}
