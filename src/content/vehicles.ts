import { z } from 'zod';

/** Vehicle classes (handoff §6.3). Fictional names are translation keys; handling is tuned for fun first. */
const Vec3 = z.tuple([z.number(), z.number(), z.number()]);

/** Body shapes, as traffic draws them (`createTrafficVehicleGeometry`): the sedan has its own detailed mesh. */
export const VEHICLE_MODELS = ['sedan', 'suv', 'pickup', 'minibus', 'hatchback'] as const;
export type VehicleModel = (typeof VEHICLE_MODELS)[number];

export const VehicleClassSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  nameKey: z.string().startsWith('common:vehicle.'),
  /** Flat-road top speed (km/h) the handling reaches (tests hold the physics to it within 5 %); damage caps share it. */
  topSpeedKmh: z.number().positive(),
  /** The body shape; anything but the sedan is built from the traffic body of the same name. */
  model: z.enum(VEHICLE_MODELS),
  /** Body dimensions in metres (length, width, height) — used by the mesh factory. */
  body: z.object({
    length: z.number(),
    width: z.number(),
    height: z.number(),
    cabinStart: z.number(),
    cabinEnd: z.number(),
  }),
  liveries: z
    .array(
      z.object({
        id: z.string(),
        color: Vec3,
        roof: Vec3.optional(),
        stripe: Vec3.optional(),
        /** Paint finish overrides (defaults: roughness 0.32, metalness 0.45). */
        roughness: z.number().min(0).max(1).optional(),
        metalness: z.number().min(0).max(1).optional(),
      }),
    )
    .min(1),
  spec: z.object({
    mass: z.number().positive(),
    halfExtents: Vec3,
    colliderOffsetY: z.number(),
    /** Rounded chassis edge radius (m): the body slides past fence-piece seams and wall corners instead of catching. */
    chassisBevel: z.number().nonnegative().max(0.3).default(0.1),
    centerOfMassY: z.number(),
    wheelBase: z.number().positive(),
    trackWidth: z.number().positive(),
    wheelMountY: z.number(),
    wheelRadius: z.number().positive(),
    suspensionRestLength: z.number().positive(),
    suspensionStiffness: z.number().positive(),
    suspensionCompression: z.number().positive(),
    suspensionRelaxation: z.number().positive(),
    maxSuspensionTravel: z.number().positive(),
    frictionSlip: z.number().positive(),
    sideFrictionStiffness: z.number().positive(),
    drive: z.enum(['fwd', 'rwd', 'awd']),
    peakTorqueNm: z.number().positive(),
    idleRpm: z.number().positive(),
    redlineRpm: z.number().positive(),
    gearRatios: z.array(z.number().positive()).min(1),
    reverseRatio: z.number().positive(),
    finalDrive: z.number().positive(),
    brakeForce: z.number().positive(),
    brakeBiasFront: z.number().min(0.3).max(0.8).default(0.6),
    handbrakeForce: z.number().positive(),
    handbrakeGripFactor: z.number().positive().max(1).default(0.55),
    handbrakeSideFactor: z.number().positive().max(1).default(0.45),
    handbrakeRecoverSeconds: z.number().positive().default(0.25),
    maxReverseSpeed: z.number().positive().default(8.5),
    engineBrake: z.number().nonnegative().default(6),
    flipRecoverSeconds: z.number().positive().default(2),
    maxSteer: z.number().positive(),
    minSteerAtSpeed: z.number().positive(),
    steerFadeSpeed: z.number().positive(),
    steerGripG: z.number().positive().optional(),
    steerRate: z.number().positive(),
    steerReturnRate: z.number().positive().default(4.2),
    dragCoefficient: z.number().nonnegative(),
    rollingResistance: z.number().nonnegative(),
    downforce: z.number().nonnegative(),
  }),
});
export type VehicleClass = z.infer<typeof VehicleClassSchema>;

type Livery = VehicleClass['liveries'][number];
/** Paints every class can wear (the workshop sells these). */
const PAINTS: readonly Livery[] = [
  { id: 'white', color: [0.9, 0.9, 0.88] },
  { id: 'silver', color: [0.62, 0.64, 0.66] },
  { id: 'black', color: [0.06, 0.06, 0.07] },
  { id: 'maroon', color: [0.35, 0.05, 0.07] },
  { id: 'navy', color: [0.04, 0.08, 0.2] },
  { id: 'champagne', color: [0.72, 0.64, 0.5], metalness: 0.55, roughness: 0.3 },
  { id: 'graphite', color: [0.16, 0.17, 0.18], metalness: 0.5 },
  { id: 'pearl', color: [0.93, 0.93, 0.9], metalness: 0.65, roughness: 0.24 },
  { id: 'sand', color: [0.74, 0.66, 0.5], roughness: 0.4 },
  { id: 'olive', color: [0.28, 0.31, 0.19] },
  { id: 'sky', color: [0.32, 0.52, 0.72] },
  { id: 'copper', color: [0.52, 0.27, 0.15], metalness: 0.6, roughness: 0.28 },
];
// UNVERIFIED: the real Slemani taxi livery must be confirmed by G (placeholder: white body, amber roof sign and
// stripe). Only the sedan is a taxi.
const TAXI_LIVERY: Livery = {
  id: 'taxi',
  color: [0.92, 0.92, 0.9],
  roof: [0.95, 0.75, 0.1],
  stripe: [0.95, 0.75, 0.1],
};

/** Shared by the bigger classes: gearbox and the settings tuned once on the sedan. */
const COMMON = {
  idleRpm: 850,
  reverseRatio: 3.2,
  brakeBiasFront: 0.6,
  handbrakeGripFactor: 0.55,
  handbrakeSideFactor: 0.45,
  handbrakeRecoverSeconds: 0.25,
  maxReverseSpeed: 7,
  flipRecoverSeconds: 2,
  steerReturnRate: 4.2,
  suspensionCompression: 2.6,
  suspensionRelaxation: 3.2,
} as const;

export const VEHICLES: readonly VehicleClass[] = z.array(VehicleClassSchema).parse([
  {
    id: 'saray_sedan',
    nameKey: 'common:vehicle.saray_sedan',
    topSpeedKmh: 196,
    model: 'sedan',
    // A typical compact sedan: 4.55 × 1.78 × 1.46 m — fits a 3.3–3.5 m city lane with room to spare.
    body: { length: 4.55, width: 1.78, height: 1.46, cabinStart: -0.55, cabinEnd: 1.25 },
    liveries: [...PAINTS.slice(0, 4), TAXI_LIVERY, ...PAINTS.slice(4)],
    spec: {
      mass: 1250,
      halfExtents: [0.86, 0.36, 2.22],
      colliderOffsetY: 0.18,
      centerOfMassY: -0.12,
      wheelBase: 2.65,
      trackWidth: 1.52,
      wheelMountY: -0.05,
      wheelRadius: 0.31,
      suspensionRestLength: 0.3,
      suspensionStiffness: 28,
      suspensionCompression: 2.6,
      suspensionRelaxation: 3.2,
      maxSuspensionTravel: 0.22,
      frictionSlip: 1.9,
      sideFrictionStiffness: 1.1,
      drive: 'fwd',
      peakTorqueNm: 190,
      idleRpm: 850,
      redlineRpm: 6400,
      gearRatios: [3.45, 2.05, 1.42, 1.08, 0.86],
      reverseRatio: 3.2,
      finalDrive: 4.1,
      brakeForce: 50,
      brakeBiasFront: 0.6,
      handbrakeForce: 12,
      handbrakeGripFactor: 0.55,
      handbrakeSideFactor: 0.45,
      handbrakeRecoverSeconds: 0.25,
      maxReverseSpeed: 8,
      engineBrake: 6,
      flipRecoverSeconds: 2,
      maxSteer: 0.6,
      minSteerAtSpeed: 0.16,
      steerFadeSpeed: 32,
      steerGripG: 1.5,
      steerRate: 2.6,
      steerReturnRate: 4.2,
      dragCoefficient: 0.42,
      rollingResistance: 0.013,
      downforce: 0.12,
    },
  },
  {
    // A heavy four-wheel drive: high, soft and stable, kerbs barely move it; slow to stop.
    id: 'zagros_suv',
    nameKey: 'common:vehicle.zagros_suv',
    topSpeedKmh: 171,
    model: 'suv',
    body: { length: 4.95, width: 1.98, height: 1.9, cabinStart: -1.04, cabinEnd: 2.3 },
    liveries: [...PAINTS],
    spec: {
      ...COMMON,
      mass: 2050,
      halfExtents: [0.97, 0.48, 2.45],
      colliderOffsetY: 0.22,
      centerOfMassY: -0.2,
      wheelBase: 2.85,
      trackWidth: 1.7,
      wheelMountY: -0.05,
      wheelRadius: 0.38,
      suspensionRestLength: 0.4,
      suspensionStiffness: 24,
      maxSuspensionTravel: 0.3,
      frictionSlip: 1.5,
      sideFrictionStiffness: 1.1,
      drive: 'awd',
      peakTorqueNm: 360,
      redlineRpm: 5600,
      gearRatios: [3.6, 2.1, 1.45, 1.1, 0.85],
      finalDrive: 4.1,
      brakeForce: 80,
      handbrakeForce: 18,
      engineBrake: 9,
      maxSteer: 0.56,
      minSteerAtSpeed: 0.15,
      steerFadeSpeed: 30,
      steerRate: 2.4,
      dragCoefficient: 1.04,
      rollingResistance: 0.015,
      downforce: 0.1,
    },
  },
  {
    // A working pickup: light at the back, rear-wheel drive, the tail steps out under power.
    id: 'bazaar_pickup',
    nameKey: 'common:vehicle.bazaar_pickup',
    topSpeedKmh: 168,
    model: 'pickup',
    body: { length: 5.3, width: 1.86, height: 1.8, cabinStart: -1.15, cabinEnd: 0.66 },
    liveries: [...PAINTS],
    spec: {
      ...COMMON,
      mass: 1750,
      halfExtents: [0.91, 0.45, 2.6],
      colliderOffsetY: 0.2,
      centerOfMassY: -0.12,
      wheelBase: 3.1,
      trackWidth: 1.6,
      wheelMountY: -0.05,
      wheelRadius: 0.38,
      suspensionRestLength: 0.38,
      suspensionStiffness: 28,
      maxSuspensionTravel: 0.26,
      frictionSlip: 1.4,
      sideFrictionStiffness: 1.0,
      drive: 'rwd',
      peakTorqueNm: 330,
      redlineRpm: 5800,
      gearRatios: [3.5, 2.05, 1.42, 1.08, 0.86],
      finalDrive: 3.9,
      brakeForce: 68,
      brakeBiasFront: 0.65,
      handbrakeForce: 16,
      engineBrake: 8,
      maxSteer: 0.56,
      minSteerAtSpeed: 0.15,
      steerFadeSpeed: 30,
      steerRate: 2.5,
      dragCoefficient: 1.12,
      rollingResistance: 0.014,
      downforce: 0.1,
    },
  },
  {
    // A city minibus: tall, long and slow, with a wide turn; very low centre of mass so it never tips in a slalom.
    id: 'line_minibus',
    nameKey: 'common:vehicle.line_minibus',
    topSpeedKmh: 124,
    model: 'minibus',
    body: { length: 7.0, width: 2.05, height: 2.6, cabinStart: -3.37, cabinEnd: 3.37 },
    liveries: [...PAINTS],
    spec: {
      ...COMMON,
      mass: 2700,
      halfExtents: [1.0, 0.6, 3.45],
      colliderOffsetY: 0.3,
      centerOfMassY: -0.45,
      wheelBase: 4.1,
      trackWidth: 1.74,
      wheelMountY: -0.05,
      wheelRadius: 0.4,
      suspensionRestLength: 0.36,
      suspensionStiffness: 30,
      maxSuspensionTravel: 0.24,
      frictionSlip: 1.4,
      sideFrictionStiffness: 1.1,
      drive: 'rwd',
      peakTorqueNm: 380,
      redlineRpm: 4800,
      gearRatios: [3.9, 2.3, 1.5, 1.1, 0.85],
      finalDrive: 4.3,
      brakeForce: 105,
      handbrakeForce: 22,
      engineBrake: 10,
      maxSteer: 0.5,
      minSteerAtSpeed: 0.14,
      steerFadeSpeed: 26,
      steerRate: 2.0,
      dragCoefficient: 2.55,
      rollingResistance: 0.016,
      downforce: 0.05,
    },
  },
  {
    // A small city hatch: light, nimble and short, front-wheel drive; the commonest second car in town.
    id: 'kolan_hatch',
    nameKey: 'common:vehicle.kolan_hatch',
    topSpeedKmh: 185,
    model: 'hatchback',
    body: { length: 4.0, width: 1.72, height: 1.48, cabinStart: -0.75, cabinEnd: 1.9 },
    liveries: [...PAINTS],
    spec: {
      ...COMMON,
      mass: 1050,
      halfExtents: [0.84, 0.36, 1.96],
      colliderOffsetY: 0.18,
      centerOfMassY: -0.12,
      wheelBase: 2.5,
      trackWidth: 1.48,
      wheelMountY: -0.05,
      wheelRadius: 0.3,
      suspensionRestLength: 0.3,
      suspensionStiffness: 28,
      maxSuspensionTravel: 0.22,
      frictionSlip: 1.9,
      sideFrictionStiffness: 1.1,
      drive: 'fwd',
      peakTorqueNm: 150,
      redlineRpm: 6400,
      gearRatios: [3.45, 2.05, 1.42, 1.08, 0.86],
      finalDrive: 4.1,
      brakeForce: 44,
      handbrakeForce: 11,
      maxReverseSpeed: 8,
      engineBrake: 6,
      maxSteer: 0.62,
      minSteerAtSpeed: 0.17,
      steerFadeSpeed: 32,
      steerGripG: 1.5,
      steerRate: 2.7,
      dragCoefficient: 0.4,
      rollingResistance: 0.013,
      downforce: 0.1,
    },
  },
]);

export function vehicleClass(id: string): VehicleClass {
  const v = VEHICLES.find((c) => c.id === id);
  if (!v) throw new Error(`unknown vehicle class ${id}`);
  return v;
}

/**
 * What the player gets when they take a traffic car of each body: it is what it looks like. A taxi stays a sedan in the
 * taxi livery (the game passes `taxi`).
 */
export const TAKEN_CLASS: Readonly<Record<VehicleModel, string>> = {
  sedan: 'saray_sedan',
  suv: 'zagros_suv',
  pickup: 'bazaar_pickup',
  minibus: 'line_minibus',
  hatchback: 'kolan_hatch',
};

/** The class for a taken traffic body; every body can be taken. */
export function takenClass(model: VehicleModel): VehicleClass {
  return vehicleClass(TAKEN_CLASS[model]);
}

/** Getting out (F / E at the wheel): above `walkOutSpeed` (m/s) the car brakes first, then the player steps out. */
export const CarExitSchema = z.object({
  walkOutSpeed: z.number().positive(),
  /** Brake pedal while stopping to get out: firm, but under the wheel-lock skid (`SKID_TUNING.lockPedal`). */
  brakePedal: z.number().positive().max(1),
});
export const CAR_EXIT = CarExitSchema.parse({ walkOutSpeed: 2.5, brakePedal: 0.65 });
