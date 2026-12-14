import { z } from 'zod';
import { FOOD_TUNING, stallClosed } from './food';
import { OutfitSchema } from './pedestrians';
import { STORY_AVAILABLE } from './story';

/**
 * Enterable interiors (GDD: "some buildings we can enter"). The city's buildings are baked solid meshes, so every
 * interior is a separate procedural room built `INTERIOR_TUNING.depthBelowGround` metres under the street door.
 *
 * Room-local frame (see `game/factories/createInteriorMesh`): origin at the floor centre, +X right, +Y up, the door is
 * the gap in the front wall at local z = +d/2 and faces +Z (outward). `spots` are room-local metres on the floor.
 */

export const INTERIOR_KINDS = ['teahouse', 'shop', 'apartment', 'warehouse', 'office', 'museum'] as const;
export type InteriorKind = (typeof INTERIOR_KINDS)[number];

/** Named points inside a room that missions use (an NPC at 'owner', a pickup at 'package', ...). */
/** `plaque1..3`: where a visitor stands to read a museum info plaque (`features:museum.plaque<n>`). */
export const SPOT_NAMES = [
  'counter',
  'package',
  'owner',
  'table',
  'desk',
  'bed',
  'plaque1',
  'plaque2',
  'plaque3',
] as const;
export type SpotName = (typeof SPOT_NAMES)[number];

export const InteriorSpotSchema = z.object({
  name: z.enum(SPOT_NAMES),
  x: z.number(),
  z: z.number(),
});
export type InteriorSpot = z.infer<typeof InteriorSpotSchema>;

export const InteriorSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_]+$/),
    nameKey: z.string(),
    kind: z.enum(INTERIOR_KINDS),
    /** heading: compass degrees (0 = north) the player faces when walking OUT of the building. */
    door: z.object({
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      heading: z.number().min(0).lt(360),
    }),
    size: z.object({
      w: z.number().min(4).max(30),
      d: z.number().min(4).max(30),
      h: z.number().min(2.6).max(8),
    }),
    spots: z.array(InteriorSpotSchema).min(1),
    /**
     * 'food': open the food stalls' hours (`stallClosed`); 'shop': `SHOP_HOURS`; 'museum': `MUSEUM_HOURS`; 'always':
     * the door never locks. Exits never lock.
     */
    hours: z.enum(['always', 'food', 'shop', 'museum']).default('always'),
    /**
     * The street door may stand inside a quiet zone (a museum on the Citadel). Museums only: weapons stay disabled
     * there because the no-weapon zones are horizontal circles and cover the room underneath too.
     */
    quietZoneOk: z.boolean().default(false),
    /**
     * Seated patrons on stools in a crowd outfit (`OUTFITS` id); yawDeg is room-local (0 faces the back wall, 90 faces
     * local -X, -90 faces +X).
     */
    seats: z
      .array(
        z.object({
          x: z.number(),
          z: z.number(),
          yawDeg: z.number(),
          outfit: OutfitSchema.shape.id,
          /** Standing, not seated (a shopkeeper behind the counter). */
          stand: z.boolean().default(false),
        }),
      )
      .default([]),
  })
  .superRefine((def, ctx) => {
    if (def.quietZoneOk && def.kind !== 'museum') {
      ctx.addIssue({ code: 'custom', message: 'only museums may open inside a quiet zone', path: ['quietZoneOk'] });
    }
    if (def.nameKey !== `interior.${def.id}`) {
      ctx.addIssue({ code: 'custom', message: `nameKey must be interior.${def.id}`, path: ['nameKey'] });
    }
    const names = new Set<string>();
    def.spots.forEach((s, i) => {
      if (names.has(s.name)) ctx.addIssue({ code: 'custom', message: `duplicate spot ${s.name}`, path: ['spots', i] });
      names.add(s.name);
      if (Math.abs(s.x) >= def.size.w / 2 || Math.abs(s.z) >= def.size.d / 2) {
        ctx.addIssue({ code: 'custom', message: `spot ${s.name} is outside the room`, path: ['spots', i] });
      }
    });
    def.seats.forEach((s, i) => {
      if (Math.abs(s.x) >= def.size.w / 2 || Math.abs(s.z) >= def.size.d / 2) {
        ctx.addIssue({ code: 'custom', message: 'seat is outside the room', path: ['seats', i] });
      }
    });
  });
export type Interior = z.infer<typeof InteriorSchema>;

export const InteriorTuningSchema = z.object({
  /** Room floor sits this far below the street ground at the door. */
  depthBelowGround: z.number().positive(),
  /** Rooms are built when the player is within this horizontal distance of the door ... */
  buildRadius: z.number().positive(),
  /** ... and removed (with their colliders) beyond this one. Larger than buildRadius so rooms don't flicker. */
  removeRadius: z.number().positive(),
  /** Default horizontal reach for `doorNear`. */
  doorRadius: z.number().positive(),
  /** Door gap in the front wall. */
  gapWidth: z.number().positive(),
  gapHeight: z.number().positive(),
  wallThickness: z.number().positive(),
  /** Distance inside the door where the player appears on entering. */
  enterInset: z.number().positive(),
  /** Distance outside the street door where the player appears on leaving. */
  exitOutset: z.number().positive(),
});
export type InteriorTuning = z.infer<typeof InteriorTuningSchema>;

export const INTERIOR_TUNING: InteriorTuning = InteriorTuningSchema.parse({
  depthBelowGround: 40,
  buildRadius: 360,
  removeRadius: 400,
  doorRadius: 2.2,
  gapWidth: 1.4,
  gapHeight: 2.2,
  wallThickness: 0.2,
  enterInset: 1.3,
  exitOutset: 1.6,
});

const InteriorListSchema = z.array(InteriorSchema).superRefine((list, ctx) => {
  const ids = new Set<string>();
  list.forEach((d, i) => {
    if (ids.has(d.id)) ctx.addIssue({ code: 'custom', message: `duplicate interior ${d.id}`, path: [i, 'id'] });
    ids.add(d.id);
  });
});

export const INTERIOR_DEFS: readonly Interior[] = InteriorListSchema.parse([
  {
    id: 'bazaar_teahouse',
    nameKey: 'interior.bazaar_teahouse',
    kind: 'teahouse',
    door: { lat: 35.556, lon: 45.4422, heading: 200 },
    size: { w: 7, d: 9, h: 3.2 },
    spots: [
      { name: 'owner', x: 1.5, z: -3.9 },
      { name: 'counter', x: 1.5, z: -2.2 },
      { name: 'table', x: -1.8, z: 0.75 },
    ],
  },
  {
    id: 'salim_shop',
    nameKey: 'interior.salim_shop',
    kind: 'shop',
    door: { lat: 35.55494, lon: 45.43289, heading: 0 },
    size: { w: 6, d: 8, h: 3 },
    spots: [
      { name: 'owner', x: -0.5, z: -2.6 },
      { name: 'counter', x: -0.5, z: -0.7 },
      { name: 'package', x: 1.2, z: -0.6 },
    ],
  },
  {
    id: 'sara_apartment',
    nameKey: 'interior.sara_apartment',
    kind: 'apartment',
    door: { lat: 35.5574, lon: 45.44407, heading: 90 },
    size: { w: 8, d: 7, h: 2.8 },
    spots: [
      { name: 'owner', x: 0, z: -2.6 },
      { name: 'bed', x: -1.8, z: -2.3 },
      { name: 'table', x: 0.9, z: 0.6 },
      { name: 'package', x: 2, z: 1.8 },
    ],
  },
  {
    id: 'depot_warehouse',
    nameKey: 'interior.depot_warehouse',
    kind: 'warehouse',
    door: { lat: 35.553, lon: 45.43752, heading: 270 },
    size: { w: 14, d: 16, h: 5 },
    spots: [
      { name: 'owner', x: 0, z: 1.5 },
      { name: 'package', x: 0, z: -4.8 },
    ],
  },
  {
    id: 'azadi_office',
    nameKey: 'interior.azadi_office',
    kind: 'office',
    door: { lat: 35.5598, lon: 45.4335, heading: 180 },
    size: { w: 8, d: 10, h: 3 },
    spots: [
      { name: 'owner', x: 1.6, z: -4 },
      { name: 'desk', x: 0, z: -2.9 },
      { name: 'package', x: -3, z: 3.8 },
    ],
  },
]);

/**
 * Free-roam rooms in Erbil (no story needed). Door positions are snapped to the midpoint of a real building wall
 * (Overture footprint) facing a street, 0.4 m out, and keep clear of every protected zone (tests/unit/interiors.test.ts).
 * No real business names: the teahouse is just "Teahouse".
 */
export const ERBIL_INTERIORS: readonly Interior[] = InteriorListSchema.parse([
  {
    // South of the Qaysari Bazaar, a 21 m north-facing front on a lane off the bazaar's south side.
    id: 'erbil_chaikhana',
    nameKey: 'interior.erbil_chaikhana',
    kind: 'teahouse',
    door: { lat: 36.18713, lon: 44.00916, heading: 2 },
    size: { w: 7, d: 9, h: 3.2 },
    hours: 'food',
    spots: [
      { name: 'owner', x: 1.5, z: -3.9 },
      { name: 'counter', x: 1.5, z: -2.2 },
      { name: 'table', x: -1.8, z: 0.75 },
    ],
    // On the stools of createInteriorMesh's teahouse tables ((-1.8, -0.5), (-1.8, 2), (1.6, 1.5); stools at x ± 0.9).
    // A men's teahouse of all ages: two elders in choxa, a young pair, a man in a suit.
    seats: [
      { x: -2.7, z: -0.5, yawDeg: -90, outfit: 'm_rank_choxa' },
      { x: -0.9, z: -0.5, yawDeg: 90, outfit: 'm_rank_choxa' },
      { x: -2.7, z: 2, yawDeg: -90, outfit: 'm_tracksuit' },
      { x: -0.9, z: 2, yawDeg: 90, outfit: 'm_modern_casual' },
      { x: 2.5, z: 1.5, yawDeg: 90, outfit: 'm_formal' },
    ],
  },
  {
    // Family café on the west edge of Shar Park: an 8 m east-facing front on the park path (Overture wall midpoint).
    id: 'shar_family_cafe',
    nameKey: 'interior.shar_family_cafe',
    kind: 'teahouse',
    door: { lat: 36.1892, lon: 44.00697, heading: 91 },
    size: { w: 7, d: 9, h: 3.2 },
    hours: 'food',
    spots: [
      { name: 'owner', x: 1.5, z: -3.9 },
      { name: 'counter', x: 1.5, z: -2.2 },
      { name: 'table', x: -1.8, z: 0.75 },
    ],
    // Families sit together: two women friends, a husband and wife, a mother with her child.
    seats: [
      { x: -2.7, z: -0.5, yawDeg: -90, outfit: 'f_modern_hijab' },
      { x: -0.9, z: -0.5, yawDeg: 90, outfit: 'f_modern' },
      { x: -2.7, z: 2, yawDeg: -90, outfit: 'm_formal' },
      { x: -0.9, z: 2, yawDeg: 90, outfit: 'f_abaya' },
      { x: 0.7, z: 1.5, yawDeg: -90, outfit: 'f_kras' },
      { x: 2.5, z: 1.5, yawDeg: 90, outfit: 'k_child' },
    ],
  },
  {
    // Spice and sweets shop west of the teahouse, a 10 m north-facing front on the service lane south of the Qaysari
    // Bazaar (Overture wall midpoint); the building is ~8 m deep, the room's depth. Just "Spice shop", no real name.
    id: 'erbil_spice_shop',
    nameKey: 'interior.erbil_spice_shop',
    kind: 'shop',
    door: { lat: 36.18706, lon: 44.00892, heading: 359 },
    size: { w: 6, d: 8, h: 3 },
    hours: 'shop',
    spots: [
      { name: 'owner', x: -0.5, z: -2.6 },
      { name: 'counter', x: -0.5, z: -0.7 },
    ],
    // The shopkeeper stands behind the counter facing the door.
    seats: [{ x: -0.5, z: -2.4, yawDeg: 180, outfit: 'm_rank_choxa', stand: true }],
  },
  {
    // A textile museum room in a restored courtyard house on the Citadel (generic name, no real institution). The door
    // is on the house's real 10 m west-north-west façade (OSM 488846779, Blender (45.85,-117.37)-(50.66,-108.33) in the
    // erbil_citadel frame), 0.4 m out, on the paved lane (OSM 488847502) that leaves the main street at (16,-103).
    id: 'citadel_textile_house',
    nameKey: 'interior.citadel_textile_house',
    kind: 'museum',
    door: { lat: 36.190234, lon: 44.009989, heading: 298 },
    size: { w: 9, d: 10, h: 3.4 },
    hours: 'museum',
    quietZoneOk: true,
    // In front of the plaque stands of createInteriorMesh's museum (back wall, left case, right case).
    spots: [
      { name: 'plaque1', x: 0, z: -3.5 },
      { name: 'plaque2', x: -1.6, z: 1.1 },
      { name: 'plaque3', x: 1.6, z: 1.1 },
    ],
    // Two calm visitors looking at the kilims on the side walls.
    seats: [
      { x: -3.3, z: -1.8, yawDeg: 90, outfit: 'f_modern_hijab', stand: true },
      { x: 3.3, z: 1.6, yawDeg: -90, outfit: 'm_formal', stand: true },
    ],
  },
]);

/** Bazaar shop hours (clock hours): open from `opensAt` until `closesAt`. */
const HoursSchema = z.object({ opensAt: z.number().min(0).max(24), closesAt: z.number().min(0).max(24) });
export const SHOP_HOURS = HoursSchema.parse({ opensAt: 9, closesAt: 21 });
/** Museum hours (clock hours). */
export const MUSEUM_HOURS = HoursSchema.parse({ opensAt: 9, closesAt: 17 });

const clock = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;
/** "07:00": when a room with food hours unlocks again. */
export const INTERIOR_OPENS_AT = clock(FOOD_TUNING.opensAt);
/** "09:00": when a room with shop hours unlocks again. */
export const SHOP_OPENS_AT = clock(SHOP_HOURS.opensAt);

/** The room's street door is unlocked at this clock hour. */
export function interiorOpen(def: Pick<Interior, 'hours'>, hour: number): boolean {
  const span = def.hours === 'shop' ? SHOP_HOURS : def.hours === 'museum' ? MUSEUM_HOURS : null;
  if (span) return hour >= span.opensAt && hour < span.closesAt;
  return def.hours === 'always' || !stallClosed(hour);
}

/** Rooms in the world: the story's doors sit on Slemani buildings, so free roam gets the Erbil rooms instead. */
export const INTERIORS: readonly Interior[] = STORY_AVAILABLE ? INTERIOR_DEFS : ERBIL_INTERIORS;
