import { z } from 'zod';

const num = z.number().finite();
const pos = z.number().finite().positive();
const unit = z.number().min(0).max(1);
/** A point or direction in metres: x right, y up, z backwards (the model faces −Z). */
const vec3 = z.tuple([num, num, num]);

/** Procedural animation tunables for the player's skinned rig (angles in rad, lengths in m, rates in 1/s). */
export const FootAnimationSchema = z.object({
  rates: z.object({
    /** Blend rate of the smoothed ground speed that drives amplitudes. */
    speed: pos,
    /** Blend rate of the ground speed the stride length and stance timing are sized for. */
    stride: pos,
    /** Gait fades in/out at this rate (stopping eases the legs to rest). */
    gaitFade: pos,
    /** Swing amplitude follows the speed target at this rate. */
    amplitude: pos,
    /** Movement direction in the body frame (strafing, backwards). */
    direction: pos,
    /** Crouch, aim, air and slack blends. */
    pose: pos,
    /** Aim-pose blend (about 0.1 s). */
    aim: pos,
    /** Smoothing of the acceleration estimate that adds forward lean. */
    accel: pos,
    /** Smoothing of the lean/bank targets. */
    lean: pos,
    /** Head and chest following the camera. */
    look: pos,
    /** Blend into and out of the weapon holds (guard, low ready, aim). */
    hold: pos,
  }),
  arm: z.object({
    /** Shoulder-to-elbow and elbow-to-wrist lengths (m); they match the rig's joint heights. */
    upper: pos,
    fore: pos,
    /** Lateral distance (m) of each shoulder from the centre line. */
    shoulderX: pos,
    /** Where the elbow points while the arm rests (bend-plane hint, body frame). */
    restPoleRight: vec3,
  }),
  fists: z.object({
    /** Guard hand positions relative to the shoulder (right; the left is mirrored). */
    guardHand: vec3,
    guardPole: vec3,
    /** Fully extended jab hand relative to the shoulder. */
    jabHand: vec3,
    /** Share of the crouch pose, extra torso lean (rad) and pelvis twist the guard adds. */
    crouch: unit,
    lean: z.number().min(0),
    /** Seconds for a whole jab and the part of it spent extending. */
    punchDuration: pos,
    punchExtend: pos,
    /** Chest and pelvis twist (rad, towards the punching side) at full extension. */
    chestTwist: z.number().min(0),
    pelvisTwist: z.number().min(0),
  }),
  longGun: z.object({
    /** Low ready: right hand (grip) and left hand (foregrip) relative to their own shoulders. */
    lowRight: vec3,
    lowLeft: vec3,
    lowPoleRight: vec3,
    lowPoleLeft: vec3,
    /** Metres of hand travel per radian of walking arm swing that remain while the arms hold the gun. */
    swingKeep: z.number().min(0),
    /** Aiming: right hand in the shoulder pocket, how far ahead of it the left hand holds the foregrip. */
    aimRight: vec3,
    foregripReach: pos,
    foregripDrop: z.number().min(0),
    aimPoleRight: vec3,
    aimPoleLeft: vec3,
  }),
  pistol: z.object({
    /** Two-handed grip: right hand relative to the right shoulder, left hand offset from the right hand. */
    aimRight: vec3,
    supportOffset: vec3,
    poleRight: vec3,
    poleLeft: vec3,
  }),
  swap: z.object({
    /** Rate (1/s) at which the arms follow the swap's lowering. */
    follow: pos,
    /** Lowered hand relative to its own shoulder (right; the left mirrors x) and the elbow hint: hand by the hip. */
    lowHand: vec3,
    lowPole: vec3,
    /** Pitch (rad, negative = down) of a one-handed gun while fully lowered. */
    gunPitch: num,
  }),
  look: z.object({
    /** Most the head turns (rad) and the share of that the chest takes. */
    headMax: pos,
    chestShare: unit,
    /** The camera behind the back (relative yaw between these, rad) fades the look to forward. */
    fadeFrom: pos,
    fadeTo: pos,
    /** Head pitch follows the view pitch by this share, up to `pitchMax` (rad). */
    pitchShare: unit,
    pitchMax: pos,
  }),
  gait: z.object({
    /** Fastest speed (m/s) at which the walk-to-run blend (elbows, knees, bob, twist) is at the walking end. */
    runBlendFrom: pos,
    /** Speed (m/s) at which the run end is reached. */
    runBlendTo: pos,
    /** Speed (m/s) below which the gait cycle is off. */
    minGaitSpeed: z.number().min(0),
    /** Smallest stride (m) used to advance the phase. */
    minStride: pos,
    /** Largest thigh swing (rad): running lengthens the stride with a flight phase, not a wider swing. */
    thighMax: pos,
    /**
     * Most gait cycles (two steps) per second at `cadenceSpeedRun` and `cadenceSpeedSprint` m/s: above the walk the
     * stride grows to speed / cadence (feet off the ground between steps) instead of the legs swinging wider.
     */
    cadenceRun: pos,
    cadenceSprint: pos,
    cadenceSpeedRun: pos,
    cadenceSpeedSprint: pos,
    kneeStance: z.number().min(0),
    kneeSwingWalk: z.number().min(0),
    kneeSwingRun: z.number().min(0),
    /** Fraction of the leg's pitch the foot cancels to keep the sole flat. */
    footFlat: unit,
    armSwingWalk: z.number().min(0),
    armSwingRun: z.number().min(0),
    /** Fewest arm swing as a fraction of the walking swing, reached at a standstill-ish shuffle. */
    armSwingFloor: unit,
    elbowWalk: z.number().min(0),
    elbowRun: z.number().min(0),
    /** Extra elbow flexion on the forward half of the arm swing when running. */
    elbowSwing: z.number().min(0),
    pelvisTwistWalk: z.number().min(0),
    pelvisTwistRun: z.number().min(0),
    chestTwistWalk: z.number().min(0),
    chestTwistRun: z.number().min(0),
    /** How much of the chest twist the head cancels (1 = looks straight ahead). */
    headCounter: unit,
    /** Half-amplitude of the pelvis bob (m), twice per cycle. */
    bobWalk: z.number().min(0),
    /** Hip-to-knee and knee-to-ankle lengths (m) of the rig, for the planted foot's height. */
    thighLen: pos,
    shinLen: pos,
    /** 0..1 share of the planted foot's rise over a step taken up by lowering the pelvis (walking; fades out by a run). */
    plantPelvis: unit,
    bobRun: z.number().min(0),
    /** Forward lean (rad) per m/s of speed. */
    leanPerSpeed: z.number().min(0),
    /** Extra lean (rad) per m/s² of acceleration, and its clamp. */
    accelLean: z.number().min(0),
    accelLeanMax: z.number().min(0),
    /** Bank (rad) per (rad/s · m/s) of turning, and its clamp. */
    bankGain: z.number().min(0),
    bankMax: z.number().min(0),
    /** Hem (skirt) sway amplitude. */
    hemSwing: z.number().min(0),
    /**
     * Gap (m) between the two ankle centres, sideways in the body frame: standing (about hip width), and where the feet
     * land walking and running. People walk with their feet close to the centre line and run almost on one line; a
     * wider gait reads as bow-legged.
     */
    stanceWidth: pos,
    stepWidthWalk: pos,
    stepWidthRun: pos,
    /** Extra sideways clearance (m) a swinging foot takes at mid-swing, so it passes the planted one. */
    swingClear: z.number().min(0),
    /** Resting abduction of the arms. */
    armSplay: z.number().min(0),
    idleElbow: z.number().min(0),
  }),
  idle: z.object({
    breathHz: pos,
    breathAmp: z.number().min(0),
    shiftHz: pos,
    shiftRoll: z.number().min(0),
  }),
  turn: z.object({
    /** Turning on the spot starts above this yaw rate (rad/s). */
    minYawRate: pos,
    /** Yaw rate at which the step cycle is at full amplitude. */
    fullYawRate: pos,
    /** Gait cycles per radian turned. */
    cyclesPerRad: pos,
    thighAmp: z.number().min(0),
    kneeAmp: z.number().min(0),
  }),
  air: z.object({
    riseKnee: z.number().min(0),
    riseThigh: z.number().min(0),
    riseArmPitch: num,
    riseArmRoll: z.number().min(0),
    /** Fall speed (m/s, positive) at which the arms are fully out. */
    fallArmsSpeed: pos,
    fallArmRoll: z.number().min(0),
    fallArmPitch: num,
    fallKnee: z.number().min(0),
  }),
  land: z.object({
    /** Pelvis dip (m) per m/s of impact speed, and its limit. */
    dipPerSpeed: pos,
    dipMax: pos,
    /** Knee flexion (rad) per metre of dip. */
    kneePerDip: pos,
    leanPerDip: z.number().min(0),
    attack: pos,
    recover: pos,
  }),
  crouch: z.object({
    /** Pelvis height lost (m). */
    drop: pos,
    thigh: pos,
    knee: pos,
    lean: z.number().min(0),
    /** Pelvis shift back (m) so the weight stays over the feet. */
    pelvisBack: z.number().min(0),
    /** Gait amplitude and stride scale while crouch-walking. */
    gaitScale: unit,
    strideScale: pos,
  }),
  aim: z.object({
    /** Share of the aim pitch the chest takes (the head takes the rest). */
    chestShare: unit,
    headShare: unit,
    /** Torso counter-rotation left while aiming (steady aim). */
    twistKeep: unit,
    elbowOne: z.number().min(0),
    elbowTwo: z.number().min(0),
    /** Yaw of the supporting left arm towards the gun. */
    supportYaw: num,
    /** Arm elevation of the support arm relative to the gun arm. */
    supportDrop: z.number().min(0),
  }),
  /** Stepping out of a car: a seated pose that blends into standing while the body swings out of the door. */
  exit: z.object({
    /** Seconds for the whole step-out, and for the quick finish when the player moves or jumps during it. */
    duration: pos,
    cancelTime: pos,
    /** Pelvis drop (m) while seated. */
    seatDrop: z.number().min(0),
    /** Seated thigh and knee flexion (rad). */
    seatedThigh: num,
    seatedKnee: num,
    /** Hands on the wheel: shoulder pitch and elbow flexion (rad). */
    armPitch: num,
    armElbow: num,
    /** Yaw (rad) the body turns towards the door side at mid-swing. */
    doorTurn: num,
    /** Outward roll (rad) of the leading leg as it steps out, and the forward torso lean (rad) while standing up. */
    legSplay: num,
    lean: num,
    /** Progress at which the leading leg is fully out, the trailing leg follows by, and the torso is upright. */
    leadDone: unit,
    trailDone: unit,
    standDone: unit,
  }),
  down: z.object({
    /** Seconds for the body to tip over. */
    tipTime: pos,
    /** Root lift (m) once down. */
    rootLift: z.number().min(0),
    armRoll: z.number().min(0),
    armPitch: num,
    legRoll: z.number().min(0),
    knee: z.number().min(0),
    headRoll: num,
  }),
});
export type FootAnimation = z.infer<typeof FootAnimationSchema>;

export const FOOT_ANIMATION: FootAnimation = FootAnimationSchema.parse({
  rates: {
    speed: 12,
    stride: 4,
    gaitFade: 9,
    amplitude: 10,
    direction: 10,
    pose: 12,
    aim: 25,
    accel: 6,
    lean: 8,
    look: 7,
    hold: 16,
  },
  arm: { upper: 0.29, fore: 0.28, shoulderX: 0.235, restPoleRight: [0.2, -0.35, 0.9] },
  fists: {
    guardHand: [-0.13, 0.05, -0.29],
    guardPole: [0.35, -1, 0.1],
    jabHand: [-0.03, -0.02, -0.55],
    crouch: 0.18,
    lean: 0.12,
    punchDuration: 0.3,
    punchExtend: 0.1,
    chestTwist: 0.45,
    pelvisTwist: 0.15,
  },
  longGun: {
    lowRight: [-0.03, -0.24, -0.14],
    lowLeft: [0.27, -0.36, -0.3],
    lowPoleRight: [0.3, -0.6, 0.9],
    lowPoleLeft: [-0.3, -1, 0.3],
    swingKeep: 0.12,
    aimRight: [-0.175, -0.12, -0.2],
    foregripReach: 0.25,
    foregripDrop: 0.03,
    aimPoleRight: [0.5, -1, 0.3],
    aimPoleLeft: [-0.5, -1, 0.3],
  },
  pistol: {
    aimRight: [-0.14, -0.04, -0.38],
    supportOffset: [-0.03, -0.01, 0.02],
    poleRight: [0.5, -1, 0.2],
    poleLeft: [-0.5, -1, 0.2],
  },
  swap: { follow: 30, lowHand: [-0.07, -0.48, -0.06], lowPole: [0.3, -0.4, 0.9], gunPitch: -1.25 },
  look: { headMax: 1.1, chestShare: 0.25, fadeFrom: 2, fadeTo: 2.6, pitchShare: 0.5, pitchMax: 0.45 },
  gait: {
    runBlendFrom: 2,
    runBlendTo: 4.2,
    minGaitSpeed: 0.15,
    minStride: 0.3,
    thighMax: 0.62,
    cadenceRun: 1.4,
    cadenceSprint: 2.1,
    cadenceSpeedRun: 4.2,
    cadenceSpeedSprint: 6.8,
    kneeStance: 0.12,
    kneeSwingWalk: 0.85,
    kneeSwingRun: 1.6,
    footFlat: 0.85,
    armSwingWalk: 0.38,
    armSwingRun: 0.6,
    armSwingFloor: 0.35,
    elbowWalk: 0.25,
    elbowRun: 1.5,
    elbowSwing: 0.3,
    pelvisTwistWalk: 0.05,
    pelvisTwistRun: 0.14,
    chestTwistWalk: 0.07,
    chestTwistRun: 0.2,
    headCounter: 0.85,
    bobWalk: 0,
    thighLen: 0.42,
    shinLen: 0.42,
    plantPelvis: 1,
    bobRun: 0.025,
    leanPerSpeed: 0.036,
    accelLean: 0.02,
    accelLeanMax: 0.1,
    bankGain: 0.04,
    bankMax: 0.25,
    hemSwing: 0.07,
    stanceWidth: 0.2,
    stepWidthWalk: 0.11,
    stepWidthRun: 0.06,
    swingClear: 0.02,
    armSplay: 0.06,
    idleElbow: 0.15,
  },
  idle: { breathHz: 0.25, breathAmp: 0.012, shiftHz: 0.1, shiftRoll: 0.025 },
  turn: { minYawRate: 0.6, fullYawRate: 2.5, cyclesPerRad: 0.45, thighAmp: 0.3, kneeAmp: 0.35 },
  air: {
    riseKnee: 1,
    riseThigh: 0.7,
    riseArmPitch: 0.5,
    riseArmRoll: 0.45,
    fallArmsSpeed: 5,
    fallArmRoll: 1,
    fallArmPitch: 0.15,
    fallKnee: 0.35,
  },
  land: { dipPerSpeed: 0.03, dipMax: 0.3, kneePerDip: 4.5, leanPerDip: 1.2, attack: 0.06, recover: 0.09 },
  crouch: { drop: 0.35, thigh: 0.95, knee: 1.9, lean: 0.4, pelvisBack: 0, gaitScale: 0.5, strideScale: 0.6 },
  aim: {
    chestShare: 0.35,
    headShare: 0.65,
    twistKeep: 0.15,
    elbowOne: 0.1,
    elbowTwo: 0.15,
    supportYaw: -0.18,
    supportDrop: 0.06,
  },
  exit: {
    duration: 0.5,
    cancelTime: 0.15,
    seatDrop: 0.45,
    seatedThigh: 1.4,
    seatedKnee: 1.4,
    armPitch: 0.9,
    armElbow: 0.8,
    doorTurn: 0.9,
    legSplay: 0.5,
    lean: 0.35,
    leadDone: 0.45,
    trailDone: 0.75,
    standDone: 1,
  },
  down: { tipTime: 0.55, rootLift: 0.12, armRoll: 0.5, armPitch: 0.2, legRoll: 0.18, knee: 0.2, headRoll: 0.3 },
});
