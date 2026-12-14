import { z } from 'zod';
import { WeaponIdSchema } from './combat';

/**
 * Story and jobs (GDD §6.9). The story "Return to Slemani" (docs/STORY.md) is a chain of eight chapters against a
 * fictional crew, the Black Snakes; side jobs (tea, taxi fares, deliveries) stay repeatable. Each mission is a short
 * list of steps with dialogue and pays money and XP. All text is translation keys (`npc.*`, `mission.*`, `story.*`);
 * G approves the story and the Sorani wording. Fights are placed on real streets (checked against the baked road
 * network), never near mosques, shrines, Amna Suraka, the bazaar core or the Newroz celebration (CLAUDE.md §11).
 */

const Rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);

/** Map position only (retry points). */
export const LatLonSchema = z.object({ lat: z.number(), lon: z.number() });
export type LatLon = z.infer<typeof LatLonSchema>;

/** Where something is: a map position, a named spot inside an interior, or an interior's street door. */
export const TargetSchema = z.union([
  LatLonSchema,
  z.object({ interior: z.string(), spot: z.string() }),
  z.object({ door: z.string() }),
]);
export type Target = z.infer<typeof TargetSchema>;

export const GiverSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  nameKey: z.string().startsWith('npc.'),
  outfit: z.enum([
    'm_modern_casual',
    'm_tracksuit',
    'm_formal',
    'm_rank_choxa',
    'f_modern',
    'f_modern_hijab',
    'f_kras',
  ]),
  colors: z.object({ skin: Rgb, hair: Rgb, top: Rgb, bottom: Rgb, shoes: Rgb, accent: Rgb, headwear: Rgb }),
  at: TargetSchema,
  /** Speech: pitch for text-to-speech (1 = default). */
  voicePitch: z.number().min(0.5).max(2),
});
export type Giver = z.infer<typeof GiverSchema>;

/** Fields any step may carry. */
const StepCommon = {
  /**
   * Retry point: if the mission fails at or after this step, "retry" restarts here instead of at the giver, with the
   * player put at `retryAt` — a street spot a short walk or drive away, never inside the fight itself.
   */
  checkpoint: z.boolean().optional(),
  retryAt: LatLonSchema.optional(),
  /** A giver who walks along with the player during this step (Mam Rahim on the way to the teahouse). */
  companion: z.string().optional(),
};

export const StepSchema = z.discriminatedUnion('kind', [
  /** Dialogue: `speaker` is a cast id (giver or other character) or 'player'; each line is a translation key. */
  z.object({
    kind: z.literal('talk'),
    speaker: z.string(),
    lines: z.array(z.string()).min(1),
    /** The speaker is understood to be right there (the Newroz finale), however far their idle spot is. */
    inPerson: z.boolean().optional(),
    ...StepCommon,
  }),
  /** Reach a place (within `radius` m). `vehicle`: must be in a car / on foot; `timeLimit` in seconds. */
  z.object({
    kind: z.literal('goto'),
    target: TargetSchema,
    radius: z.number().positive(),
    objectiveKey: z.string().startsWith('mission.'),
    vehicle: z.enum(['any', 'car', 'foot']),
    timeLimit: z.number().positive().optional(),
    /** Item carried from here on (shown in the objective), e.g. a tea tray. */
    carry: z.string().optional(),
    ...StepCommon,
  }),
  /** Get into any car. `spawn`: a particular car (Hama's taxi) is put on the road next to `target` first. */
  z.object({
    kind: z.literal('car'),
    objectiveKey: z.string().startsWith('mission.'),
    spawn: z.object({ target: TargetSchema, livery: z.enum(['taxi']) }).optional(),
    ...StepCommon,
  }),
  /**
   * Fight: `count` fictional crew members appear within `radius` m of `target` once the player is within
   * MISSION_REACH.crewTrigger m (inside the room for an interior target); `boss` makes the first one a boss.
   * Done when nobody of them is left standing.
   */
  z.object({
    kind: z.literal('eliminate'),
    target: TargetSchema,
    radius: z.number().positive(),
    count: z.number().int().min(1).max(12),
    boss: z.boolean().optional(),
    objectiveKey: z.string().startsWith('mission.'),
    ...StepCommon,
  }),
  /** Lose the police: heat is raised to `heat` (if given) as the step starts; done once the heat is gone. */
  z.object({
    kind: z.literal('escape'),
    heat: z.number().int().min(1).max(5).optional(),
    objectiveKey: z.string().startsWith('mission.'),
    ...StepCommon,
  }),
]);
export type Step = z.infer<typeof StepSchema>;

/**
 * Cast members placed somewhere other than their usual spot while a mission is on, from step `from` to its end: they
 * stand `distance` m from `at` on `bearing` (degrees clockwise from north) and turn to face the player. A giver
 * staged near the player is simply there, so their lines are not heard as a phone call.
 */
export const StageSchema = z.object({
  who: z.string(),
  from: z.number().int().min(0),
  at: TargetSchema,
  distance: z.number().min(0).max(30),
  bearing: z.number().min(-360).max(360),
});
export type Stage = z.infer<typeof StageSchema>;

/**
 * A prop placed in the world while a mission is on, from step `from` to its end (the Newroz bonfire). Props are
 * decoration: the fire is a symbol, never a hazard.
 */
export const MissionPropSchema = z.object({
  kind: z.enum(['bonfire']),
  at: TargetSchema,
  from: z.number().int().min(0),
});
export type MissionProp = z.infer<typeof MissionPropSchema>;

export const MissionSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_]+$/),
    titleKey: z.string().startsWith('mission.'),
    giver: z.string(),
    minLevel: z.number().int().min(1),
    requires: z.array(z.string()),
    reward: z.object({
      cash: z.number().int().nonnegative(),
      xp: z.number().int().nonnegative(),
      /** A weapon handed over: selected, magazine and spare rounds topped up. */
      weapon: WeaponIdSchema.optional(),
    }),
    /** Can be done again for a smaller reward (`repeatFactor`). */
    repeatable: z.boolean(),
    /** Story chapter number ("Return to Slemani"); story missions are never repeatable. */
    chapter: z.number().int().min(1).optional(),
    /**
     * Starts by itself: chapter 1 right after the character creator, later chapters right after the previous one
     * ends (a phone call). Its giver offers it too, in case the player left before it began.
     */
    autoStart: z.boolean().optional(),
    steps: z.array(StepSchema).min(1),
    /** Cast placed in the world during the later steps (the family around the Newroz fire). */
    staging: z.array(StageSchema).optional(),
    /** Props shown during the later steps (the Newroz bonfire). */
    props: z.array(MissionPropSchema).optional(),
  })
  .superRefine((m, ctx) => {
    m.props?.forEach((pr, i) => {
      if (pr.from >= m.steps.length) {
        ctx.addIssue({ code: 'custom', message: 'prop appears after the last step', path: ['props', i, 'from'] });
      }
    });
    m.staging?.forEach((st, i) => {
      if (st.from >= m.steps.length) {
        ctx.addIssue({ code: 'custom', message: 'staging starts after the last step', path: ['staging', i, 'from'] });
      }
    });
    if (m.chapter !== undefined && m.repeatable) {
      ctx.addIssue({ code: 'custom', message: 'story chapters are not repeatable', path: ['repeatable'] });
    }
  });
export type Mission = z.infer<typeof MissionSchema>;

/** The story's name on title cards. */
export const STORY = { titleKey: 'story.title' } as const;

/** Giver and target talk / pickup reach (m), retry and companion tuning. */
export const MISSION_REACH = z
  .object({
    talk: z.number().positive(),
    repeatFactor: z.number().min(0).max(1),
    /** Crew appear when the player gets this close to an `eliminate` target (m). */
    crewTrigger: z.number().positive(),
    /** Seconds a failed mission can be retried with one key press. */
    retrySeconds: z.number().positive(),
    /** Seconds after a chapter ends before the next auto-start chapter begins (the reward toast shows first). */
    autoStartDelay: z.number().nonnegative(),
    /** A companion keeps about this far from the player (m) and snaps next to them beyond `companionSnap`. */
    companionGap: z.number().positive(),
    companionSnap: z.number().positive(),
    /** A speaker farther than this from the player (m) is heard over the phone. */
    phoneCallBeyond: z.number().positive(),
  })
  .parse({
    talk: 2.8,
    repeatFactor: 0.4,
    crewTrigger: 110,
    retrySeconds: 45,
    autoStartDelay: 2.5,
    companionGap: 1.8,
    companionSnap: 14,
    phoneCallBeyond: 15,
  });

const SKIN: z.infer<typeof Rgb> = [0.74, 0.56, 0.43];

export const GIVERS: readonly Giver[] = z.array(GiverSchema).parse([
  {
    id: 'mam_rahim',
    nameKey: 'npc.mam_rahim',
    outfit: 'm_rank_choxa',
    colors: {
      skin: [0.72, 0.54, 0.42],
      hair: [0.82, 0.8, 0.76],
      top: [0.42, 0.36, 0.28],
      bottom: [0.42, 0.36, 0.28],
      shoes: [0.1, 0.08, 0.06],
      accent: [0.62, 0.5, 0.3],
      headwear: [0.93, 0.92, 0.88],
    },
    at: { lat: 35.55705, lon: 45.44285 },
    voicePitch: 0.8,
  },
  {
    id: 'kak_azad',
    nameKey: 'npc.kak_azad',
    outfit: 'm_modern_casual',
    colors: {
      skin: SKIN,
      hair: [0.08, 0.06, 0.05],
      top: [0.92, 0.92, 0.9],
      bottom: [0.1, 0.1, 0.12],
      shoes: [0.1, 0.08, 0.06],
      accent: [0.2, 0.2, 0.2],
      headwear: [0.1, 0.1, 0.1],
    },
    at: { interior: 'bazaar_teahouse', spot: 'owner' },
    voicePitch: 1,
  },
  {
    id: 'hama_taxi',
    nameKey: 'npc.hama_taxi',
    outfit: 'm_tracksuit',
    colors: {
      skin: [0.68, 0.5, 0.38],
      hair: [0.06, 0.05, 0.04],
      top: [0.12, 0.18, 0.4],
      bottom: [0.08, 0.08, 0.1],
      shoes: [0.92, 0.92, 0.92],
      accent: [0.92, 0.92, 0.92],
      headwear: [0.1, 0.1, 0.1],
    },
    at: { lat: 35.55657, lon: 45.44345 },
    voicePitch: 1.05,
  },
  {
    id: 'nasreen',
    nameKey: 'npc.nasreen',
    outfit: 'f_modern_hijab',
    colors: {
      skin: [0.8, 0.62, 0.5],
      hair: [0.1, 0.07, 0.05],
      top: [0.35, 0.42, 0.3],
      bottom: [0.17, 0.22, 0.34],
      shoes: [0.1, 0.1, 0.1],
      accent: [0.62, 0.62, 0.6],
      headwear: [0.5, 0.3, 0.45],
    },
    at: { interior: 'salim_shop', spot: 'owner' },
    voicePitch: 1.3,
  },
  {
    id: 'shilan',
    nameKey: 'npc.shilan',
    outfit: 'f_modern',
    colors: {
      skin: [0.86, 0.7, 0.58],
      hair: [0.26, 0.16, 0.09],
      top: [0.12, 0.3, 0.32],
      bottom: [0.1, 0.1, 0.12],
      shoes: [0.1, 0.1, 0.1],
      accent: [0.85, 0.68, 0.25],
      headwear: [0.1, 0.1, 0.1],
    },
    at: { interior: 'azadi_office', spot: 'owner' },
    voicePitch: 1.25,
  },
  {
    // Mam Rahim's wife, at home in the flat near Sara Square: festive kras, a warm, sharp-witted host.
    id: 'pura_gulzar',
    nameKey: 'npc.pura_gulzar',
    outfit: 'f_kras',
    colors: {
      skin: [0.76, 0.58, 0.45],
      hair: [0.55, 0.53, 0.5],
      top: [0.42, 0.18, 0.36],
      bottom: [0.42, 0.18, 0.36],
      shoes: [0.1, 0.08, 0.06],
      accent: [0.85, 0.68, 0.25],
      headwear: [0.92, 0.9, 0.86],
    },
    at: { interior: 'sara_apartment', spot: 'owner' },
    voicePitch: 1.15,
  },
]);

/** Speaking characters who aren't givers (no spot in the world): Tofan speaks over the phone / from a distance. */
export const CastSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  nameKey: z.string().startsWith('npc.'),
  voicePitch: z.number().min(0.5).max(2),
});
export const CAST: readonly z.infer<typeof CastSchema>[] = z
  .array(CastSchema)
  .parse([{ id: 'tofan', nameKey: 'npc.tofan', voicePitch: 0.7 }]);

/** Name key and voice pitch of anyone who speaks (giver or cast); undefined for 'player' or unknown ids. */
export function speakerById(id: string): { nameKey: string; voicePitch: number } | undefined {
  return GIVERS.find((g) => g.id === id) ?? CAST.find((c) => c.id === id);
}

// Story places — real streets, checked against the baked road network and kept well away from mosques, shrines,
// Amna Suraka, the bazaar core and the Azadi Park Newroz celebration (see docs/STORY.md "Places").
const SALIM_SHOP_STREET = { lat: 35.5551, lon: 45.433 };
const GARAGE_KIRKUK_ROAD = { lat: 35.5355, lon: 45.4133 };
const HAMA_STAND = { lat: 35.5566, lon: 45.4434 };
const TOWER_DISTRICT = { lat: 35.564, lon: 45.415 };
const AZMAR_ROAD_FOOT = { lat: 35.59998, lon: 45.47479 };
const AZMAR_VIEWPOINT = { lat: 35.6138, lon: 45.481 };
const NEWROZ_SOUTH = { lat: 35.558, lon: 45.4301 };
const NEWROZ_EAST = { lat: 35.56283, lon: 45.43894 };
const NEWROZ_NORTH = { lat: 35.56999, lon: 45.43196 };
const TOFAN_LAST_STAND = { lat: 35.56901, lon: 45.43698 };
const NEWROZ_FIRE = { lat: 35.56468, lon: 45.43323 };

export const MISSIONS: readonly Mission[] = z.array(MissionSchema).parse([
  // ── Story: "Return to Slemani" ─────────────────────────────────────────────────────────────────
  {
    id: 'ch1_homecoming',
    titleKey: 'mission.ch1_homecoming.title',
    giver: 'mam_rahim',
    minLevel: 1,
    requires: [],
    reward: { cash: 1000, xp: 150, weapon: 'pistol' },
    repeatable: false,
    chapter: 1,
    autoStart: true,
    steps: [
      {
        kind: 'talk',
        speaker: 'mam_rahim',
        lines: ['mission.ch1_homecoming.l1', 'mission.ch1_homecoming.l2', 'mission.ch1_homecoming.l3'],
      },
      {
        kind: 'goto',
        target: { door: 'bazaar_teahouse' },
        radius: 2.5,
        objectiveKey: 'mission.ch1_homecoming.o1',
        vehicle: 'foot',
        companion: 'mam_rahim',
      },
      {
        kind: 'goto',
        target: { interior: 'bazaar_teahouse', spot: 'owner' },
        radius: 2.5,
        objectiveKey: 'mission.ch1_homecoming.o2',
        vehicle: 'foot',
        companion: 'mam_rahim',
      },
      {
        kind: 'talk',
        speaker: 'kak_azad',
        lines: ['mission.ch1_homecoming.l4', 'mission.ch1_homecoming.l5', 'mission.ch1_homecoming.l6'],
        companion: 'mam_rahim',
      },
      { kind: 'talk', speaker: 'mam_rahim', lines: ['mission.ch1_homecoming.l7'], companion: 'mam_rahim' },
      {
        kind: 'talk',
        speaker: 'kak_azad',
        lines: ['mission.ch1_homecoming.l8', 'mission.ch1_homecoming.l9'],
        companion: 'mam_rahim',
      },
    ],
  },
  {
    id: 'ch2_collectors',
    titleKey: 'mission.ch2_collectors.title',
    giver: 'kak_azad',
    minLevel: 1,
    requires: ['ch1_homecoming'],
    reward: { cash: 3000, xp: 250 },
    repeatable: false,
    chapter: 2,
    steps: [
      { kind: 'talk', speaker: 'kak_azad', lines: ['mission.ch2_collectors.l1', 'mission.ch2_collectors.l2'] },
      {
        kind: 'goto',
        target: SALIM_SHOP_STREET,
        radius: 40,
        objectiveKey: 'mission.ch2_collectors.o1',
        vehicle: 'any',
        checkpoint: true,
        retryAt: { lat: 35.55554, lon: 45.43514 },
      },
      {
        kind: 'eliminate',
        target: SALIM_SHOP_STREET,
        radius: 16,
        count: 3,
        objectiveKey: 'mission.ch2_collectors.o2',
      },
      { kind: 'talk', speaker: 'nasreen', lines: ['mission.ch2_collectors.l3'] },
      { kind: 'escape', heat: 2, objectiveKey: 'mission.ch2_collectors.o3' },
      { kind: 'talk', speaker: 'kak_azad', lines: ['mission.ch2_collectors.l4'] },
    ],
  },
  {
    id: 'ch3_hama_taxi',
    titleKey: 'mission.ch3_hama_taxi.title',
    giver: 'hama_taxi',
    minLevel: 1,
    requires: ['ch2_collectors'],
    reward: { cash: 5000, xp: 350, weapon: 'smg' },
    repeatable: false,
    chapter: 3,
    steps: [
      {
        kind: 'talk',
        speaker: 'hama_taxi',
        lines: ['mission.ch3_hama_taxi.l1', 'mission.ch3_hama_taxi.l2', 'mission.ch3_hama_taxi.l3'],
      },
      { kind: 'car', objectiveKey: 'mission.ch3_hama_taxi.o1' },
      {
        kind: 'goto',
        target: GARAGE_KIRKUK_ROAD,
        radius: 60,
        objectiveKey: 'mission.ch3_hama_taxi.o2',
        vehicle: 'any',
      },
      {
        kind: 'eliminate',
        target: GARAGE_KIRKUK_ROAD,
        radius: 24,
        count: 5,
        objectiveKey: 'mission.ch3_hama_taxi.o3',
        checkpoint: true,
        retryAt: { lat: 35.53721, lon: 45.41493 },
      },
      {
        kind: 'car',
        objectiveKey: 'mission.ch3_hama_taxi.o4',
        spawn: { target: GARAGE_KIRKUK_ROAD, livery: 'taxi' },
      },
      {
        kind: 'goto',
        target: HAMA_STAND,
        radius: 18,
        objectiveKey: 'mission.ch3_hama_taxi.o5',
        vehicle: 'car',
        timeLimit: 330,
      },
      { kind: 'talk', speaker: 'hama_taxi', lines: ['mission.ch3_hama_taxi.l4', 'mission.ch3_hama_taxi.l5'] },
    ],
  },
  {
    id: 'ch4_ledger',
    titleKey: 'mission.ch4_ledger.title',
    giver: 'shilan',
    minLevel: 1,
    requires: ['ch3_hama_taxi'],
    reward: { cash: 6000, xp: 400, weapon: 'shotgun' },
    repeatable: false,
    chapter: 4,
    steps: [
      {
        kind: 'talk',
        speaker: 'shilan',
        lines: ['mission.ch4_ledger.l1', 'mission.ch4_ledger.l2', 'mission.ch4_ledger.l3'],
      },
      {
        kind: 'goto',
        target: { door: 'depot_warehouse' },
        radius: 2.5,
        objectiveKey: 'mission.ch4_ledger.o1',
        vehicle: 'any',
        checkpoint: true,
        retryAt: { lat: 35.55296, lon: 45.43735 },
      },
      {
        kind: 'eliminate',
        target: { interior: 'depot_warehouse', spot: 'owner' },
        radius: 6,
        count: 4,
        objectiveKey: 'mission.ch4_ledger.o2',
      },
      {
        kind: 'goto',
        target: { interior: 'depot_warehouse', spot: 'package' },
        radius: 1.8,
        objectiveKey: 'mission.ch4_ledger.o3',
        vehicle: 'foot',
        carry: 'mission.item.ledger',
      },
      {
        kind: 'goto',
        target: { door: 'azadi_office' },
        radius: 2.5,
        objectiveKey: 'mission.ch4_ledger.o4',
        vehicle: 'any',
        timeLimit: 420,
      },
      {
        kind: 'goto',
        target: { interior: 'azadi_office', spot: 'owner' },
        radius: 2.5,
        objectiveKey: 'mission.ch4_ledger.o5',
        vehicle: 'foot',
      },
      { kind: 'talk', speaker: 'shilan', lines: ['mission.ch4_ledger.l4', 'mission.ch4_ledger.l5'] },
    ],
  },
  {
    id: 'ch5_tipoff',
    titleKey: 'mission.ch5_tipoff.title',
    giver: 'shilan',
    minLevel: 1,
    requires: ['ch4_ledger'],
    reward: { cash: 4000, xp: 350 },
    repeatable: false,
    chapter: 5,
    autoStart: true,
    steps: [
      { kind: 'talk', speaker: 'shilan', lines: ['mission.ch5_tipoff.l1', 'mission.ch5_tipoff.l2'] },
      {
        kind: 'car',
        objectiveKey: 'mission.ch5_tipoff.o1',
        checkpoint: true,
        retryAt: { lat: 35.55988, lon: 45.43354 },
      },
      { kind: 'escape', heat: 3, objectiveKey: 'mission.ch5_tipoff.o2' },
      {
        kind: 'goto',
        target: { door: 'sara_apartment' },
        radius: 2.5,
        objectiveKey: 'mission.ch5_tipoff.o3',
        vehicle: 'any',
      },
      {
        kind: 'goto',
        target: { interior: 'sara_apartment', spot: 'table' },
        radius: 2,
        objectiveKey: 'mission.ch5_tipoff.o4',
        vehicle: 'foot',
      },
      { kind: 'talk', speaker: 'pura_gulzar', lines: ['mission.ch5_tipoff.l3'] },
      { kind: 'talk', speaker: 'mam_rahim', lines: ['mission.ch5_tipoff.l4', 'mission.ch5_tipoff.l5'] },
    ],
  },
  {
    id: 'ch6_tower',
    titleKey: 'mission.ch6_tower.title',
    giver: 'shilan',
    minLevel: 1,
    requires: ['ch5_tipoff'],
    reward: { cash: 9000, xp: 500, weapon: 'rifle' },
    repeatable: false,
    chapter: 6,
    steps: [
      { kind: 'talk', speaker: 'shilan', lines: ['mission.ch6_tower.l1', 'mission.ch6_tower.l2'] },
      {
        kind: 'goto',
        target: TOWER_DISTRICT,
        radius: 60,
        objectiveKey: 'mission.ch6_tower.o1',
        vehicle: 'any',
      },
      {
        kind: 'eliminate',
        target: TOWER_DISTRICT,
        radius: 24,
        count: 5,
        boss: true,
        objectiveKey: 'mission.ch6_tower.o2',
        checkpoint: true,
        retryAt: { lat: 35.56259, lon: 45.4169 },
      },
      { kind: 'escape', heat: 2, objectiveKey: 'mission.ch6_tower.o3' },
      { kind: 'talk', speaker: 'shilan', lines: ['mission.ch6_tower.l3'] },
    ],
  },
  {
    id: 'ch7_azmar_road',
    titleKey: 'mission.ch7_azmar_road.title',
    giver: 'hama_taxi',
    minLevel: 1,
    requires: ['ch6_tower'],
    reward: { cash: 10000, xp: 600 },
    repeatable: false,
    chapter: 7,
    steps: [
      { kind: 'talk', speaker: 'hama_taxi', lines: ['mission.ch7_azmar_road.l1', 'mission.ch7_azmar_road.l2'] },
      { kind: 'car', objectiveKey: 'mission.ch7_azmar_road.o1' },
      {
        kind: 'goto',
        target: AZMAR_ROAD_FOOT,
        radius: 45,
        objectiveKey: 'mission.ch7_azmar_road.o2',
        vehicle: 'car',
      },
      {
        kind: 'goto',
        target: AZMAR_VIEWPOINT,
        radius: 40,
        objectiveKey: 'mission.ch7_azmar_road.o3',
        vehicle: 'car',
        timeLimit: 240,
        checkpoint: true,
        retryAt: AZMAR_ROAD_FOOT,
      },
      {
        kind: 'eliminate',
        target: AZMAR_VIEWPOINT,
        radius: 26,
        count: 5,
        objectiveKey: 'mission.ch7_azmar_road.o4',
      },
      { kind: 'talk', speaker: 'tofan', lines: ['mission.ch7_azmar_road.l3', 'mission.ch7_azmar_road.l4'] },
      { kind: 'talk', speaker: 'hama_taxi', lines: ['mission.ch7_azmar_road.l5'] },
    ],
  },
  {
    id: 'ch8_newroz',
    titleKey: 'mission.ch8_newroz.title',
    giver: 'mam_rahim',
    minLevel: 1,
    requires: ['ch7_azmar_road'],
    reward: { cash: 25000, xp: 1500 },
    repeatable: false,
    chapter: 8,
    steps: [
      {
        kind: 'talk',
        speaker: 'mam_rahim',
        lines: ['mission.ch8_newroz.l1', 'mission.ch8_newroz.l2', 'mission.ch8_newroz.l3'],
      },
      {
        kind: 'goto',
        target: NEWROZ_SOUTH,
        radius: 45,
        objectiveKey: 'mission.ch8_newroz.o1',
        vehicle: 'any',
        checkpoint: true,
        retryAt: { lat: 35.55594, lon: 45.43244 },
      },
      { kind: 'eliminate', target: NEWROZ_SOUTH, radius: 16, count: 2, objectiveKey: 'mission.ch8_newroz.o2' },
      {
        kind: 'goto',
        target: NEWROZ_EAST,
        radius: 45,
        objectiveKey: 'mission.ch8_newroz.o3',
        vehicle: 'any',
        checkpoint: true,
        retryAt: NEWROZ_SOUTH,
      },
      { kind: 'eliminate', target: NEWROZ_EAST, radius: 16, count: 3, objectiveKey: 'mission.ch8_newroz.o2' },
      {
        kind: 'goto',
        target: NEWROZ_NORTH,
        radius: 45,
        objectiveKey: 'mission.ch8_newroz.o4',
        vehicle: 'any',
        checkpoint: true,
        retryAt: NEWROZ_EAST,
      },
      { kind: 'eliminate', target: NEWROZ_NORTH, radius: 16, count: 3, objectiveKey: 'mission.ch8_newroz.o2' },
      { kind: 'talk', speaker: 'tofan', lines: ['mission.ch8_newroz.l4'] },
      {
        kind: 'goto',
        target: TOFAN_LAST_STAND,
        radius: 50,
        objectiveKey: 'mission.ch8_newroz.o5',
        vehicle: 'any',
        checkpoint: true,
        retryAt: NEWROZ_NORTH,
      },
      {
        kind: 'eliminate',
        target: TOFAN_LAST_STAND,
        radius: 18,
        count: 4,
        boss: true,
        objectiveKey: 'mission.ch8_newroz.o6',
      },
      {
        kind: 'goto',
        target: NEWROZ_FIRE,
        radius: 10,
        objectiveKey: 'mission.ch8_newroz.o7',
        vehicle: 'foot',
      },
      { kind: 'talk', speaker: 'mam_rahim', lines: ['mission.ch8_newroz.l5'] },
      { kind: 'talk', speaker: 'pura_gulzar', lines: ['mission.ch8_newroz.l6'] },
      { kind: 'talk', speaker: 'kak_azad', lines: ['mission.ch8_newroz.l7'] },
      { kind: 'talk', speaker: 'shilan', lines: ['mission.ch8_newroz.l8'] },
      { kind: 'talk', speaker: 'mam_rahim', lines: ['mission.ch8_newroz.l9'] },
    ],
    // From the walk to the fire: the family waits there in a loose half-circle on its south-west side.
    staging: [
      { who: 'mam_rahim', from: 10, at: NEWROZ_FIRE, distance: 3.6, bearing: 200 },
      { who: 'pura_gulzar', from: 10, at: NEWROZ_FIRE, distance: 4.4, bearing: 235 },
      { who: 'kak_azad', from: 10, at: NEWROZ_FIRE, distance: 4.2, bearing: 270 },
      { who: 'shilan', from: 10, at: NEWROZ_FIRE, distance: 3.8, bearing: 305 },
    ],
    // The fire the family lit: burning from the walk to it until the chapter ends.
    props: [{ kind: 'bonfire', at: NEWROZ_FIRE, from: 10 }],
  },

  // ── Side jobs ──────────────────────────────────────────────────────────────────────────────────
  {
    id: 'tea_delivery',
    titleKey: 'mission.tea_delivery.title',
    giver: 'kak_azad',
    minLevel: 1,
    requires: ['ch1_homecoming'],
    reward: { cash: 2500, xp: 150 },
    repeatable: true,
    steps: [
      { kind: 'talk', speaker: 'kak_azad', lines: ['mission.tea_delivery.l1', 'mission.tea_delivery.l2'] },
      {
        kind: 'goto',
        target: { interior: 'bazaar_teahouse', spot: 'counter' },
        radius: 1.8,
        objectiveKey: 'mission.tea_delivery.o1',
        vehicle: 'foot',
        carry: 'mission.item.tea',
      },
      {
        kind: 'goto',
        target: { door: 'salim_shop' },
        radius: 2.5,
        objectiveKey: 'mission.tea_delivery.o2',
        vehicle: 'any',
        timeLimit: 240,
      },
      {
        kind: 'goto',
        target: { interior: 'salim_shop', spot: 'owner' },
        radius: 2.5,
        objectiveKey: 'mission.tea_delivery.o3',
        vehicle: 'foot',
      },
      { kind: 'talk', speaker: 'nasreen', lines: ['mission.tea_delivery.l3'] },
    ],
  },
  {
    id: 'taxi_fare',
    titleKey: 'mission.taxi_fare.title',
    giver: 'hama_taxi',
    minLevel: 1,
    requires: [],
    reward: { cash: 4000, xp: 200 },
    repeatable: true,
    steps: [
      { kind: 'talk', speaker: 'hama_taxi', lines: ['mission.taxi_fare.l1', 'mission.taxi_fare.l2'] },
      { kind: 'car', objectiveKey: 'mission.taxi_fare.o1' },
      {
        kind: 'goto',
        target: { lat: 35.5605, lon: 45.4325 },
        radius: 18,
        objectiveKey: 'mission.taxi_fare.o2',
        vehicle: 'car',
        timeLimit: 180,
      },
      { kind: 'talk', speaker: 'hama_taxi', lines: ['mission.taxi_fare.l3'] },
    ],
  },
  {
    id: 'bazaar_package',
    titleKey: 'mission.bazaar_package.title',
    giver: 'nasreen',
    minLevel: 2,
    requires: ['tea_delivery'],
    reward: { cash: 6000, xp: 300 },
    repeatable: true,
    steps: [
      { kind: 'talk', speaker: 'nasreen', lines: ['mission.bazaar_package.l1', 'mission.bazaar_package.l2'] },
      {
        kind: 'goto',
        target: { door: 'depot_warehouse' },
        radius: 2.5,
        objectiveKey: 'mission.bazaar_package.o1',
        vehicle: 'any',
      },
      {
        kind: 'goto',
        target: { interior: 'depot_warehouse', spot: 'package' },
        radius: 1.8,
        objectiveKey: 'mission.bazaar_package.o2',
        vehicle: 'foot',
        carry: 'mission.item.package',
      },
      {
        kind: 'goto',
        target: { door: 'sara_apartment' },
        radius: 2.5,
        objectiveKey: 'mission.bazaar_package.o3',
        vehicle: 'any',
        timeLimit: 300,
      },
      {
        kind: 'goto',
        target: { interior: 'sara_apartment', spot: 'table' },
        radius: 2,
        objectiveKey: 'mission.bazaar_package.o4',
        vehicle: 'foot',
      },
      { kind: 'talk', speaker: 'player', lines: ['mission.bazaar_package.l3'] },
    ],
  },
  {
    id: 'stadium_run',
    titleKey: 'mission.stadium_run.title',
    giver: 'hama_taxi',
    minLevel: 2,
    requires: ['taxi_fare'],
    reward: { cash: 5000, xp: 250 },
    repeatable: true,
    steps: [
      { kind: 'talk', speaker: 'hama_taxi', lines: ['mission.stadium_run.l1'] },
      { kind: 'car', objectiveKey: 'mission.taxi_fare.o1' },
      {
        kind: 'goto',
        target: { lat: 35.547, lon: 45.4289 },
        radius: 25,
        objectiveKey: 'mission.stadium_run.o1',
        vehicle: 'car',
        timeLimit: 100,
      },
      { kind: 'talk', speaker: 'hama_taxi', lines: ['mission.stadium_run.l2'] },
    ],
  },
  {
    id: 'office_papers',
    titleKey: 'mission.office_papers.title',
    giver: 'shilan',
    minLevel: 3,
    requires: ['ch4_ledger'],
    reward: { cash: 7500, xp: 350 },
    repeatable: true,
    steps: [
      { kind: 'talk', speaker: 'shilan', lines: ['mission.office_papers.l1', 'mission.office_papers.l2'] },
      {
        kind: 'goto',
        target: { interior: 'azadi_office', spot: 'desk' },
        radius: 1.8,
        objectiveKey: 'mission.office_papers.o1',
        vehicle: 'foot',
        carry: 'mission.item.papers',
      },
      {
        kind: 'goto',
        target: { door: 'bazaar_teahouse' },
        radius: 3,
        objectiveKey: 'mission.office_papers.o2',
        vehicle: 'any',
        timeLimit: 300,
      },
      {
        kind: 'goto',
        target: { interior: 'bazaar_teahouse', spot: 'owner' },
        radius: 2.5,
        objectiveKey: 'mission.office_papers.o3',
        vehicle: 'foot',
      },
      { kind: 'talk', speaker: 'kak_azad', lines: ['mission.office_papers.l3'] },
    ],
  },
]);

/** Story chapters in order. */
export const STORY_CHAPTERS: readonly Mission[] = MISSIONS.filter((m) => m.chapter !== undefined).sort(
  (a, b) => (a.chapter ?? 0) - (b.chapter ?? 0),
);

export function giverById(id: string): Giver | undefined {
  return GIVERS.find((g) => g.id === id);
}

/** Mission ids renamed since earlier saves (save migration: the old first job is now chapter 1). */
export const LEGACY_MISSION_IDS: Readonly<Record<string, string>> = { welcome_home: 'ch1_homecoming' };

export { STORY_AVAILABLE } from './story';
