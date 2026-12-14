import { z } from 'zod';

/**
 * Traffic mix (handoff §6.3, Appendix A.5): lots of Japanese/Korean sedans and big 4×4s, double-cab pickups,
 * minibuses, taxis. Percentages are defaults for G to tune. No real brands/logos.
 */
export const TrafficEntrySchema = z.object({
  model: z.enum(['sedan', 'suv', 'pickup', 'minibus', 'hatchback']),
  weight: z.number().positive(),
  taxi: z.boolean(),
});

export const TRAFFIC_MIX = z.array(TrafficEntrySchema).parse([
  { model: 'sedan', weight: 38, taxi: false },
  { model: 'sedan', weight: 13, taxi: true },
  { model: 'hatchback', weight: 11, taxi: false },
  { model: 'suv', weight: 19, taxi: false },
  { model: 'pickup', weight: 12, taxi: false },
  { model: 'minibus', weight: 7, taxi: false },
]);

const TrafficPaintSchema = z.object({
  color: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]),
  weight: z.number().positive(),
});

/** Weighted body colours: white, silver and black dominate Kurdistan's streets; a few muted colours for variety. */
export const TRAFFIC_PAINTS = z
  .array(TrafficPaintSchema)
  .min(1)
  .parse([
    { color: [0.92, 0.92, 0.9], weight: 30 }, // white
    { color: [0.88, 0.88, 0.85], weight: 6 }, // pearl / off-white
    { color: [0.62, 0.64, 0.66], weight: 18 }, // silver
    { color: [0.08, 0.08, 0.09], weight: 14 }, // black
    { color: [0.35, 0.36, 0.38], weight: 9 }, // grey
    { color: [0.7, 0.64, 0.52], weight: 6 }, // champagne / beige
    { color: [0.4, 0.06, 0.08], weight: 5 }, // maroon
    { color: [0.12, 0.18, 0.35], weight: 5 }, // navy
    { color: [0.14, 0.24, 0.18], weight: 3 }, // dark green
    { color: [0.55, 0.12, 0.08], weight: 2 }, // red
    { color: [0.3, 0.22, 0.15], weight: 2 }, // bronze
  ]);

/** Picks a body colour by weight; `rnd` returns [0, 1). */
export function pickTrafficPaint(rnd: () => number): readonly [number, number, number] {
  let total = 0;
  for (const p of TRAFFIC_PAINTS) total += p.weight;
  let r = rnd() * total;
  for (const p of TRAFFIC_PAINTS) {
    r -= p.weight;
    if (r < 0) return p.color;
  }
  return (TRAFFIC_PAINTS[TRAFFIC_PAINTS.length - 1] as (typeof TRAFFIC_PAINTS)[number]).color;
}

/** UNVERIFIED — G must confirm the real Slemani taxi livery (Appendix C #1). */
export const TAXI_LIVERY = {
  body: [0.92, 0.92, 0.9] as const,
  accent: [0.95, 0.72, 0.1] as const,
};

const positive = z.number().positive();

/**
 * AI-traffic tunables: car following, stopping for the player and people, crash response, junction turns and
 * dead-end three-point turns. Distances in metres, speeds in m/s, accelerations in m/s², times in seconds.
 */
export const TrafficTuningSchema = z.object({
  accel: positive,
  /** Normal braking. */
  brake: positive,
  /** Hard braking used when a person (or child) is inside the stopping distance. */
  emergencyBrake: positive,
  /** Comfortable deceleration used to plan junction and dead-end approaches. */
  comfortBrake: positive,
  /** Stand-off between our nose and whatever is ahead. */
  gap: positive,
  lookAhead: positive,
  /** Lateral reach of the lane test for other cars (centre to centre). */
  carLaneHalfWidth: positive,
  /** Cars heading against us sharper than this (dot of headings) are oncoming traffic, not a car to queue behind. */
  oncomingDot: z.number().min(-1).max(0),
  /** Lateral reach of the lane test for people and animals. */
  walkerLaneHalfWidth: positive,
  /** Extra room added to our own half width when testing the player's box against the lane. */
  bodyMargin: z.number().nonnegative(),
  /** Radius of the player when no heading is known yet. */
  playerFallbackRadius: positive,
  /** Lateral reach added to the lane half width by a circle-shaped player. */
  playerFallbackReach: positive,
  /** Box assumed for the player once a heading is known but the caller gave no size. */
  playerDefaultHalfLength: positive,
  playerDefaultHalfWidth: positive,
  /** Players with a shorter half length count as people on foot (emergency braking, no crash response). */
  carSizedHalfLength: positive,
  /** Half window (m) over which the lane heading is averaged, so bends inside an edge turn smoothly. */
  laneSmoothing: positive,
  /** Upper bound on how far ahead a walker's motion is extrapolated. */
  walkerPredictMax: positive,
  /** Fastest walker or animal (flee speed) the broad-phase search allows for when predicting. */
  walkerMaxSpeed: positive,
  /** Slack added to the stopping distance before a person triggers emergency braking. */
  emergencyReserve: z.number().nonnegative(),
  crash: z.object({
    minRelativeSpeed: positive,
    /** Boxes closer than this count as touching. */
    contactMargin: z.number().nonnegative(),
    /** Centre distance that counts as contact for a car-sized player of unknown heading. */
    fallbackDistance: positive,
    holdMin: positive,
    holdMax: positive,
    /** Shove distance per m/s of player speed. */
    pushFactor: z.number().nonnegative(),
    /** Exponential decay rate (1/s) of the shove velocity. */
    pushDecay: positive,
    /** Farthest a crash may shove a car from its lane point, however fast the player hit it (keeps it off facades). */
    maxShove: positive,
    /** Seconds the shoved car takes to ease back into its lane after the hold ends. */
    easeBack: positive,
  }),
  junction: z.object({
    /** Metres of the old edge covered by the turn curve. */
    turnIn: positive,
    /** Metres of the new edge covered by the turn curve. */
    turnOut: positive,
    /** Lateral acceleration allowed in a turn: speed cap = sqrt(lateralAccel * radius). */
    lateralAccel: positive,
    minTurnSpeed: positive,
    /** Cap for crossing a node where roads meet. */
    junctionSpeed: positive,
    /** How far from the node the next edge is chosen and the approach is planned. */
    planDistance: positive,
    /** Options turning back sharper than this (dot of tangents) are avoided when another exists. */
    sharpestDot: z.number().min(-1).max(1),
    minRadius: positive,
    /** Cars wait this far before the turn curve starts while another approach crosses the junction. */
    stopLine: z.number().nonnegative(),
    /** Distance before the stop line at which a car asks to cross. */
    claimDistance: positive,
    /** A car on the exit lane slower than this (m/s) and too close to the junction keeps us from entering it. */
    exitFlowSpeed: z.number().nonnegative(),
    /** Followers from the same approach may join a crossing for this long; then the junction is handed on. */
    shareSeconds: positive,
  }),
  /**
   * Fixed-time signals at baked signalised junctions: two phases (the main road's axis, then the cross axis), each
   * green, then amber (only cars that cannot stop go on), then all red while the junction clears.
   */
  signals: z.object({ green: positive, amber: positive, allRed: z.number().nonnegative() }),
  /** Cars entering a roundabout give way to ring traffic this close to (and heading for) their entry node. */
  roundabout: z.object({ giveWay: positive }),
  /** New cars never appear closer than `distance` inside the cone (cos of its half angle) the player faces. */
  spawnView: z.object({ distance: positive, cos: z.number().min(-1).max(1) }),
  stuck: z.object({
    /** Seconds standing still before a car counts as stuck for good. */
    seconds: positive,
    /** Stuck cars are only removed this far from the player, where it is not seen happening. */
    hiddenDistance: positive,
  }),
  deadEnd: z.object({
    turnSeconds: positive,
    /** Heading change of the reverse arc, in degrees. */
    swingDegrees: z.number().min(20).max(80),
    /** The car stops this far before the end of the road. */
    stopMargin: positive,
    /** Seconds over which the leftover pose error after the turn is blended away. */
    blendSeconds: positive,
    /** The turn pauses while the player or a walker is within this distance of the car's body. */
    clearance: z.number().nonnegative(),
  }),
});

export type TrafficTuning = z.infer<typeof TrafficTuningSchema>;

export const TRAFFIC: TrafficTuning = TrafficTuningSchema.parse({
  accel: 2.2,
  brake: 6.5,
  emergencyBrake: 9,
  comfortBrake: 3,
  gap: 7,
  lookAhead: 60,
  carLaneHalfWidth: 1.8,
  oncomingDot: -0.5,
  walkerLaneHalfWidth: 1.6,
  bodyMargin: 0.45,
  playerFallbackRadius: 2.3,
  playerFallbackReach: 0.7,
  playerDefaultHalfLength: 2.28,
  playerDefaultHalfWidth: 0.9,
  carSizedHalfLength: 1.2,
  laneSmoothing: 3,
  walkerPredictMax: 1.5,
  walkerMaxSpeed: 5,
  emergencyReserve: 2,
  crash: {
    minRelativeSpeed: 3,
    contactMargin: 0.25,
    fallbackDistance: 3.2,
    holdMin: 6,
    holdMax: 10,
    pushFactor: 0.4,
    pushDecay: 4,
    maxShove: 2.5,
    easeBack: 3,
  },
  junction: {
    turnIn: 6,
    turnOut: 6,
    lateralAccel: 3.5,
    minTurnSpeed: 2,
    junctionSpeed: 9,
    planDistance: 30,
    sharpestDot: -0.5,
    minRadius: 1.5,
    stopLine: 1.5,
    claimDistance: 20,
    shareSeconds: 4,
    exitFlowSpeed: 2,
  },
  signals: { green: 10, amber: 3, allRed: 1 },
  roundabout: { giveWay: 30 },
  spawnView: { distance: 160, cos: 0.4 },
  stuck: {
    seconds: 25,
    hiddenDistance: 90,
  },
  deadEnd: {
    turnSeconds: 3,
    swingDegrees: 60,
    stopMargin: 1.2,
    blendSeconds: 1,
    clearance: 1,
  },
});

const unit = z.number().min(0).max(1);
const rgb = z.tuple([unit, unit, unit]);

/**
 * Drawn signal heads at signalised junctions (one pole + 3-lamp head per approach, lit from the live signal plan).
 * Distances in metres. Lamps glow with their colour times `glow` (emissive); unlit lamps show the lit colour times `dim`.
 */
export const SignalHeadsSchema = z.object({
  /** Heads drawn at most (loaded chunks only); extra approaches are skipped. */
  capacity: z.number().int().positive(),
  /** Pole distance back from the junction node along the approach. */
  setback: z.number().nonnegative(),
  /** Pole distance outside the road edge, on the approaching driver's right. */
  kerb: z.number().nonnegative(),
  poleHeight: positive,
  lamps: z.object({ red: rgb, amber: rgb, green: rgb }),
  dim: unit,
  glow: positive,
});
export type SignalHeadsConfig = z.infer<typeof SignalHeadsSchema>;

export const SIGNAL_HEADS: SignalHeadsConfig = SignalHeadsSchema.parse({
  capacity: 1024,
  setback: 2,
  kerb: 0.8,
  poleHeight: 3.2,
  lamps: { red: [1, 0.06, 0.03], amber: [1, 0.55, 0.04], green: [0.08, 1, 0.3] },
  dim: 0.04,
  glow: 2,
});
