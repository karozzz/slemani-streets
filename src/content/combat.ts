import { z } from 'zod';

/**
 * Combat balance (GDD §6.4–6.5): weapons, player health, heat (wanted) rules and the fictional city police.
 * Every tunable number for on-foot combat lives here, zod-validated.
 */

export const WeaponIdSchema = z.enum(['fists', 'pistol', 'smg', 'shotgun', 'rifle']);
export type WeaponId = z.infer<typeof WeaponIdSchema>;

export const WeaponSchema = z.object({
  id: WeaponIdSchema,
  /** Translation key of the (generic, fictional) weapon name. */
  nameKey: z.string().startsWith('weapon.'),
  /** Number key that selects it (1–4); 0 = fists (Q). */
  slot: z.number().int().min(0).max(4),
  /** Melee: no ammo or reload; hits what is right in front (`range`). */
  melee: z.boolean(),
  /** Damage per pellet on a body hit at close range. */
  damage: z.number().positive(),
  headMultiplier: z.number().min(1),
  pellets: z.number().int().min(1),
  /** Rounds per minute. */
  rpm: z.number().positive(),
  /** Holding the trigger keeps firing. */
  auto: z.boolean(),
  magazine: z.number().int().positive(),
  /** Spare rounds the player starts with, and the most they can carry. */
  startReserve: z.number().int().nonnegative(),
  maxReserve: z.number().int().positive(),
  reloadSeconds: z.number().positive(),
  /** Hitscan range (m). Damage falls linearly from `falloffStart` to 50 % at `range`. */
  range: z.number().positive(),
  falloffStart: z.number().nonnegative(),
  /** Cone half-angles (degrees): hip fire, aimed, extra while moving. */
  spreadHipDeg: z.number().nonnegative(),
  spreadAimDeg: z.number().nonnegative(),
  spreadMoveDeg: z.number().nonnegative(),
  /** Bloom added per shot, recovered per second, capped. */
  bloomPerShotDeg: z.number().nonnegative(),
  bloomRecoverDegPerSec: z.number().nonnegative(),
  maxBloomDeg: z.number().nonnegative(),
  /** Camera kick per shot (degrees up). */
  recoilDeg: z.number().nonnegative(),
  /** Gunshot synthesis: 0–1 brightness of the crack, low body and tail length. */
  sound: z.object({
    crack: z.number().min(0).max(1),
    body: z.number().min(0).max(1),
    tail: z.number().min(0).max(1),
  }),
});
export type WeaponDef = z.infer<typeof WeaponSchema>;

export const WEAPONS: readonly WeaponDef[] = z.array(WeaponSchema).parse([
  {
    id: 'fists',
    nameKey: 'weapon.fists',
    slot: 0,
    melee: true,
    damage: 20,
    headMultiplier: 1,
    pellets: 1,
    rpm: 140,
    auto: true,
    magazine: 1,
    startReserve: 0,
    maxReserve: 1,
    reloadSeconds: 1,
    range: 1.5,
    falloffStart: 1.5,
    spreadHipDeg: 0,
    spreadAimDeg: 0,
    spreadMoveDeg: 0,
    bloomPerShotDeg: 0,
    bloomRecoverDegPerSec: 0,
    maxBloomDeg: 0,
    recoilDeg: 0.6,
    sound: { crack: 0, body: 0.5, tail: 0 },
  },
  {
    id: 'pistol',
    nameKey: 'weapon.pistol',
    melee: false,
    slot: 1,
    damage: 34,
    headMultiplier: 2,
    pellets: 1,
    rpm: 300,
    auto: false,
    magazine: 12,
    startReserve: 72,
    maxReserve: 180,
    reloadSeconds: 1.3,
    range: 90,
    falloffStart: 25,
    spreadHipDeg: 2.2,
    spreadAimDeg: 0.5,
    spreadMoveDeg: 1.5,
    bloomPerShotDeg: 0.9,
    bloomRecoverDegPerSec: 6,
    maxBloomDeg: 3,
    recoilDeg: 1.6,
    sound: { crack: 0.7, body: 0.45, tail: 0.4 },
  },
  {
    id: 'smg',
    nameKey: 'weapon.smg',
    melee: false,
    slot: 2,
    damage: 22,
    headMultiplier: 2,
    pellets: 1,
    rpm: 750,
    auto: true,
    magazine: 30,
    startReserve: 150,
    maxReserve: 360,
    reloadSeconds: 1.7,
    range: 70,
    falloffStart: 15,
    spreadHipDeg: 3.5,
    spreadAimDeg: 1.2,
    spreadMoveDeg: 2,
    bloomPerShotDeg: 0.45,
    bloomRecoverDegPerSec: 7,
    maxBloomDeg: 4,
    recoilDeg: 0.7,
    sound: { crack: 0.55, body: 0.35, tail: 0.3 },
  },
  {
    id: 'shotgun',
    nameKey: 'weapon.shotgun',
    melee: false,
    slot: 3,
    damage: 14,
    headMultiplier: 1.5,
    pellets: 8,
    rpm: 70,
    auto: false,
    magazine: 6,
    startReserve: 30,
    maxReserve: 60,
    reloadSeconds: 2.4,
    range: 40,
    falloffStart: 8,
    spreadHipDeg: 5.5,
    spreadAimDeg: 4,
    spreadMoveDeg: 1,
    bloomPerShotDeg: 1,
    bloomRecoverDegPerSec: 4,
    maxBloomDeg: 2,
    recoilDeg: 4.5,
    sound: { crack: 0.5, body: 0.9, tail: 0.7 },
  },
  {
    id: 'rifle',
    nameKey: 'weapon.rifle',
    melee: false,
    slot: 4,
    damage: 30,
    headMultiplier: 2,
    pellets: 1,
    rpm: 560,
    auto: true,
    magazine: 30,
    startReserve: 120,
    maxReserve: 300,
    reloadSeconds: 2,
    range: 160,
    falloffStart: 50,
    spreadHipDeg: 3,
    spreadAimDeg: 0.35,
    spreadMoveDeg: 2.2,
    bloomPerShotDeg: 0.4,
    bloomRecoverDegPerSec: 5,
    maxBloomDeg: 3.5,
    recoilDeg: 1.1,
    sound: { crack: 0.9, body: 0.6, tail: 0.85 },
  },
]);

export function weaponDef(id: WeaponId): WeaponDef {
  const w = WEAPONS.find((d) => d.id === id);
  if (!w) throw new Error(`unknown weapon ${id}`);
  return w;
}

export const PlayerBalanceSchema = z.object({
  maxHealth: z.number().positive(),
  maxArmor: z.number().nonnegative(),
  startArmor: z.number().nonnegative(),
  /** Health regenerates up to this fraction after `regenDelay` s without damage, at `regenPerSec`. */
  regenTo: z.number().min(0).max(1),
  regenDelay: z.number().nonnegative(),
  regenPerSec: z.number().nonnegative(),
  /** Armor soaks this fraction of incoming damage while it lasts. */
  armorAbsorb: z.number().min(0).max(1),
  walkSpeed: z.number().positive(),
  runSpeed: z.number().positive(),
  sprintSpeed: z.number().positive(),
  aimWalkSpeed: z.number().positive(),
  crouchSpeed: z.number().positive(),
  /** Spread multiplier while crouched (steadier aim). */
  crouchSpread: z.number().positive(),
  jumpSpeed: z.number().positive(),
  /** Distance (m) from the player to a car door to get in. */
  enterDistance: z.number().positive(),
  /** Seconds on the knocked-out screen before respawning. */
  knockoutSeconds: z.number().positive(),
});

export const PLAYER_BALANCE = PlayerBalanceSchema.parse({
  maxHealth: 100,
  maxArmor: 100,
  startArmor: 50,
  regenTo: 0.5,
  regenDelay: 6,
  regenPerSec: 4,
  armorAbsorb: 0.66,
  walkSpeed: 1.6,
  runSpeed: 4.2,
  sprintSpeed: 6.8,
  aimWalkSpeed: 2.2,
  crouchSpeed: 1.7,
  crouchSpread: 0.65,
  jumpSpeed: 5,
  enterDistance: 3.2,
  knockoutSeconds: 3.5,
});

/** `crewKill`: a fictional crew member taken down (story fights) — witnessed, it still brings the police. */
export const CrimeSchema = z.enum(['gunfire', 'assault', 'murder', 'copAssault', 'copMurder', 'carjack', 'crewKill']);
export type Crime = z.infer<typeof CrimeSchema>;

export const HeatRulesSchema = z.object({
  /** Heat points added per witnessed crime. */
  points: z.record(CrimeSchema, z.number().nonnegative()),
  /** Points needed for levels 1–5 (ascending). */
  thresholds: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]),
  /** Crimes that put the player at level ≥ 1 even with few points. */
  minLevel: z.record(CrimeSchema, z.number().int().min(0).max(5)),
  /** Seconds unseen by police before heat clears, per level 1–5. */
  escapeSeconds: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]),
  /** Radius (m) of the search circle around the last seen position, per level 1–5. */
  searchRadius: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]),
  /** The escape timer runs this many times faster while the player is outside the search circle. */
  outsideFactor: z.number().min(1),
  /** A crime is witnessed when a civilian or officer is within this distance (m). */
  witnessRadius: z.number().positive(),
});
export type HeatRules = z.infer<typeof HeatRulesSchema>;

export const HEAT_RULES: HeatRules = HeatRulesSchema.parse({
  points: { gunfire: 1, assault: 3, murder: 8, copAssault: 6, copMurder: 16, carjack: 3, crewKill: 3 },
  thresholds: [1, 8, 24, 48, 80],
  minLevel: { gunfire: 1, assault: 1, murder: 2, copAssault: 2, copMurder: 3, carjack: 1, crewKill: 1 },
  escapeSeconds: [10, 14, 20, 28, 36],
  searchRadius: [120, 160, 220, 280, 340],
  outsideFactor: 3,
  witnessRadius: 60,
});

/** Flinch of an officer or crew member on a non-lethal hit: duration (s), speed factor, push away (m), forward lean (rad), side lean (rad), shot delay (s). */
export const HitReactionSchema = z.object({
  hurtSeconds: z.number().positive(),
  hurtSpeedFactor: z.number().min(0).max(1),
  hurtPush: z.number().nonnegative(),
  hurtLean: z.number().nonnegative(),
  /** Sideways lean (rad) of a flinch from a hit on the left or right. */
  hurtRoll: z.number().nonnegative(),
  hurtFireDelay: z.number().nonnegative(),
});

/**
 * How armed people fight smartly, shared by police and crews: a few shots, then a reposition ("peek" rhythm); a sidestep
 * when hurt or when the player's gun points at them; and no shooting through bystanders.
 */
export const TacticsSchema = z.object({
  /** Shots per peek (inclusive range) before they break line and reposition. */
  burstMin: z.number().int().positive(),
  burstMax: z.number().int().positive(),
  /** Seconds of repositioning (sidestep and back off) after a burst, when hurt, or when aimed at. */
  coverMin: z.number().positive(),
  coverMax: z.number().positive(),
  /** Seconds before being aimed at can send the same person to cover again. */
  coverCooldown: z.number().nonnegative(),
  /** Aimed at: the player's gun is raised, points within `aimWatchDot` (cosine) of them, inside this range (m). */
  aimWatchRange: z.number().positive(),
  aimWatchDot: z.number().min(0).max(1),
  /** Backing away while repositioning: police at this speed (m/s); crews step back this many metres per second of `coverMax`. */
  coverBackoff: z.number().nonnegative(),
  /** Seconds spent sidestepping to get a clear line after a bystander blocked the shot. */
  blockedSidestep: z.number().positive(),
});

/** Adds an issue for every (min, max) pair of numbers in `v` where max < min. */
function orderedPairs(
  v: Readonly<Record<string, unknown>>,
  ctx: z.RefinementCtx,
  pairs: ReadonlyArray<readonly [string, string]>,
): void {
  for (const [lo, hi] of pairs) {
    const a = v[lo];
    const b = v[hi];
    if (typeof a === 'number' && typeof b === 'number' && b < a) {
      ctx.addIssue({ code: 'custom', message: `${hi} must be at least ${lo}`, path: [hi] });
    }
  }
}

const TACTICS_PAIRS = [
  ['burstMin', 'burstMax'],
  ['coverMin', 'coverMax'],
] as const;

const PoliceBalanceShape = HitReactionSchema.extend(TacticsSchema.shape).extend({
  /** Officers on foot hunting the player, per heat level 0–5. */
  officers: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]).readonly(),
  health: z.number().positive(),
  /** Spawn ring around the player (m). */
  spawnMin: z.number().positive(),
  spawnMax: z.number().positive(),
  despawn: z.number().positive(),
  runSpeed: z.number().positive(),
  /** Officers stop to shoot inside this range when they can see the player. */
  shootRange: z.number().positive(),
  /** Officers see the player inside this range with a clear line of sight. */
  sightRange: z.number().positive(),
  /** Seconds between shots within a burst (±20 %); bursts and their pauses average ~0.8 shots/s per officer. */
  fireInterval: z.number().positive(),
  damage: z.number().positive(),
  /** Hit chance at point blank and at `shootRange`; lower against a moving target. */
  hitChanceNear: z.number().min(0).max(1),
  hitChanceFar: z.number().min(0).max(1),
  movingTargetFactor: z.number().min(0).max(1),
  /** Stuck detection: sampled every `stuckCheckSeconds`; progress toward the suspect below `stuckMinProgress` m at an intended speed above 1 m/s counts as stuck. */
  stuckCheckSeconds: z.number().positive(),
  stuckMinProgress: z.number().positive(),
  /** Stuck this long and out of the player's sight: respawn on a walk path. */
  stuckSeconds: z.number().positive(),
  /** Out of sight means farther than this from the player, without a line of sight, or behind the camera (cosine of the view half-angle). */
  offscreenDistance: z.number().positive(),
  viewConeCos: z.number().min(-1).max(1),
  /** Respawn ring (m) around the player for a stuck officer. */
  respawnMin: z.number().positive(),
  respawnMax: z.number().positive(),
  /** Officers closer than this push each other apart (m), at up to this speed (m/s). */
  separationRadius: z.number().positive(),
  separationSpeed: z.number().nonnegative(),
  /** Each officer stops at its own engage distance from the suspect, picked in this band (m). */
  engageMin: z.number().positive(),
  engageMax: z.number().positive(),
  /** An officer counts as in position inside `engageSlack` × its engage distance (and near its approach bearing). */
  engageSlack: z.number().min(1),
  /** Approach bearings spread over ± this many radians around the side an officer spawned on. */
  flankSpread: z.number().nonnegative(),
  /** Most the approach heading bends (rad) toward the bearing slot per step, and how far ahead (m) each step aims. */
  flankStep: z.number().positive(),
  flankLead: z.number().positive(),
  /** Bending starts fading in this far outside the engage distance (m). */
  flankFade: z.number().positive(),
  /** Angular tolerance (rad) around the slot bearing before stopping, and the orbit time after which it is waived. */
  slotTolerance: z.number().positive(),
  orbitSeconds: z.number().nonnegative(),
  /** Tangential strafe speed (m/s) while engaged, and the seconds between direction flips (inclusive range). */
  strafeSpeed: z.number().nonnegative(),
  strafeMin: z.number().positive(),
  strafeMax: z.number().positive(),
  /** Slot points keep this far (m) outside a no-weapon zone. */
  zonePadding: z.number().nonnegative(),
  /** Without sight an officer goes to the last known position; reached inside this radius (m) it searches. */
  lkpReach: z.number().positive(),
  searchRadius: z.number().positive(),
  searchInterval: z.number().positive(),
});

export const PoliceBalanceSchema = PoliceBalanceShape.superRefine((v, ctx) =>
  orderedPairs(v, ctx, [
    ...TACTICS_PAIRS,
    ['engageMin', 'engageMax'],
    ['strafeMin', 'strafeMax'],
    ['spawnMin', 'spawnMax'],
    ['respawnMin', 'respawnMax'],
  ]),
);

export const POLICE_BALANCE = PoliceBalanceSchema.parse({
  officers: [0, 2, 4, 6, 8, 10],
  health: 100,
  spawnMin: 45,
  spawnMax: 85,
  despawn: 200,
  runSpeed: 4.6,
  shootRange: 28,
  sightRange: 70,
  fireInterval: 0.7,
  damage: 8,
  hitChanceNear: 0.55,
  hitChanceFar: 0.18,
  movingTargetFactor: 0.6,
  hurtSeconds: 0.3,
  hurtSpeedFactor: 0.3,
  hurtPush: 0.1,
  hurtLean: 0.25,
  hurtRoll: 0.35,
  hurtFireDelay: 0.25,
  stuckCheckSeconds: 0.5,
  stuckMinProgress: 0.25,
  stuckSeconds: 2.5,
  offscreenDistance: 40,
  viewConeCos: 0.5,
  respawnMin: 25,
  respawnMax: 45,
  separationRadius: 1,
  separationSpeed: 2,
  burstMin: 2,
  burstMax: 4,
  coverMin: 1,
  coverMax: 2,
  coverCooldown: 4,
  aimWatchRange: 35,
  aimWatchDot: 0.96,
  coverBackoff: 1.6,
  blockedSidestep: 0.9,
  engageMin: 10,
  engageMax: 22,
  engageSlack: 1.15,
  flankSpread: 1.6,
  flankStep: 0.9,
  flankLead: 10,
  flankFade: 30,
  slotTolerance: 0.55,
  orbitSeconds: 3,
  strafeSpeed: 1.5,
  strafeMin: 1,
  strafeMax: 2.4,
  zonePadding: 2,
  lkpReach: 2.5,
  searchRadius: 7,
  searchInterval: 1.6,
});

/** Civilian health and the cash they drop when knocked out (GDD §6.7: people pick up dropped cash). */
export const CIVILIAN_BALANCE = z
  .object({
    health: z.number().positive(),
    cashDrop: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
    /** Seconds a knocked-out civilian stays before fading out. */
    bodySeconds: z.number().positive(),
    /** Panic radius (m) around gunfire; people run from it for `panicSeconds`. */
    panicRadius: z.number().positive(),
    panicSeconds: z.number().positive(),
    /** A gun aimed at a standing adult within `aimRange` (m) for `aimSeconds` makes them raise their hands. */
    aimRange: z.number().positive(),
    aimSeconds: z.number().positive(),
    /** Seconds the hands stay up before they run, and the radius (m) around them whose people run at once. */
    handsUpSeconds: z.number().positive(),
    scareRadius: z.number().positive(),
    /** Seconds between aim checks (the aimed-at walker is tested at this rate, not every frame). */
    aimScanInterval: z.number().positive(),
  })
  .parse({
    health: 60,
    cashDrop: [250, 4000],
    bodySeconds: 25,
    panicRadius: 45,
    panicSeconds: 9,
    aimRange: 12,
    aimSeconds: 0.4,
    handsUpSeconds: 2.2,
    scareRadius: 4,
    aimScanInterval: 0.2,
  });

/**
 * Street animals (cats, dogs): they can be shot, fall over on their side (no gore), lie still for `bodySeconds` and
 * fade out. People nearby panic at the gunfire as usual.
 */
export const ANIMAL_BALANCE = z
  .object({ health: z.number().positive(), bodySeconds: z.number().positive() })
  .parse({ health: 18, bodySeconds: 18 });

/**
 * Fictional crew members ("Black Snakes", story missions — never a real party, tribe, family or militia). They hold
 * cover-ish spots around a mission target, shoot at the player once alerted, and never fire into a no-weapon zone.
 */
const CrewBalanceShape = HitReactionSchema.extend(TacticsSchema.shape).extend({
  health: z.number().positive(),
  /** The money man and Tofan take more to bring down. */
  bossHealth: z.number().positive(),
  /** They notice the player inside this range with a clear line of sight (m) ... */
  alertRadius: z.number().positive(),
  /** ... or hear the player's gunfire inside this one (m); one alerted member alerts the whole squad. */
  hearRadius: z.number().positive(),
  sightRange: z.number().positive(),
  shootRange: z.number().positive(),
  /** Seconds between shots within a burst (±20 %), and the first shot's delay after being alerted. */
  fireInterval: z.number().positive(),
  firstShotDelay: z.number().nonnegative(),
  damage: z.number().positive(),
  hitChanceNear: z.number().min(0).max(1),
  hitChanceFar: z.number().min(0).max(1),
  movingTargetFactor: z.number().min(0).max(1),
  runSpeed: z.number().positive(),
  /** Sidestep around their spot while fighting (m), and how far they push towards the player from it (m). */
  strafe: z.number().nonnegative(),
  leash: z.number().nonnegative(),
  /** Beyond this distance from the player they stand still (their ground may unload); they never despawn mid-mission. */
  freezeDistance: z.number().positive(),
  /** Seconds a downed crew member lies there before fading out. */
  bodySeconds: z.number().positive(),
  /** Spawn: minimum distance from the player (street / inside a room) and between members (m). */
  minPlayerDistance: z.number().nonnegative(),
  minPlayerDistanceRoom: z.number().nonnegative(),
  spacing: z.number().positive(),
  /** Most crew members alive at once. */
  max: z.number().int().positive(),
  /** Members hold spots spread this far (m) around their home; the boss stands this far (m) behind it. */
  spreadRadius: z.number().nonnegative(),
  bossBack: z.number().nonnegative(),
  /** Reposition reach (m) from home while in cover. */
  coverSide: z.number().nonnegative(),
  /** Without sight a member sweeps sideways this many times the normal strafe, flipping every `sweepSeconds` (s). */
  sweepFactor: z.number().min(1),
  sweepSeconds: z.number().positive(),
  /** Below this fraction of the squad still standing, the less nervy members fall back to the boss. */
  retreatFraction: z.number().min(0).max(1),
  /** Share (0–1) of members that fall back when the squad is broken. */
  retreatShare: z.number().min(0).max(1),
  /** Stuck check while sidestepping: every `stuckCheckSeconds`, moving less than `stuckMinProgress` m flips the side. */
  stuckCheckSeconds: z.number().positive(),
  stuckMinProgress: z.number().positive(),
});

export const CrewBalanceSchema = CrewBalanceShape.superRefine((v, ctx) => orderedPairs(v, ctx, TACTICS_PAIRS));
export type CrewBalance = z.infer<typeof CrewBalanceSchema>;

export const CREW_BALANCE: CrewBalance = CrewBalanceSchema.parse({
  health: 70,
  bossHealth: 220,
  alertRadius: 38,
  hearRadius: 80,
  sightRange: 75,
  shootRange: 32,
  fireInterval: 0.9,
  firstShotDelay: 1.2,
  damage: 7,
  hitChanceNear: 0.5,
  hitChanceFar: 0.14,
  movingTargetFactor: 0.55,
  hurtSeconds: 0.3,
  hurtSpeedFactor: 0.3,
  hurtPush: 0.1,
  hurtLean: 0.25,
  hurtRoll: 0.35,
  hurtFireDelay: 0.25,
  runSpeed: 3.8,
  strafe: 1.6,
  leash: 9,
  freezeDistance: 260,
  bodySeconds: 14,
  minPlayerDistance: 14,
  minPlayerDistanceRoom: 4.5,
  spacing: 2.6,
  max: 16,
  burstMin: 2,
  burstMax: 4,
  coverMin: 1,
  coverMax: 2,
  coverCooldown: 4,
  aimWatchRange: 40,
  aimWatchDot: 0.96,
  coverBackoff: 1.4,
  blockedSidestep: 0.9,
  spreadRadius: 2.5,
  bossBack: 6,
  coverSide: 3.5,
  sweepFactor: 2,
  sweepSeconds: 0.9,
  retreatFraction: 0.3,
  retreatShare: 0.6,
  stuckCheckSeconds: 0.5,
  stuckMinProgress: 0.25,
});

/** No-weapon zone radius (m) around sacred and memorial places (CLAUDE.md §11). */
export const NO_WEAPON_RADIUS_M = 70;

const Rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);
/** Colour slots of a ped model: skin, hair, top, bottom, shoes, accent, headwear. */
const LookSchema = z.object({
  outfit: z.enum(['m_modern_casual', 'm_tracksuit', 'm_formal']),
  skin: Rgb,
  hair: Rgb,
  top: Rgb,
  bottom: Rgb,
  shoes: Rgb,
  accent: Rgb,
  headwear: Rgb,
});
export type Look = z.infer<typeof LookSchema>;

/** The protagonist: dark jacket and jeans (GDD §6.2; outfits become customizable later). */
export const PLAYER_LOOK: Look = LookSchema.parse({
  outfit: 'm_modern_casual',
  skin: [0.72, 0.53, 0.4],
  hair: [0.08, 0.06, 0.05],
  top: [0.16, 0.13, 0.12],
  bottom: [0.17, 0.22, 0.34],
  shoes: [0.12, 0.1, 0.09],
  accent: [0.2, 0.2, 0.2],
  headwear: [0.1, 0.1, 0.1],
});

/**
 * Fictional city police (GDD §6.6, CLAUDE.md §11): teal shirt, charcoal trousers, reflective orange stripes —
 * deliberately unlike any real Kurdistan police or security force uniform.
 */
export const POLICE_LOOK: Look = LookSchema.parse({
  outfit: 'm_tracksuit',
  skin: [0.7, 0.52, 0.4],
  hair: [0.07, 0.06, 0.05],
  top: [0.07, 0.33, 0.35],
  bottom: [0.14, 0.15, 0.17],
  shoes: [0.05, 0.05, 0.05],
  accent: [0.98, 0.55, 0.08],
  headwear: [0.07, 0.33, 0.35],
});

/**
 * "Black Snakes" crew (fictional, CLAUDE.md §11): black jackets with a green accent — unlike any real group's colours.
 */
export const CREW_LOOK: Look = LookSchema.parse({
  outfit: 'm_modern_casual',
  skin: [0.68, 0.5, 0.38],
  hair: [0.06, 0.05, 0.04],
  top: [0.06, 0.06, 0.07],
  bottom: [0.1, 0.11, 0.12],
  shoes: [0.05, 0.05, 0.05],
  accent: [0.12, 0.62, 0.3],
  headwear: [0.06, 0.06, 0.07],
});

/** Crew bosses (the money man, Tofan): charcoal suit, the same green accent. */
export const CREW_BOSS_LOOK: Look = LookSchema.parse({
  outfit: 'm_formal',
  skin: [0.7, 0.52, 0.4],
  hair: [0.12, 0.1, 0.08],
  top: [0.16, 0.17, 0.18],
  bottom: [0.16, 0.17, 0.18],
  shoes: [0.06, 0.05, 0.05],
  accent: [0.12, 0.62, 0.3],
  headwear: [0.12, 0.1, 0.08],
});

/** Dropped cash pickups: how close the player must walk, how long they last. */
export const CASH_BALANCE = z
  .object({ pickupRadius: z.number().positive(), lifeSeconds: z.number().positive(), max: z.number().int().positive() })
  .parse({ pickupRadius: 1.4, lifeSeconds: 60, max: 24 });

/**
 * Aiming feel (owner: "I want to be able to aim"): look speed while aiming follows the zoom, touch gets a slower look
 * and a soft assist toward hostiles (police, rival crews) only — never civilians, children or animals.
 */
export const AIM_TUNING = z
  .object({
    /** Extra look-speed factor while aiming on touch (on top of the zoom ratio). */
    touchAimLook: z.number().positive().max(1),
    /** Look speed while aiming scales with fov / free fov (1 = yes). */
    zoomScaledLook: z.boolean(),
    assist: z.object({
      coneDeg: z.number().positive(),
      range: z.number().positive(),
      pullPerSecond: z.number().nonnegative(),
      slowConeDeg: z.number().positive(),
      slowScale: z.number().positive().max(1),
    }),
    /** Height (m) above the feet the assist aims at (chest). */
    assistAimHeight: z.number().positive(),
  })
  .parse({
    touchAimLook: 0.55,
    zoomScaledLook: true,
    assist: { coneDeg: 8, range: 55, pullPerSecond: 3, slowConeDeg: 3, slowScale: 0.45 },
    assistAimHeight: 1.25,
  });
