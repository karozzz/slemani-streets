import { z } from 'zod';

const unit = z.number().min(0).max(1);
const positive = z.number().positive();
const byte = z.number().int().min(0).max(255);

const WaterTierSchema = z.object({
  /** Waves move (false: the water keeps its fresnel and foam but stands still). */
  animated: z.boolean(),
  /** Spray particles per jet (0 = no particle columns, the model's static jet stays). */
  particlesPerJet: z.number().int().min(0).max(64),
  /** Night mist puffs per jet, drawn after the spray (0 = none). */
  mistPerJet: z.number().int().min(0).max(16),
});

/**
 * Living water on hand-made landmarks (pools, lakes, fountains). Landmark water and jets are found by the exporter's
 * per-vertex `_surface` bytes (tools/landmarks/export_landmark.py: roughness, glass, emit × 255): every build script's
 * `Water` material is roughness 0.08 (byte 20) with no glass or emit; `Jet` is roughness 0.3 (byte 77) and emissive.
 */
export const WaterTuningSchema = z.object({
  detect: z.object({
    waterRough: byte,
    jetRough: byte,
    /** Jet emit byte range (Shar Park 45, Sami Park 51); lamps glow far brighter. */
    jetEmit: z.tuple([byte, byte]),
    /** Jet vertices within this many metres (across) belong to the same jet. */
    jetCluster: positive,
    /** Shorter columns are spouts or caps, not jets. */
    jetMinHeight: positive,
  }),
  waves: z.object({
    /** World metres per wave crest, two crossing wave trains. */
    length: z.tuple([positive, positive]),
    /** Crest speed, m/s. */
    speed: positive,
    /** Normal tilt from the wave slopes. */
    strength: unit,
  }),
  /** Sky reflection: fresnel = base + (1 - base)(1 - n·v)^power, picked from the sky gradient. */
  fresnel: z.object({ base: unit, power: positive, strength: unit }),
  /** Shoreline foam: a strip this wide (m) along every water edge, broken up by a scrolling ripple. */
  foam: z.object({ width: positive, strength: unit, lift: z.number().min(0).max(0.05) }),
  jets: z.object({
    /** Spray sprite size (m) at the nozzle; it doubles towards the top of the arc. */
    size: positive,
    /** Horizontal spread at the top of the arc, metres per metre of jet height. */
    spread: unit,
    /** Sprite opacity. */
    opacity: unit,
    /** Day spray colour (linear), mixed with the sky's horizon. */
    color: z.tuple([unit, unit, unit]),
  }),
  mist: z.object({
    size: positive,
    /** Radius (m) the mist drifts out to around a jet's base. */
    radius: positive,
    opacity: unit,
    /** Lamp-lit colour (linear) at night, scaled by NIGHT.lamps. */
    lampColor: z.tuple([positive, positive, positive]),
  }),
  tiers: z.object({ high: WaterTierSchema, medium: WaterTierSchema, low: WaterTierSchema }),
});

export type WaterTuning = z.infer<typeof WaterTuningSchema>;
export type WaterTier = z.infer<typeof WaterTierSchema>;

export const WATER: WaterTuning = WaterTuningSchema.parse({
  detect: { waterRough: 20, jetRough: 77, jetEmit: [30, 60], jetCluster: 1.2, jetMinHeight: 1 },
  waves: { length: [3.1, 1.7], speed: 0.6, strength: 0.35 },
  fresnel: { base: 0.04, power: 4, strength: 0.85 },
  foam: { width: 0.5, strength: 0.6, lift: 0.01 },
  jets: { size: 0.35, spread: 0.12, opacity: 0.55, color: [0.85, 0.92, 0.95] },
  mist: { size: 2.6, radius: 2.5, opacity: 0.18, lampColor: [1, 0.82, 0.58] },
  tiers: {
    high: { animated: true, particlesPerJet: 40, mistPerJet: 6 },
    medium: { animated: true, particlesPerJet: 16, mistPerJet: 0 },
    low: { animated: false, particlesPerJet: 0, mistPerJet: 0 },
  },
});
