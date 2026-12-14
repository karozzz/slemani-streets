import { z } from 'zod';
import { WeaponIdSchema } from './combat';

const num = z.number().finite();
const pos = z.number().finite().positive();

/** One resting placement of the gun relative to the camera: x right, y up, −z forward (m); angles in rad. */
const PlacementSchema = z.object({
  x: num,
  y: num,
  z: num,
  /** Positive turns the muzzle towards the screen centre (left), showing the gun's right side. */
  yaw: num,
  pitch: num,
  roll: num,
});

const WeaponViewSchema = z.object({ hip: PlacementSchema, aim: PlacementSchema });

/** First-person view model: per-weapon hip and aim placement plus bob, sway, landing and recoil tunables. */
export const ViewModelSchema = z.object({
  weapons: z.record(WeaponIdSchema, WeaponViewSchema),
  /** Hip/aim blend rate (1/s); 25 gives 95 % of the move in about 0.12 s. */
  blendRate: pos,
  bob: z.object({
    /** Speed (m/s) at which the bob reaches full amplitude. */
    fullSpeed: pos,
    /** Phase advance (rad) per metre walked; the vertical bob runs at twice this. */
    radPerMetre: pos,
    /** Lateral (1x) and vertical (2x) amplitudes at full speed (m). */
    lateral: pos,
    vertical: pos,
    /** Roll (rad) at full speed. */
    roll: pos,
    /** Amplitude smoothing rate (1/s). */
    follow: pos,
    /** Bob multiplier while fully aiming. */
    aimScale: z.number().min(0).max(1),
  }),
  sway: z.object({
    /** Gun displacement (rad) per radian of camera turn; it lags behind the turn. */
    gain: pos,
    /** Largest displacement (rad). */
    max: pos,
    /** Spring-back rate (1/s). */
    recover: pos,
    /** Positional lag (m) per radian of displacement. */
    shift: pos,
    /** Sway multiplier while fully aiming. */
    aimScale: z.number().min(0).max(1),
  }),
  land: z.object({
    /** Dip (m) per m/s of landing speed, its limit, and how fast it recovers (1/s). */
    perSpeed: pos,
    max: pos,
    recover: pos,
    /** Pitch (rad) per metre of dip. */
    pitchPerDip: pos,
  }),
  recoil: z.object({
    /** Camera kick (degrees) that counts as one full kick. */
    refDegrees: pos,
    /** Largest accumulated kick (full-kick units). */
    max: pos,
    /** Backwards push (m) and upward pitch (rad) per full kick. */
    back: pos,
    pitch: pos,
    /** Recovery rate (1/s); 20 gives 95 % in about 0.15 s. */
    recover: pos,
  }),
  /** Weapon swap: how far the gun is pushed out of view at the lowest point (full lowering). */
  swap: z.object({
    /** Drop (m) and shift to the right (m). */
    drop: pos,
    shift: num,
    /** Pitch (rad, negative tips the muzzle down) and roll (rad). */
    pitch: num,
    roll: num,
  }),
  /** Longest frame step (s) the state machine integrates. */
  maxDt: pos,
});

export type ViewModelTuning = z.infer<typeof ViewModelSchema>;

const none = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };

export const VIEW_MODEL: ViewModelTuning = ViewModelSchema.parse({
  weapons: {
    fists: { hip: none, aim: none },
    pistol: {
      hip: { x: 0.2, y: -0.2, z: -0.4, yaw: 0.2, pitch: 0.05, roll: -0.05 },
      aim: { x: 0.012, y: -0.078, z: -0.4, yaw: 0.07, pitch: 0.02, roll: -0.04 },
    },
    smg: {
      hip: { x: 0.2, y: -0.2, z: -0.42, yaw: 0.28, pitch: 0.06, roll: -0.06 },
      aim: { x: 0.012, y: -0.108, z: -0.4, yaw: 0.07, pitch: 0.02, roll: -0.04 },
    },
    shotgun: {
      hip: { x: 0.22, y: -0.2, z: -0.4, yaw: 0.32, pitch: 0.06, roll: -0.06 },
      aim: { x: 0.012, y: -0.128, z: -0.4, yaw: 0.07, pitch: 0.02, roll: -0.04 },
    },
    rifle: {
      hip: { x: 0.22, y: -0.2, z: -0.4, yaw: 0.32, pitch: 0.06, roll: -0.06 },
      aim: { x: 0.012, y: -0.128, z: -0.4, yaw: 0.07, pitch: 0.02, roll: -0.04 },
    },
  },
  blendRate: 25,
  bob: { fullSpeed: 6, radPerMetre: 1.9, lateral: 0.012, vertical: 0.01, roll: 0.02, follow: 8, aimScale: 0.15 },
  sway: { gain: 0.5, max: 0.12, recover: 9, shift: 0.2, aimScale: 0.4 },
  land: { perSpeed: 0.012, max: 0.09, recover: 9, pitchPerDip: 1.2 },
  recoil: { refDegrees: 1, max: 2.5, back: 0.04, pitch: 0.07, recover: 20 },
  swap: { drop: 0.42, shift: 0.08, pitch: -0.7, roll: 0.35 },
  maxDt: 0.1,
});
