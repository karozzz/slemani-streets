import { DoubleSide, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  Fn,
  abs,
  attribute,
  clamp,
  cos,
  float,
  floor,
  max,
  mod,
  normalLocal,
  positionLocal,
  select,
  sin,
  step,
  vec3,
  vertexColor,
} from 'three/tsl';
import { LIMB_WEIGHT_SPAN } from '../factories/meshKit';
import { CAR_LIGHTS } from '../../content/timeOfDay';
import { TRAFFIC_LAMP_COLORS } from '../factories/createVehicleMesh';
import { NIGHT } from './nightUniforms';

type FloatNode = Node<'float'>;

function unpack(v: FloatNode): Node<'vec3'> {
  return vec3(floor(v.div(65536)), mod(floor(v.div(256)), 256), mod(v, 256)).div(255);
}

/**
 * Aim pose encoding in the `iParams.z` channel (no extra vertex buffer, ADR-024). Walking stores the amplitude
 * (0..9) as is. An aim pose stores a negative value `-(base + 10 * steps + amp)`: `base` is 1000 (right arm raised,
 * pistol) or 2000 (both arms raised, long gun), `steps` the aim blend weight in sixteenths (0..16) and `amp` the
 * gait amplitude (0..9, so it never carries into the steps digit). Float32 holds that comfortably: values stay
 * below 2200, a resolution of about 0.0002.
 */
const AIM_ONE_HAND = 1000;
const AIM_TWO_HANDS = 2000;
/**
 * Two more poses share the scheme: `HANDS_UP` (3000, both arms raised overhead: a bystander surrendering) and
 * `COLLAPSE` (4000, legs folded forward and arms limp: a body crumpling before it tips over). Their weight and amp
 * digits work exactly like the aim poses'. The largest value, about 4160, still resolves to 0.0005 in float32.
 */
const HANDS_UP = 3000;
const COLLAPSE = 4000;
/**
 * Three idle poses continue the scheme: `SIT` (5000: a person on a low stool, thighs level and shins hanging, hands on
 * the knees), `ANIMAL_SIT` (6000: a cat sitting up, hind legs folded forward) and `ANIMAL_LIE` (7000: a dog lying
 * down, legs folded under). The body lift and pitch of the pose come from the instance, not the shader. The largest
 * value, about 7170, still resolves to 0.0005 in float32.
 */
const SIT = 5000;
const ANIMAL_SIT = 6000;
const ANIMAL_LIE = 7000;
const AIM_STEPS = 16;
const AIM_STEP_UNIT = 10;
/**
 * Added to the remainder before dividing out the steps digit. GPU division is only accurate to a few ULP, so an exact
 * multiple of ten (any pose at amp 0, e.g. 160 at full weight) can come out as 15.999998 and floor to the wrong step,
 * leaving an amplitude of 10 (limbs flailing). The amp digit is at most 9, so half a unit can never carry.
 */
const STEP_BIAS = 0.5;
/** Boundaries between the pose bases (shader and `decodeGait` share them). */
const AIM_SPLIT = 1500;
const UP_SPLIT = 2500;
const COLLAPSE_SPLIT = 3500;
const SIT_SPLIT = 4500;
const ANIMAL_SIT_SPLIT = 5500;
const ANIMAL_LIE_SPLIT = 6500;
/** Seated person: thigh angle (rad, forward about the hip), arm angle (hands on the knees) and the knee height (m). */
export const SIT_THIGH = Math.PI / 2;
export const SIT_ARM = 0.8;
export const SIT_KNEE_Y = 0.46;
/** How far (m at scale 1) a seated person's body drops: hip height to knee height, so the thighs rest on the stool. */
export const SIT_DROP = 0.44;
/** Half height (m) of the band over which the shin blends into its fold about the knee (meshes need rings at its edges). */
export const SIT_KNEE_BAND = 0.07;
/** Heights (m) a leg mesh needs vertex rings at so the sit fold bends it at the knee instead of skewing the whole leg. */
export const SIT_KNEE_RINGS: readonly number[] = [SIT_KNEE_Y - SIT_KNEE_BAND, SIT_KNEE_Y, SIT_KNEE_Y + SIT_KNEE_BAND];
/**
 * Sitting animal (a cat): the whole body pitches up by `ANIMAL_SIT_PITCH` (the instance pitch channel), the front
 * legs turn back by the same amount so they stay upright and the hind legs fold forward. A lying animal (a dog)
 * folds its front legs out forward and its hind legs under it.
 */
export const ANIMAL_SIT_PITCH = 0.9;
export const ANIMAL_SIT_FRONT = -ANIMAL_SIT_PITCH;
export const ANIMAL_SIT_HIND = 0.75;
export const ANIMAL_LIE_FRONT = 1.45;
/**
 * Tail turn about its root (same sense as the arms): the sitting cat's pitch alone would hang the tail into the ground,
 * so it turns back against the pitch until it lies along the ground behind the haunches; a lying dog's tail rests low.
 */
export const ANIMAL_SIT_TAIL = -ANIMAL_SIT_PITCH + 0.55;
export const ANIMAL_LIE_TAIL = 0.7;
export const ANIMAL_LIE_HIND = 1.25;
/** Arm raise (rad) of the hands-up pose: nearly straight overhead, a little forward. */
export const HANDS_UP_ARM = Math.PI * 0.85;
/** Leg fold (rad, forward about the hip), arm hang (rad, a little behind the body) and dress-hem bulge of a collapse. */
export const COLLAPSE_LEG = 0.85;
export const COLLAPSE_ARM = -0.3;
export const COLLAPSE_HEM = 0.3;
/** Right-arm and left-arm raise (rad) at full aim weight: straight forward / a little lower to hold the gun. */
export const AIM_ARM_R = Math.PI / 2;
export const AIM_ARM_L = 1.38;
/** Inward yaw (rad) of the left arm about the shoulder in the two-hand pose, bringing the hand under the forend. */
export const AIM_YAW_L = 0.75;
/** Left shoulder x (m): the pivot of that yaw. */
const SHOULDER_L_X = -0.235;

/** Seconds the arms take to ease between the walk swing and the aim pose (callers advance the weight by dt / this). */
export const AIM_BLEND_SECONDS = 0.2;

export type GaitPose = 'none' | 'oneHand' | 'twoHands' | 'handsUp' | 'collapse' | 'sit' | 'animalSit' | 'animalLie';

const POSE_BASE: Record<Exclude<GaitPose, 'none'>, number> = {
  oneHand: AIM_ONE_HAND,
  twoHands: AIM_TWO_HANDS,
  handsUp: HANDS_UP,
  collapse: COLLAPSE,
  sit: SIT,
  animalSit: ANIMAL_SIT,
  animalLie: ANIMAL_LIE,
};

/**
 * Packs gait amplitude, pose and the pose blend weight (0 = walking limbs, 1 = fully in the pose; default 1) into
 * the `iParams.z` channel. `encodeGait(amp, 'none')` is exactly the clamped amplitude.
 */
export function encodeGait(amp: number, pose: GaitPose, weight = 1): number {
  const a = Math.max(0, Math.min(9, amp));
  if (pose === 'none') return a;
  const steps = Math.round(Math.max(0, Math.min(1, weight)) * AIM_STEPS);
  return -(POSE_BASE[pose] + steps * AIM_STEP_UNIT + a);
}

export interface DecodedGait {
  readonly pose: GaitPose;
  readonly amp: number;
  readonly weight: number;
}

/** CPU mirror of the shader's decode of the gait channel (float32 arithmetic, as on the GPU). */
export function decodeGait(z: number): DecodedGait {
  const f = Math.fround;
  const zz = f(z);
  if (zz > -0.5) return { pose: 'none', amp: zz, weight: 0 };
  const v = f(-zz);
  const pose: Exclude<GaitPose, 'none'> =
    v > ANIMAL_LIE_SPLIT
      ? 'animalLie'
      : v > ANIMAL_SIT_SPLIT
        ? 'animalSit'
        : v > SIT_SPLIT
          ? 'sit'
          : v > COLLAPSE_SPLIT
            ? 'collapse'
            : v > UP_SPLIT
              ? 'handsUp'
              : v > AIM_SPLIT
                ? 'twoHands'
                : 'oneHand';
  const rem = f(v - POSE_BASE[pose]);
  const steps = Math.floor(f(f(rem + STEP_BIAS) / AIM_STEP_UNIT));
  return { pose, amp: f(rem - steps * AIM_STEP_UNIT), weight: steps / AIM_STEPS };
}

/** Yaw (rad) the shader applies to a limb for a decoded gait: only the left arm in the two-hand pose turns inward. */
export function armYaw(g: DecodedGait, limb: number): number {
  return limb === 3 && g.pose === 'twoHands' ? AIM_YAW_L * g.weight : 0;
}

/**
 * Rotation (rad) about X at the shoulder that the shader applies to an arm limb for a decoded gait: the walking
 * swing blended towards the aim raise by the aim weight. `limb` is 3 (left arm) or 4 (right arm).
 */
export function armAngle(g: DecodedGait, limb: 3 | 4, swing: number): number {
  const walk = swing * (limb === 3 ? -0.45 : 0.45);
  let aim: number | null = null;
  if (g.pose === 'handsUp') aim = HANDS_UP_ARM;
  else if (g.pose === 'collapse') aim = COLLAPSE_ARM;
  else if (g.pose === 'sit') aim = SIT_ARM;
  else if (g.pose === 'animalSit') aim = ANIMAL_SIT_HIND;
  else if (g.pose === 'animalLie') aim = ANIMAL_LIE_HIND;
  else if (limb === 4) aim = g.pose === 'none' ? null : AIM_ARM_R;
  else if (g.pose === 'twoHands') aim = AIM_ARM_L;
  if (aim === null) return walk;
  return walk + (aim - walk) * g.weight;
}

/**
 * Rotation (rad) about X at the hip of leg limb 1 (left) or 2 (right), or at the waist of the dress hem (limb 5): the
 * walking swing, blended towards the folded-forward collapse (or the sit / animal poses) by the pose weight.
 */
export function legAngle(g: DecodedGait, limb: 1 | 2 | 5, swing: number): number {
  const walk = limb === 1 ? swing * LEG_SWING : limb === 2 ? swing * -LEG_SWING : swing * 0.08;
  let fold: number;
  if (g.pose === 'collapse') fold = limb === 5 ? COLLAPSE_HEM : COLLAPSE_LEG;
  else if (g.pose === 'sit') fold = limb === 5 ? walk : SIT_THIGH;
  else if (g.pose === 'animalSit') fold = ANIMAL_SIT_FRONT;
  else if (g.pose === 'animalLie') fold = ANIMAL_LIE_FRONT;
  else return walk;
  return walk + (fold - walk) * g.weight;
}

/** Rotation (rad) about X at the root of the tail (limb 6): the wag, eased towards the resting tail of a sitting or lying animal. */
export function tailAngle(g: DecodedGait, wag: number): number {
  if (g.pose === 'animalSit') return wag + (ANIMAL_SIT_TAIL - wag) * g.weight;
  if (g.pose === 'animalLie') return wag + (ANIMAL_LIE_TAIL - wag) * g.weight;
  return wag;
}

/**
 * Extra rotation (rad) about X at the knee that the shader applies, before the thigh's own turn, to a leg vertex at
 * height `y` of a seated person: the shin folds back so that, once the thigh is level, it hangs straight down. Zero
 * for every other pose and above the knee band.
 */
export function shinFold(g: DecodedGait, y: number): number {
  if (g.pose !== 'sit') return 0;
  const t = Math.max(0, Math.min(1, (SIT_KNEE_Y + SIT_KNEE_BAND - y) / (2 * SIT_KNEE_BAND)));
  return -SIT_THIGH * g.weight * t * t * (3 - 2 * t);
}

/** Leg swing (rad) about the hip per unit of gait amplitude; the shader and the gait maths below share it. */
export const LEG_SWING = 0.55;

/** Hip height (m) of an adult at scale 1: the leg length the swing rotates about. */
export const HIP_HEIGHT = 0.92;

/**
 * Gait amplitude for a ground speed (m/s): a longer swing the faster the walk, up to a run. A leg swing of
 * `LEG_SWING * amp` radians is 0.2 rad at a standstill-ish shuffle and grows 0.13 rad per m/s.
 */
export function gaitAmp(speed: number): number {
  return Math.max(0, Math.min(1.6, (0.2 + 0.13 * speed) / LEG_SWING));
}

/**
 * Metres the body travels per full gait cycle (two steps) so a planted foot does not slide: each step the foot
 * sweeps from +θ to −θ about a hip `hip` metres up, 2·hip·sin θ, with θ = `LEG_SWING * amp`.
 */
export function gaitStride(amp: number, hip: number): number {
  return 4 * hip * Math.sin(LEG_SWING * amp);
}

/** Pitch-channel values above this encode a roll about the model's forward axis instead (`encodeRoll`). */
const ROLL_BASE = 10;

/**
 * Packs a roll (radians, about the model's forward Z axis — an animal lying on its side) into the `iParams.w`
 * pitch channel: values above ROLL_BASE / 2 are rolls, everything else stays a pitch.
 */
export function encodeRoll(angle: number): number {
  return ROLL_BASE + angle;
}

/**
 * Crowd / traffic / animal material for `InstanceBatch` meshes. Per vertex: `part` (colour slot 0–7, 7 = vertex
 * colour) and `rig` = (limb, pivotY, pivotZ). Limbs swing about X through their pivot with the instance gait
 * (legs/arms opposite, dress hem sway, tail wag, head nod), then the instance scale, pitch, yaw and position apply.
 * A negative gait value raises the arms forward to aim, blended by the encoded weight (`encodeGait`).
 */
export function createCrowdMaterial(opts: {
  bob: boolean;
  /** Reshapes the model-space vertex before any animation (per-person build, hidden variant pieces). */
  shape?: (p: Node<'vec3'>) => Node<'vec3'>;
}): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
  material.name = 'crowd';
  // Procedural models are built without strict winding; render both sides.
  material.side = DoubleSide;

  const transform = attribute('iTransform', 'vec4');
  const params = attribute('iParams', 'vec4');
  const rig = attribute('rig', 'vec3');

  material.positionNode = Fn(() => {
    const local = opts.shape ? opts.shape(positionLocal) : positionLocal;
    const limb = rig.x;
    const aiming = params.z.lessThan(-0.5);
    const aimValue = params.z.negate();
    const isLie = aimValue.greaterThan(ANIMAL_LIE_SPLIT);
    const isASit = aimValue.greaterThan(ANIMAL_SIT_SPLIT).and(isLie.not());
    const isSit = aimValue.greaterThan(SIT_SPLIT).and(aimValue.lessThanEqual(ANIMAL_SIT_SPLIT));
    const isCollapse = aimValue.greaterThan(COLLAPSE_SPLIT).and(aimValue.lessThanEqual(SIT_SPLIT));
    const isUp = aimValue.greaterThan(UP_SPLIT).and(aimValue.lessThanEqual(COLLAPSE_SPLIT));
    const twoHands = aimValue.greaterThan(AIM_SPLIT).and(aimValue.lessThanEqual(UP_SPLIT));
    const base = select(
      isLie,
      float(ANIMAL_LIE),
      select(
        isASit,
        float(ANIMAL_SIT),
        select(
          isSit,
          float(SIT),
          select(
            isCollapse,
            float(COLLAPSE),
            select(isUp, float(HANDS_UP), select(twoHands, float(AIM_TWO_HANDS), float(AIM_ONE_HAND))),
          ),
        ),
      ),
    );
    const rem = select(aiming, aimValue.sub(base), float(0));
    const steps = floor(rem.add(STEP_BIAS).div(AIM_STEP_UNIT));
    const aimWeight = select(aiming, steps.div(AIM_STEPS), float(0));
    const amp = select(aiming, rem.sub(steps.mul(AIM_STEP_UNIT)), params.z);
    const swing = sin(params.y).mul(amp);
    const walkAngle = select(
      limb.lessThan(0.5),
      float(0),
      select(
        limb.lessThan(1.5),
        swing.mul(LEG_SWING),
        select(
          limb.lessThan(2.5),
          swing.mul(-LEG_SWING),
          select(
            limb.lessThan(3.5),
            swing.mul(-0.45),
            select(
              limb.lessThan(4.5),
              swing.mul(0.45),
              select(
                limb.lessThan(5.5),
                swing.mul(0.08),
                select(limb.lessThan(6.5), sin(params.y.mul(2)).mul(0.45), sin(params.y.mul(2)).mul(0.03)),
              ),
            ),
          ),
        ),
      ),
    );
    // Poses: aiming raises the right arm (and the left for two-handed guns); hands-up raises both; a collapse folds
    // the legs and hem forward and lets the arms hang. The target is blended in by the pose weight so limbs ease.
    const isArmR = limb.greaterThan(3.5).and(limb.lessThan(4.5));
    const isArmL = limb.greaterThan(2.5).and(limb.lessThan(3.5));
    const isLeg = limb.greaterThan(0.5).and(limb.lessThan(2.5));
    const isHem = limb.greaterThan(4.5).and(limb.lessThan(5.5));
    const armTarget = select(
      isLie,
      float(ANIMAL_LIE_HIND),
      select(
        isASit,
        float(ANIMAL_SIT_HIND),
        select(
          isSit,
          float(SIT_ARM),
          select(
            isCollapse,
            float(COLLAPSE_ARM),
            select(
              isUp,
              float(HANDS_UP_ARM),
              select(isArmR, float(AIM_ARM_R), select(twoHands, float(AIM_ARM_L), walkAngle)),
            ),
          ),
        ),
      ),
    );
    const legTarget = select(
      isLie,
      float(ANIMAL_LIE_FRONT),
      select(
        isASit,
        float(ANIMAL_SIT_FRONT),
        select(
          isSit,
          select(isHem, walkAngle, float(SIT_THIGH)),
          select(isCollapse, select(isHem, float(COLLAPSE_HEM), float(COLLAPSE_LEG)), walkAngle),
        ),
      ),
    );
    const isTail = limb.greaterThan(5.5).and(limb.lessThan(6.5));
    const tailTarget = select(isLie, float(ANIMAL_LIE_TAIL), select(isASit, float(ANIMAL_SIT_TAIL), walkAngle));
    const aimAngle = select(
      isArmR.or(isArmL),
      armTarget,
      select(isLeg.or(isHem), legTarget, select(isTail, tailTarget, walkAngle)),
    );
    // A fractional limb code bends that vertex only part of the way (a trouser seat, a skirt's waist: limbCode).
    const limbW = float(1).sub(limb.sub(floor(limb.add(0.5))).div(LIMB_WEIGHT_SPAN));
    const angle = walkAngle.add(aimAngle.sub(walkAngle).mul(aimWeight)).mul(limbW);
    // A seated person's shins fold about the knee first (smoothly across a band), then the whole leg turns at the hip.
    const kneeT = clamp(
      float(SIT_KNEE_Y + SIT_KNEE_BAND)
        .sub(local.y)
        .div(2 * SIT_KNEE_BAND),
      float(0),
      float(1),
    );
    const kneeMask = kneeT.mul(kneeT).mul(float(3).sub(kneeT.mul(2)));
    const shin = select(isSit.and(isLeg), kneeMask.mul(aimWeight).mul(-SIT_THIGH), float(0));
    const cs = cos(shin);
    const ss = sin(shin);
    const kdy = local.y.sub(SIT_KNEE_Y);
    const kdz = local.z.sub(rig.z);
    const py = float(SIT_KNEE_Y).add(kdy.mul(cs)).sub(kdz.mul(ss));
    const pz = rig.z.add(kdy.mul(ss)).add(kdz.mul(cs));
    const ca = cos(angle);
    const sa = sin(angle);
    const dy = py.sub(rig.y);
    const dz = pz.sub(rig.z);
    const raised = vec3(local.x, rig.y.add(dy.mul(ca)).sub(dz.mul(sa)), rig.z.add(dy.mul(sa)).add(dz.mul(ca)));
    const total = angle.add(shin);
    const ct = cos(total);
    const st = sin(total);
    const nRaised = vec3(
      normalLocal.x,
      normalLocal.y.mul(ct).sub(normalLocal.z.mul(st)),
      normalLocal.y.mul(st).add(normalLocal.z.mul(ct)),
    );
    // Two-hand pose: the left arm also turns inward about the shoulder so the support hand meets the forend.
    const yaw = select(isArmL.and(twoHands), float(AIM_YAW_L).mul(aimWeight).mul(limbW), float(0));
    const cyw = cos(yaw);
    const syw = sin(yaw);
    const dx = raised.x.sub(SHOULDER_L_X);
    const animated = vec3(
      dx.mul(cyw).sub(raised.z.mul(syw)).add(SHOULDER_L_X),
      raised.y,
      dx.mul(syw).add(raised.z.mul(cyw)),
    );
    const n0 = vec3(nRaised.x.mul(cyw).sub(nRaised.z.mul(syw)), nRaised.y, nRaised.x.mul(syw).add(nRaised.z.mul(cyw)));

    // Scale, then pitch (about X), then yaw (about Y).
    const bob = opts.bob ? abs(sin(params.y)).mul(amp).mul(0.03) : float(0);
    const scaled = animated.mul(params.x).add(vec3(0, bob, 0));
    // A pitch-channel value above ROLL_BASE / 2 is a roll about Z (encodeRoll), applied before the pitch.
    const isRoll = params.w.greaterThan(ROLL_BASE / 2);
    const rollAngle = select(isRoll, params.w.sub(ROLL_BASE), float(0));
    const pitchAngle = select(isRoll, float(0), params.w);
    const cr = cos(rollAngle);
    const sr = sin(rollAngle);
    const rolled = vec3(scaled.x.mul(cr).sub(scaled.y.mul(sr)), scaled.x.mul(sr).add(scaled.y.mul(cr)), scaled.z);
    const nr = vec3(n0.x.mul(cr).sub(n0.y.mul(sr)), n0.x.mul(sr).add(n0.y.mul(cr)), n0.z);
    const cp = cos(pitchAngle);
    const sp = sin(pitchAngle);
    const pitched = vec3(rolled.x, rolled.y.mul(cp).sub(rolled.z.mul(sp)), rolled.y.mul(sp).add(rolled.z.mul(cp)));
    const n1 = vec3(nr.x, nr.y.mul(cp).sub(nr.z.mul(sp)), nr.y.mul(sp).add(nr.z.mul(cp)));
    const cy = cos(transform.w);
    const sy = sin(transform.w);
    const rotated = vec3(
      pitched.x.mul(cy).add(pitched.z.mul(sy)),
      pitched.y,
      pitched.x.mul(sy).negate().add(pitched.z.mul(cy)),
    );
    normalLocal.assign(vec3(n1.x.mul(cy).add(n1.z.mul(sy)), n1.y, n1.x.mul(sy).negate().add(n1.z.mul(cy))));
    return rotated.add(transform.xyz);
  })();

  const part = attribute('part', 'float');
  const colA = attribute('iColA', 'vec4');
  const colB = attribute('iColB', 'vec4');
  const pick = (i: number, v: FloatNode, rest: Node<'vec3'>): Node<'vec3'> =>
    select(part.lessThan(i + 0.5), unpack(v), rest);
  material.colorNode = pick(
    0,
    colA.x,
    pick(
      1,
      colA.y,
      pick(2, colA.z, pick(3, colA.w, pick(4, colB.x, pick(5, colB.y, pick(6, colB.z, vertexColor().rgb))))),
    ),
  );
  return material;
}

/**
 * Night glow on the traffic shells' head and tail lamp faces, found by their fixed vertex colour (part 7), so every
 * traffic and patrol car lights up from the one shared uniform with no material swap or recompile. Braking cars
 * light their tail lamps at any hour.
 */
export function trafficLampGlow(): Node<'vec3'> {
  const c = vertexColor().rgb;
  const fixedColour = step(6.5, attribute('part', 'float'));
  const near = (rgb: readonly [number, number, number]): Node<'float'> => {
    const d = abs(c.sub(vec3(...rgb)));
    return step(max(d.x, max(d.y, d.z)), CAR_LIGHTS.colorTolerance);
  };
  const night = near(TRAFFIC_LAMP_COLORS.head)
    .mul(CAR_LIGHTS.trafficHead)
    .add(near(TRAFFIC_LAMP_COLORS.tail).mul(CAR_LIGHTS.trafficTail))
    .mul(NIGHT.lamps);
  // Cars store their brake flag (0/1) in the last instance colour channel (`InstanceBatch.setFlag`).
  const brake = near(TRAFFIC_LAMP_COLORS.tail).mul(attribute('iColB', 'vec4').w).mul(CAR_LIGHTS.trafficBrake);
  return c.mul(night.add(brake).mul(fixedColour));
}
