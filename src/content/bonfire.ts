import { z } from 'zod';

/**
 * The Newroz bonfire (ch 8 finale): a ring of stones around crossed logs, layered flame cones and rising embers.
 * Colours are sRGB hex strings; sizes are metres, speeds are radians or cycles per second. The fire is a symbol of
 * the celebration and never a hazard: nothing here touches physics, damage or heat.
 */
const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const FlameLayer = z.object({
  /** Base radius and height of the flame cone. */
  radius: z.number().positive(),
  height: z.number().positive(),
  /** Tongues of this layer, spread round the fire (the first sits at the centre). */
  count: z.number().int().min(1).max(8),
  /** Distance of the outer tongues from the centre. */
  spread: z.number().min(0),
  /** 0 = deep flame colour, 1 = hot core colour. */
  heat: z.number().min(0).max(1),
});

export const BonfireSchema = z.object({
  stones: z.object({ count: z.number().int().min(4).max(24), ringRadius: z.number().positive(), color: Hex }),
  logs: z.object({ count: z.number().int().min(2).max(10), length: z.number().positive(), color: Hex }),
  flames: z.object({
    layers: z.array(FlameLayer).min(1).max(5),
    /** Deep (outer, red-orange) and hot (core, yellow) flame colours. */
    deep: Hex,
    hot: Hex,
    /** Flicker speed (rad/s) and strength (0–1 of the brightness). */
    flickerSpeed: z.number().positive(),
    flickerStrength: z.number().min(0).max(1),
    /** Sideways wobble of the tips (m) and its speed (rad/s). */
    wobble: z.number().min(0),
    wobbleSpeed: z.number().positive(),
  }),
  glow: z.object({ radius: z.number().positive(), color: Hex, strength: z.number().min(0).max(1) }),
  embers: z.object({
    /** Embers per quality tier. */
    count: z.object({ high: z.number().int().min(0), medium: z.number().int().min(0), low: z.number().int().min(0) }),
    color: Hex,
    size: z.number().positive(),
    rise: z.number().positive(),
    drift: z.number().min(0),
    /** Cycles per second range: each ember picks its own speed. */
    speed: z.tuple([z.number().positive(), z.number().positive()]),
  }),
});
export type BonfireConfig = z.infer<typeof BonfireSchema>;

export const BONFIRE: BonfireConfig = BonfireSchema.parse({
  stones: { count: 12, ringRadius: 1.15, color: '#7b756a' },
  logs: { count: 5, length: 1.7, color: '#4a3220' },
  flames: {
    layers: [
      { radius: 0.62, height: 2.1, count: 5, spread: 0.42, heat: 0.15 },
      { radius: 0.46, height: 1.6, count: 4, spread: 0.26, heat: 0.5 },
      { radius: 0.3, height: 1.1, count: 1, spread: 0, heat: 0.95 },
    ],
    deep: '#e0360c',
    hot: '#ffd45a',
    flickerSpeed: 14,
    flickerStrength: 0.18,
    wobble: 0.2,
    wobbleSpeed: 5.5,
  },
  glow: { radius: 3.6, color: '#ff8a2a', strength: 0.32 },
  embers: {
    count: { high: 36, medium: 22, low: 10 },
    color: '#ffb347',
    size: 0.045,
    rise: 4.2,
    drift: 0.9,
    speed: [0.18, 0.42],
  },
});
