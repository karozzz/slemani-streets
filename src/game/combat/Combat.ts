import type * as RAPIER from '@dimforge/rapier3d';
import { Vector3, type Material, type Object3D } from 'three/webgpu';
import {
  CIVILIAN_BALANCE,
  CREW_BALANCE,
  HEAT_RULES,
  PLAYER_BALANCE,
  POLICE_BALANCE,
  weaponDef,
  type Crime,
  type WeaponId,
} from '../../content/combat';
import { LANDMARKS } from '../../content/landmarks';
import type { Projection } from '../../engine/geo/projection';
import type { NavWorld } from '../../engine/nav/NavWorld';
import { PASS_CAR_BARRIERS, type Physics } from '../../engine/physics/Physics';
import type { OnFootPlayer } from '../player/OnFootPlayer';
import type { PlayerProgress } from '../state/PlayerProgress';
import type { CityLife } from '../systems/CityLife';
import { CrewSystem, type CrewShot } from '../systems/Crews';
import { Heat } from '../systems/Heat';
import { PoliceSystem, type PoliceShot } from '../systems/Police';
import type { GameAudio } from '../systems/VehicleAudio';
import type { WalkerCrowd } from '../systems/WalkerCrowd';
import { Arsenal } from './Arsenal';
import { coneDirection, damageAt, type V3 } from './Ballistics';
import { insideZone, landmarkZones, radiusOutsideZones, rayZoneEntry, type NoWeaponZone } from './noWeaponZones';
import { CombatFx } from './CombatFx';
import { buzz } from '../../engine/input/haptics';

/** Per-step weapon input (on foot). */
export interface WeaponIntent {
  readonly trigger: boolean;
  readonly aiming: boolean;
  readonly reload: boolean;
  /** Weapon slot pressed (1–4) or 0. */
  readonly slot: number;
  /** Mouse wheel / weapon button: −1, 0 or 1. */
  readonly cycle: number;
  /** Put the gun away (fists). */
  readonly holster: boolean;
  /** Weapon chosen on the weapon wheel this step, or null. */
  readonly pick: WeaponId | null;
}

/** Everything combat needs to know about the player and the camera this step. */
export interface CombatContext {
  /** On foot and standing (weapons usable). */
  readonly armed: boolean;
  readonly player: OnFootPlayer;
  /** Player position when not on foot (in a car) for police and heat. */
  readonly position: V3;
  readonly speed: number;
  /** Crouched: steadier aim. */
  readonly crouched: boolean;
  /** Camera position and view direction (aim ray). */
  readonly eye: V3;
  readonly look: V3;
  /** Listener for positional sound. */
  readonly listener: { readonly x: number; readonly z: number; readonly yaw: number };
}

/** Snapshot for the HUD. */
export interface CombatHud {
  health: number;
  armor: number;
  weapon: WeaponId;
  mag: number;
  reserve: number;
  reloading: number;
  heat: number;
  searching: boolean;
  /** Escape timer while searching, 0–1 in 2 % steps (the heat meter's rim empties as it runs). */
  escape: number;
  cash: number;
  noWeaponZone: boolean;
  /** Crosshair cone half-angle (degrees). */
  spread: number;
  knockedOut: boolean;
  /** The heat went to zero because it was settled (a fine, a respray, lying low), not escaped. */
  settled: boolean;
}

/**
 * Distance to the city (terrain, walls, cars) along a ray, ignoring character capsules: people, police and crew are
 * resolved by their own hit tests, so their colliders must never stop a bullet first.
 */
export function worldRay(physics: Physics, o: V3, d: V3, max: number, exclude?: RAPIER.RigidBody): number | null {
  const R = physics.rapier;
  const hit = physics.world.castRay(
    new R.Ray(o, d),
    max,
    true,
    undefined,
    PASS_CAR_BARRIERS,
    undefined,
    exclude,
    (c: RAPIER.Collider) => c.shape.type !== R.ShapeType.Capsule,
  );
  return hit ? hit.timeOfImpact : null;
}

/** What `bystanderOnLine` asks of the crowd (a `WalkerCrowd`). */
export type BystanderQuery = Pick<WalkerCrowd, 'hit' | 'anyWithin'>;

/**
 * Spacing (m) of the proximity samples along a shot line, endpoints included, and their radius. Any walker whose
 * centre lies within 0.6 m (horizontally) of the segment is within sqrt(0.25² + 0.6²) ≈ 0.65 m of some sample, so it
 * is caught — children (about 0.3 m wide, immune to `hit`) included.
 */
const BLOCK_STEP = 0.5;
const BLOCK_RADIUS = 0.66;
const blockFrom: V3 = { x: 0, y: 0, z: 0 };
const blockDir: V3 = { x: 0, y: 0, z: 0 };

/**
 * True when a person stands on the segment (from → to): a hittable walker on the ray, or anyone (children too) within
 * 0.6 m of it. Armed police and crews never fire then (CLAUDE.md §11).
 */
export function bystanderOnLine(
  peds: BystanderQuery,
  fromX: number,
  fromY: number,
  fromZ: number,
  toX: number,
  toY: number,
  toZ: number,
): boolean {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const dz = toZ - fromZ;
  const len = Math.hypot(dx, dy, dz);
  if (len > 1e-6) {
    blockFrom.x = fromX;
    blockFrom.y = fromY;
    blockFrom.z = fromZ;
    blockDir.x = dx / len;
    blockDir.y = dy / len;
    blockDir.z = dz / len;
    if (peds.hit(blockFrom, blockDir, len) !== null) return true;
  }
  const steps = Math.max(1, Math.ceil(len / BLOCK_STEP));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (peds.anyWithin(fromX + dx * t, fromZ + dz * t, BLOCK_RADIUS)) return true;
  }
  return false;
}

/** Seconds a hip-fired weapon stays raised after the last shot. */
const RAISE_SECONDS = 1.2;
/** How long the punching arm stays out. */
const PUNCH_SECONDS = 0.22;

/** A crime against one victim, held until the whole shot is resolved. */
interface VolleyCrime {
  crime: Crime;
  witnessed: boolean;
  x: number;
  z: number;
}

/** What a shot or punch can hit, nearest first. */
type Struck = {
  readonly kind: 'cop' | 'crew' | 'ped' | 'animal';
  readonly index: number;
  readonly distance: number;
  readonly headshot: boolean;
} | null;

/**
 * Weapons, damage, heat, police and story crews (GDD §6.4–6.6) on top of the city. Adults, police, crew members and
 * street animals can be shot (they fall — no gore); children and flags never take damage; weapons are holstered in
 * sacred and memorial places (CLAUDE.md §11).
 */
export class Combat {
  readonly arsenal = new Arsenal();
  readonly heat = new Heat();
  readonly police: PoliceSystem;
  private settled = false;
  readonly crews: CrewSystem;
  readonly fx: CombatFx;
  health: number = PLAYER_BALANCE.maxHealth;
  armor: number = PLAYER_BALANCE.startArmor;
  /** Seconds since the player last took damage or fired. */
  private calm = 0;
  private raised = 0;
  /** Seconds knocked out, or −1. */
  private knockedOut = -1;
  /** Called once the knocked-out screen has run its course. */
  onRecover: (() => void) | null = null;
  /** Hit markers for the HUD: increments on each hit dealt / damage taken. */
  hitsDealt = 0;
  hitsTaken = 0;
  /** Times the police search ran out (the player got away); counted by the stats. */
  escapes = 0;
  /** Camera recoil to apply (degrees), consumed by the camera each frame. */
  kick = 0;
  /** Direction (world yaw) the last damage came from. */
  damageFromYaw = 0;
  private readonly zones: readonly NoWeaponZone[];
  private inZone = false;
  private readonly dir = { x: 0, y: 0, z: 0 };
  private readonly muzzle = new Vector3();
  private readonly rnd = Math.random;
  private punchT = 0;
  /** Seconds since the last aim check (see `scanAim`). */
  private scanT = 0;
  /** While a shot's pellets resolve: the worst crime so far against each person hit, reported once at the end. */
  private volley: Map<string, VolleyCrime> | null = null;

  constructor(
    private readonly physics: Physics,
    private readonly life: CityLife,
    private readonly audio: GameAudio,
    nav: NavWorld,
    projection: Projection,
    root: Object3D,
    crowdMaterial: Material,
    private readonly progress: PlayerProgress,
  ) {
    this.fx = new CombatFx(root);
    this.zones = landmarkZones(LANDMARKS, (lat, lon) => projection.toLocal(lat, lon));
    this.police = new PoliceSystem(physics, nav, root, crowdMaterial, this.zones, this.lineBlocked);
    this.crews = new CrewSystem(physics, root, crowdMaterial, CREW_BALANCE, this.zones, this.lineBlocked);
  }

  /** Whether a person stands on the segment (from → to): armed police and crews hold fire then. */
  private readonly lineBlocked = (
    fromX: number,
    fromY: number,
    fromZ: number,
    toX: number,
    toY: number,
    toZ: number,
  ): boolean => bystanderOnLine(this.life.peds, fromX, fromY, fromZ, toX, toY, toZ);

  /** Inside a no-weapon zone (mosque, shrine, memorial): weapons holstered, no fire. */
  noWeaponsAt(x: number, z: number): boolean {
    return insideZone(this.zones, x, z);
  }

  /** A punch is being thrown (the arm is out). */
  get punching(): boolean {
    return this.punchT > 0;
  }

  /** The gun is up (aiming, or just fired from the hip). */
  get weaponRaised(): boolean {
    return this.raised > 0;
  }

  get isKnockedOut(): boolean {
    return this.knockedOut >= 0;
  }

  step(dt: number, intent: WeaponIntent, ctx: CombatContext): void {
    const p = ctx.position;
    this.inZone = this.noWeaponsAt(p.x, p.z);
    const armed = ctx.armed && !this.inZone && this.knockedOut < 0;
    if (armed) {
      if (intent.slot > 0) {
        const id = this.arsenal.owned.find((w) => weaponDef(w).slot === intent.slot);
        if (id) this.arsenal.select(id);
      }
      if (intent.cycle !== 0) this.arsenal.cycle(intent.cycle > 0 ? 1 : -1);
      if (intent.holster) this.arsenal.select('fists');
      if (intent.pick) this.arsenal.select(intent.pick);
      if (intent.reload && this.arsenal.reload()) this.audio.reload('out');
    }
    // A no-weapon zone still lets the player put the gun away (fists is all the wheel offers there).
    if (!armed && ctx.armed && this.knockedOut < 0 && intent.pick === 'fists') this.arsenal.select('fists');
    const wasReloading = this.arsenal.reloading;
    // A semi-auto press is remembered for a moment; it must not outlive the right to fire.
    if (!armed) this.arsenal.clearPress();
    const result = this.arsenal.update(dt, armed && intent.trigger);
    if (wasReloading && !this.arsenal.reloading) this.audio.reload('in');
    if (result === 'empty') this.audio.dryFire();
    this.punchT = Math.max(0, this.punchT - dt);
    if (result === 'fired' && armed) {
      if (this.arsenal.current.melee) this.punch(ctx);
      else this.fire(ctx, intent.aiming);
    }
    this.raised = armed && intent.aiming ? RAISE_SECONDS : Math.max(0, this.raised - dt);
    this.scanAim(dt, armed, ctx);

    // Police, crews and heat.
    const flat = Math.hypot(ctx.look.x, ctx.look.z);
    const suspect = {
      x: p.x,
      y: p.y,
      z: p.z,
      speed: ctx.speed,
      down: this.knockedOut >= 0,
      sanctuary: this.inZone,
      lookX: flat > 0.001 ? ctx.look.x / flat : undefined,
      lookZ: flat > 0.001 ? ctx.look.z / flat : undefined,
      aimX: flat > 0.001 ? ctx.look.x / flat : undefined,
      aimZ: flat > 0.001 ? ctx.look.z / flat : undefined,
      // Raised fists are not a weapon: police and crews only take cover from a gun pointed at them.
      armed: this.raised > 0 && !this.arsenal.current.melee,
    };
    const seen = this.police.update(dt, this.heat.level, suspect, (shot) => this.policeShot(shot, ctx));
    // A refused stop or a rammed patrol car is a crime the police name themselves (G15, G14).
    const raise = this.police.takeEscalation();
    if (raise > 0) this.heat.raiseTo(raise, p.x, p.z);
    this.crews.update(dt, suspect, (shot) => this.crewShot(shot, ctx));
    // Knocked out, nobody sees the player, so the search timer runs out on its own: that is no escape.
    if (this.heat.update(dt, seen, p.x, p.z) === 'cleared' && this.knockedOut < 0) this.escapes++;
    if (this.heat.level > 0) this.settled = false;

    // Health regeneration out of combat, knock-out timer.
    this.calm += dt;
    if (this.knockedOut >= 0) {
      this.knockedOut += dt;
      if (this.knockedOut >= PLAYER_BALANCE.knockoutSeconds) this.recover();
    } else if (this.calm > PLAYER_BALANCE.regenDelay) {
      const cap = PLAYER_BALANCE.maxHealth * PLAYER_BALANCE.regenTo;
      if (this.health < cap) this.health = Math.min(cap, this.health + PLAYER_BALANCE.regenPerSec * dt);
    }
    if (ctx.armed && this.knockedOut < 0) {
      const got = this.fx.collectCash(p.x, p.y, p.z);
      if (got > 0) {
        this.progress.addCash(got);
        this.audio.feature('coin');
      }
    }
  }

  /**
   * While a gun (not fists) is up, a few times a second the aim ray is tested against people and animals in range so
   * they react to being covered: adults raise their hands, children and animals run. Never inside a no-weapon zone
   * (`armed` is false there) and the ray stops at walls and zone edges.
   */
  private scanAim(dt: number, armed: boolean, ctx: CombatContext): void {
    if (!armed || this.raised <= 0 || this.arsenal.current.melee) {
      this.scanT = 0;
      return;
    }
    this.scanT += dt;
    if (this.scanT < CIVILIAN_BALANCE.aimScanInterval) return;
    const elapsed = this.scanT;
    this.scanT = 0;
    const o = ctx.eye;
    const d = ctx.look;
    const open = Math.min(
      CIVILIAN_BALANCE.aimRange,
      worldRay(this.physics, o, d, CIVILIAN_BALANCE.aimRange, ctx.player.character.body) ?? Infinity,
    );
    const reach = Math.min(open, rayZoneEntry(this.zones, o.x, o.z, d.x, d.z, open));
    const from = ctx.position;
    const ped = this.life.peds.hit(o, d, reach, true);
    if (ped && this.standsOutside(this.life.peds, ped.index))
      this.life.peds.threaten(ped.index, from.x, from.z, elapsed);
    const animal = this.life.animals.hit(o, d, reach, true);
    if (animal && this.standsOutside(this.life.animals, animal.index)) {
      this.life.animals.threaten(animal.index, from.x, from.z, elapsed);
    }
  }

  /** Render-rate effect updates. */
  render(dt: number): void {
    this.fx.update(dt);
  }

  hud(aiming: boolean, moving: boolean): CombatHud {
    const ammo = this.arsenal.ammo();
    return {
      health: this.health,
      armor: this.armor,
      weapon: this.arsenal.current.id,
      mag: ammo.mag,
      reserve: ammo.reserve,
      reloading: this.arsenal.reloading ? this.arsenal.reloadProgress : -1,
      heat: this.heat.level,
      searching: this.heat.searching,
      escape: Math.round(this.heat.escapeProgress * 50) / 50,
      cash: this.progress.cash,
      noWeaponZone: this.inZone,
      spread: this.arsenal.spreadDeg(aiming, moving),
      knockedOut: this.knockedOut >= 0,
      settled: this.settled,
    };
  }

  /** Clears the heat as settled, not escaped: the HUD shows no "You lost them". */
  settleHeat(): void {
    this.heat.clear();
    this.settled = true;
  }

  /** One trigger pull: every pellet is a hitscan ray from the camera through the crosshair cone. */
  private fire(ctx: CombatContext, aiming: boolean): void {
    const def = this.arsenal.current;
    const player = ctx.player;
    this.raised = RAISE_SECONDS;
    this.calm = 0;
    this.kick += def.recoilDeg;
    const m = player.muzzle(def.id, this.muzzle);
    const from = { x: m.x, y: m.y, z: m.z };
    this.fx.muzzleFlash(from, player.yaw);
    this.audio.gunshot(def.sound, from.x, from.z, ctx.listener.x, ctx.listener.z, ctx.listener.yaw);
    // Start the ray level with the player so nothing behind them (between camera and player) is hit.
    const chest = {
      x: player.position.x - ctx.eye.x,
      y: player.position.y + 1.3 - ctx.eye.y,
      z: player.position.z - ctx.eye.z,
    };
    const skip = Math.max(0, chest.x * ctx.look.x + chest.y * ctx.look.y + chest.z * ctx.look.z);
    const origin = {
      x: ctx.eye.x + ctx.look.x * skip,
      y: ctx.eye.y + ctx.look.y * skip,
      z: ctx.eye.z + ctx.look.z * skip,
    };
    const spread = this.arsenal.spreadDeg(aiming, player.moving) * (ctx.crouched ? PLAYER_BALANCE.crouchSpread : 1);
    let hitSomeone = false;
    const volley = new Map<string, VolleyCrime>();
    this.volley = volley;
    for (let k = 0; k < def.pellets; k++) {
      coneDirection(ctx.look, spread, this.rnd, this.dir);
      if (this.pellet(origin, this.dir, from, def.range, ctx)) hitSomeone = true;
    }
    this.volley = null;
    // Heat counts crimes, not pellets: one per person hit, the worst outcome (a kill over a wound).
    for (const c of volley.values()) this.crime(c.crime, c.witnessed, c.x, c.z);
    if (hitSomeone) this.hitsDealt++;
    const witnessed = this.witnessed(from.x, from.z);
    this.heat.report('gunfire', witnessed, from.x, from.z);
    this.crews.hearShot(from.x, from.z);
    this.alarm(from.x, from.z);
  }

  /** Gunfire frightens people around (x, z), but the noise never reaches into a no-weapon zone. */
  private alarm(x: number, z: number, radius: number = CIVILIAN_BALANCE.panicRadius): void {
    const clear = radiusOutsideZones(this.zones, x, z, radius);
    if (clear > 0) this.life.panicAt(x, z, clear, CIVILIAN_BALANCE.panicSeconds);
  }

  /**
   * A punch: three short rays from the chest along the view (straight, and ±20°) — the first person within reach
   * takes the hit. Fists never hurt children either (they are skipped by the hit tests).
   */
  private punch(ctx: CombatContext): void {
    const def = this.arsenal.current;
    const p = ctx.player.position;
    this.punchT = PUNCH_SECONDS;
    this.raised = Math.max(this.raised, PUNCH_SECONDS);
    this.calm = 0;
    this.kick += def.recoilDeg;
    const flat = Math.hypot(ctx.look.x, ctx.look.z) || 1;
    const fx = ctx.look.x / flat;
    const fz = ctx.look.z / flat;
    const o = { x: p.x, y: p.y + 1.35, z: p.z };
    for (const a of [0, 0.35, -0.35]) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      const d = { x: fx * c - fz * s, y: -0.05, z: fx * s + fz * c };
      const target = this.strike(o, d, def.range);
      if (!target) continue;
      const at = { x: o.x + d.x * target.distance, y: o.y + d.y * target.distance, z: o.z + d.z * target.distance };
      this.fx.impact(at, 0.35);
      this.audio.bulletImpact('soft', at.x, at.z, ctx.listener.x, ctx.listener.z, ctx.listener.yaw);
      this.hitsDealt++;
      this.applyHit(target, damageAt(def, target.distance, target.headshot), p.x, p.z);
      return;
    }
  }

  /**
   * Nearest person, crew member, officer or animal along a ray within `max` m (children are never hit). The ray ends
   * where it would enter a no-weapon zone, and anyone standing inside one is never struck.
   */
  private strike(o: V3, d: V3, max: number): Struck {
    let reach = Math.min(max, rayZoneEntry(this.zones, o.x, o.z, d.x, d.z, max));
    if (reach <= 0) return null;
    let best: Struck = null;
    const ped = this.life.peds.hit(o, d, reach);
    if (ped && this.standsOutside(this.life.peds, ped.index)) {
      best = { kind: 'ped', ...ped };
      reach = ped.distance;
    }
    const cop = this.police.hit(o, d, reach);
    if (cop && !insideZone(this.zones, cop.x, cop.z)) {
      best = { kind: 'cop', ...cop };
      reach = cop.distance;
    }
    const crew = this.crews.hit(o, d, reach);
    if (crew && !insideZone(this.zones, crew.x, crew.z)) {
      best = { kind: 'crew', ...crew };
      reach = crew.distance;
    }
    const animal = this.life.animals.hit(o, d, reach);
    if (animal && this.standsOutside(this.life.animals, animal.index)) best = { kind: 'animal', ...animal };
    return best;
  }

  /**
   * The struck walker's own feet are outside every zone. A ray that only grazes a zone edge can still clip someone
   * standing just inside it, so the hit point alone is not enough.
   */
  private standsOutside(crowd: WalkerCrowd, index: number): boolean {
    const at = crowd.standingAt(index);
    return at !== null && !insideZone(this.zones, at.x, at.z);
  }

  /** Damage to whoever was struck, and the crime it is (heat only when witnessed). */
  private applyHit(t: NonNullable<Struck>, dmg: number, fromX: number, fromZ: number): void {
    if (t.kind === 'cop') {
      const r = this.police.damage(t.index, dmg, fromX, fromZ);
      if (r) this.victimCrime(t, r.killed ? 'copMurder' : 'copAssault', true, r.x, r.z);
      return;
    }
    if (t.kind === 'crew') {
      const r = this.crews.damage(t.index, dmg, fromX, fromZ);
      if (r?.killed) this.victimCrime(t, 'crewKill', this.witnessed(r.x, r.z), r.x, r.z);
      return;
    }
    if (t.kind === 'animal') {
      const r = this.life.animals.damage(t.index, dmg, fromX, fromZ);
      if (r?.killed) this.alarm(r.x, r.z, CIVILIAN_BALANCE.panicRadius * 0.5);
      return;
    }
    const r = this.life.peds.damage(t.index, dmg, fromX, fromZ);
    if (!r) return;
    if (r.killed) {
      const [lo, hi] = CIVILIAN_BALANCE.cashDrop;
      this.fx.dropCash(r.x, r.y, r.z, Math.round(lo + (hi - lo) * this.rnd()));
    }
    this.victimCrime(t, r.killed ? 'murder' : 'assault', this.witnessed(r.x, r.z, t.index), r.x, r.z);
  }

  /** Reports a crime against `t` now, or, mid-shot, keeps only the worst one per victim until the shot is resolved. */
  private victimCrime(t: NonNullable<Struck>, crime: Crime, witnessed: boolean, x: number, z: number): void {
    if (!this.volley) {
      this.crime(crime, witnessed, x, z);
      return;
    }
    const key = `${t.kind}:${t.index}`;
    const prev = this.volley.get(key);
    if (!prev) {
      this.volley.set(key, { crime, witnessed, x, z });
      return;
    }
    prev.witnessed ||= witnessed;
    if (HEAT_RULES.points[crime] > HEAT_RULES.points[prev.crime]) {
      prev.crime = crime;
      prev.x = x;
      prev.z = z;
    }
  }

  /** Resolves one pellet: nearest of people, police, crew, animals and the world. Returns true when it hit someone. */
  private pellet(o: V3, d: V3, muzzle: V3, range: number, ctx: CombatContext): boolean {
    const exclude: RAPIER.RigidBody = ctx.player.character.body;
    const world = worldRay(this.physics, o, d, range, exclude);
    // The bullet ends at the edge of a no-weapon zone: nothing inside one can be struck.
    const open = world ?? range;
    const reach = Math.min(open, rayZoneEntry(this.zones, o.x, o.z, d.x, d.z, open));
    const target = this.strike(o, d, reach);
    const dist = target ? target.distance : reach;
    const end = { x: o.x + d.x * dist, y: o.y + d.y * dist, z: o.z + d.z * dist };
    this.fx.tracer(muzzle, end);
    if (target) {
      const def = this.arsenal.current;
      const fromDist = Math.hypot(end.x - muzzle.x, end.y - muzzle.y, end.z - muzzle.z);
      this.applyHit(target, damageAt(def, fromDist, target.headshot), muzzle.x, muzzle.z);
      this.fx.impact(end, 0.5);
      return true;
    }
    if (reach < open) {
      this.fx.impact(end, 0.4);
    } else if (world !== null) {
      this.fx.impact(end);
      this.audio.bulletImpact('hard', end.x, end.z, ctx.listener.x, ctx.listener.z, ctx.listener.yaw);
    }
    return false;
  }

  private crime(crime: Crime, witnessed: boolean, x: number, z: number): void {
    this.heat.report(crime, witnessed, x, z);
  }

  private witnessed(x: number, z: number, excludePed = -1): boolean {
    const r = HEAT_RULES.witnessRadius;
    return this.life.peds.anyWithin(x, z, r, excludePed) || this.police.anyWithin(x, z, r * 1.5);
  }

  private policeShot(shot: PoliceShot, ctx: CombatContext): void {
    this.fx.tracer(shot.from, shot.to, 0.8);
    this.fx.muzzleFlash(shot.from, Math.atan2(-(shot.to.x - shot.from.x), -(shot.to.z - shot.from.z)));
    this.audio.gunshot(
      { crack: 0.65, body: 0.4, tail: 0.45 },
      shot.from.x,
      shot.from.z,
      ctx.listener.x,
      ctx.listener.z,
      ctx.listener.yaw,
    );
    // Police gunfire frightens bystanders just like anyone else's.
    this.alarm(shot.from.x, shot.from.z);
    if (!shot.hit) {
      this.fx.impact(shot.to, 0.6);
      return;
    }
    this.damageFromYaw = Math.atan2(-(shot.from.x - shot.to.x), -(shot.from.z - shot.to.z));
    this.takeDamage(POLICE_BALANCE.damage);
  }

  private crewShot(shot: CrewShot, ctx: CombatContext): void {
    this.fx.tracer(shot.from, shot.to, 0.8);
    this.fx.muzzleFlash(shot.from, Math.atan2(-(shot.to.x - shot.from.x), -(shot.to.z - shot.from.z)));
    this.audio.gunshot(
      { crack: 0.55, body: 0.5, tail: 0.5 },
      shot.from.x,
      shot.from.z,
      ctx.listener.x,
      ctx.listener.z,
      ctx.listener.yaw,
    );
    this.alarm(shot.from.x, shot.from.z);
    if (!shot.hit) {
      this.fx.impact(shot.to, 0.6);
      return;
    }
    this.damageFromYaw = Math.atan2(-(shot.from.x - shot.to.x), -(shot.from.z - shot.to.z));
    this.takeDamage(CREW_BALANCE.damage);
  }

  /** Damage to the player; armor soaks part of it first. */
  takeDamage(amount: number): void {
    if (this.knockedOut >= 0) return;
    const b = PLAYER_BALANCE;
    const soak = Math.min(this.armor, amount * b.armorAbsorb);
    this.armor -= soak;
    this.health -= amount - soak;
    this.calm = 0;
    this.hitsTaken++;
    buzz('hit');
    if (this.health <= 0) {
      this.health = 0;
      this.knockedOut = 0;
    }
  }

  /** Restores health (a cup of tea, a first-aid kit); nothing while knocked out. */
  heal(amount: number): void {
    if (this.knockedOut >= 0 || !(amount > 0)) return;
    this.health = Math.min(PLAYER_BALANCE.maxHealth, this.health + amount);
  }

  /** Adds armour (a vest), up to the maximum; nothing while knocked out. */
  /** Sets health and armour outright (a resumed game), clamped to 1..max and 0..max: never knocks the player out. */
  restoreVitals(health: number, armor: number): void {
    if (!Number.isFinite(health) || !Number.isFinite(armor)) return;
    this.health = Math.min(PLAYER_BALANCE.maxHealth, Math.max(1, health));
    this.armor = Math.min(PLAYER_BALANCE.maxArmor, Math.max(0, armor));
  }

  addArmor(amount: number): void {
    if (this.knockedOut >= 0 || !(amount > 0)) return;
    this.armor = Math.min(PLAYER_BALANCE.maxArmor, this.armor + amount);
  }

  private recover(): void {
    this.knockedOut = -1;
    this.health = PLAYER_BALANCE.maxHealth;
    this.armor = 0;
    // Hospital bills (GDD §6.5: respawn with a cash penalty).
    this.progress.addCash(-Math.floor(this.progress.cash * 0.1));
    this.heat.clear();
    this.police.clear();
    this.crews.clear();
    this.fx.clearCash();
    this.onRecover?.();
  }
}
