import type { BufferGeometry } from 'three/webgpu';
import { Limb, MeshKit, Part, type Style, type Vec3 } from './meshKit';

export type AnimalId = 'cat' | 'dog';
export const ANIMAL_IDS: readonly AnimalId[] = ['cat', 'dog'];

const DARK: Vec3 = [0.04, 0.04, 0.04];
const coat: Style = { part: Part.top };
const pale: Style = { part: Part.accent };

/**
 * Body lift (m at scale 1, negative lowers it) that puts a resting animal on the ground: a sitting cat (after the
 * pose pitch) and a lying dog. Checked against the pose maths in the geometry tests.
 */
export const ANIMAL_REST_LIFT: Record<AnimalId, number> = { cat: 0.072, dog: -0.199 };

/** Which idle pose each animal takes when it stands still for a while. */
export const ANIMAL_IDLE_POSE: Record<AnimalId, 'animalSit' | 'animalLie'> = { cat: 'animalSit', dog: 'animalLie' };

function limbStyle(base: Style, limb: number, py: number, pz: number): Style {
  return { ...base, limb, pivot: [py, pz] };
}

/** Rounded paw. */
function paw(k: MeshKit, x: number, z: number, r: number, s: Style): void {
  k.ellipsoid([x, 0.022, z - r * 0.35], r, 0.024, r * 1.4, 3, 6, s);
}

/** Tapered tube chain through points with the radii given for each point. */
function chain(k: MeshKit, pts: readonly Vec3[], radii: readonly number[], sides: number, s: Style): void {
  for (let i = 1; i < pts.length; i++) {
    k.tube(
      pts[i - 1] as Vec3,
      pts[i] as Vec3,
      radii[i - 1] as number,
      radii[i] as number,
      sides,
      s,
      i === 1 || i === pts.length - 1,
    );
  }
}

function buildCat(): MeshKit {
  const k = new MeshKit();
  const y = 0.22;
  // Slim body with defined haunches and a deeper chest.
  k.ellipsoid([0, y, 0], 0.056, 0.06, 0.17, 5, 10, coat);
  k.ellipsoid([0, y + 0.006, -0.09], 0.06, 0.068, 0.08, 4, 9, coat);
  for (const x of [-0.042, 0.042]) k.ellipsoid([x, y - 0.014, 0.105], 0.04, 0.064, 0.078, 4, 8, coat);
  k.ellipsoid([0, y - 0.012, 0.15], 0.054, 0.056, 0.06, 4, 8, coat);
  k.ellipsoid([0, y - 0.04, -0.04], 0.044, 0.04, 0.12, 3, 8, pale);
  k.ellipsoid([0, y + 0.05, -0.15], 0.036, 0.052, 0.045, 3, 7, coat);
  // Head: round skull with cheeks, small muzzle, nose, eyes and triangular ears.
  const pivot: [number, number] = [y + 0.04, -0.16];
  const head: Style = { ...coat, limb: Limb.head, pivot };
  const hy = 0.31;
  const hz = -0.2;
  k.ellipsoid([0, hy, hz], 0.058, 0.054, 0.056, 5, 9, head);
  for (const x of [-0.03, 0.03]) k.ellipsoid([x, hy - 0.016, hz - 0.02], 0.03, 0.026, 0.03, 3, 6, head);
  k.ellipsoid([0, hy - 0.022, hz - 0.052], 0.02, 0.016, 0.02, 3, 6, { ...head, part: Part.accent });
  k.ellipsoid([0, hy - 0.012, hz - 0.07], 0.007, 0.006, 0.005, 3, 5, { ...head, part: Part.fixed, color: DARK });
  for (const x of [-0.026, 0.026]) {
    k.box(x, hz - 0.052, hy + 0.012, hy + 0.024, 0.008, 0.004, { ...head, part: Part.fixed, color: DARK });
    k.frustum(x * 1.35, hz + 0.01, hy + 0.04, hy + 0.1, 0.03, 0.002, 3, head, false, 1, 0.5);
  }
  // Legs: slim front legs; hind legs with a hock. Front 1/2, hind 3/4 (pivot at the top of each leg).
  const top = 0.18;
  for (const side of [-1, 1]) {
    const f = limbStyle(coat, side < 0 ? Limb.legL : Limb.legR, top, -0.1);
    const x = side * 0.032;
    chain(
      k,
      [
        [x, top, -0.1],
        [x, 0.09, -0.102],
        [x, 0.03, -0.105],
      ],
      [0.024, 0.017, 0.014],
      5,
      f,
    );
    paw(k, x, -0.105, 0.02, { ...f, part: Part.accent });
    const h = limbStyle(coat, side < 0 ? Limb.armL : Limb.armR, top, 0.11);
    const hx = side * 0.042;
    chain(
      k,
      [
        [hx, top, 0.11],
        [hx, 0.1, 0.085],
        [hx, 0.04, 0.12],
      ],
      [0.032, 0.018, 0.013],
      5,
      h,
    );
    paw(k, hx, 0.115, 0.02, { ...h, part: Part.accent });
  }
  // Long curved tail: back and out, then curling up with a tip that bends forward.
  const tail: Style = { ...coat, limb: Limb.tail, pivot: [y + 0.02, 0.16] };
  chain(
    k,
    [
      [0, y + 0.02, 0.16],
      [0, y + 0.01, 0.25],
      [0, y + 0.04, 0.33],
      [0, y + 0.12, 0.38],
      [0, y + 0.19, 0.38],
      [0, y + 0.25, 0.35],
    ],
    [0.02, 0.018, 0.016, 0.014, 0.013, 0.01],
    5,
    tail,
  );
  return k;
}

function buildDog(): MeshKit {
  const k = new MeshKit();
  const y = 0.47;
  // Deep chest, tucked waist, solid hips.
  k.ellipsoid([0, y + 0.01, -0.14], 0.105, 0.135, 0.17, 5, 10, coat);
  k.ellipsoid([0, y - 0.012, 0.06], 0.08, 0.09, 0.14, 4, 9, coat);
  k.ellipsoid([0, y + 0.005, 0.2], 0.095, 0.105, 0.12, 4, 9, coat);
  k.ellipsoid([0, y - 0.06, -0.1], 0.082, 0.085, 0.16, 3, 8, pale);
  // Neck, head, snout, nose, eyes, floppy ears.
  k.tube([0, 0.54, -0.24], [0, 0.63, -0.34], 0.08, 0.06, 8, coat, false);
  const head: Style = { ...coat, limb: Limb.head, pivot: [0.6, -0.3] };
  const hy = 0.64;
  const hz = -0.38;
  k.ellipsoid([0, hy, hz], 0.07, 0.068, 0.078, 5, 9, head);
  k.ellipsoid([0, hy - 0.025, hz - 0.085], 0.04, 0.036, 0.075, 4, 8, { ...head, part: Part.accent });
  k.ellipsoid([0, hy - 0.01, hz - 0.16], 0.02, 0.016, 0.016, 3, 6, { ...head, part: Part.fixed, color: DARK });
  for (const side of [-1, 1]) {
    k.box(side * 0.04, hz - 0.05, hy + 0.012, hy + 0.026, 0.009, 0.004, { ...head, part: Part.fixed, color: DARK });
    k.ellipsoid([side * 0.07, hy - 0.01, hz + 0.02], 0.014, 0.055, 0.036, 3, 7, head);
  }
  // Legs with elbow, wrist, stifle and hock suggested; socks on the paws.
  const top = 0.35;
  for (const side of [-1, 1]) {
    const f = limbStyle(coat, side < 0 ? Limb.legL : Limb.legR, top, -0.2);
    const x = side * 0.07;
    chain(
      k,
      [
        [x, top, -0.2],
        [x, 0.2, -0.19],
        [x, 0.07, -0.2],
      ],
      [0.046, 0.036, 0.025],
      6,
      f,
    );
    paw(k, x, -0.205, 0.03, { ...f, part: Part.accent });
    const h = limbStyle(coat, side < 0 ? Limb.armL : Limb.armR, top, 0.2);
    const hx = side * 0.075;
    chain(
      k,
      [
        [hx, top + 0.01, 0.2],
        [hx, 0.24, 0.16],
        [hx, 0.12, 0.235],
        [hx, 0.045, 0.22],
      ],
      [0.06, 0.04, 0.026, 0.022],
      6,
      h,
    );
    paw(k, hx, 0.225, 0.03, { ...h, part: Part.accent });
  }
  // Tail: thick root, curving up and back.
  const tail: Style = { ...coat, limb: Limb.tail, pivot: [0.55, 0.3] };
  chain(
    k,
    [
      [0, 0.55, 0.29],
      [0, 0.59, 0.38],
      [0, 0.66, 0.44],
      [0, 0.72, 0.45],
    ],
    [0.03, 0.026, 0.02, 0.012],
    6,
    tail,
  );
  return k;
}

/** Low-poly quadruped facing −Z: legs swing (limbs 1–4), the tail wags (limb 6). */
export function createAnimalGeometry(kind: AnimalId): BufferGeometry {
  return (kind === 'cat' ? buildCat() : buildDog()).build();
}
