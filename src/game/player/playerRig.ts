import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  MeshStandardNodeMaterial,
  Skeleton,
  SkinnedMesh,
} from 'three/webgpu';
import { BODY_SHAPES, bodySexOf, type OutfitId } from '../../content/pedestrians';
import { disposeObject } from '../../engine/render/disposeObject';
import { createPedestrianGeometry, type LookOverrides } from '../factories/createPedestrianGeometry';
import { Limb, limbWeight } from '../factories/meshKit';
import { NO_LEG_LIMIT, POSE_BONE_NAMES, type FootPose, type LegLimit, type PoseBoneName } from './footAnimator';

/** Floats per soup vertex: position (3), normal (3), colour (3), part, limb, pivot y, pivot z. */
export const SOUP_STRIDE = 13;
const POS = 0;
const NRM = 3;
const COL = 6;
const PART = 9;
const LIMB = 10;

/** A non-indexed triangle list (three consecutive vertices per triangle), `SOUP_STRIDE` floats each. */
export interface TriangleSoup {
  readonly data: Float64Array;
}

/** Horizontal cut heights per limb id: knee, elbow and torso bands where bending needs geometry. */
export const SLICE_PLANES: Readonly<Record<number, readonly number[]>> = {
  [Limb.body]: [1.0, 1.1, 1.2, 1.32],
  [Limb.legL]: [0.45, 0.5, 0.55],
  [Limb.legR]: [0.45, 0.5, 0.55],
  [Limb.armL]: [1.1, 1.14, 1.18],
  [Limb.armR]: [1.1, 1.14, 1.18],
};

/** Rest heights (m) of the joints, shared by the skin weights and the bone positions. */
export const JOINTS = {
  hip: 0.92,
  spine: 1.08,
  chest: 1.28,
  neck: 1.52,
  hem: 0.95,
  shoulder: 1.43,
  elbow: 1.14,
  hand: 0.86,
  knee: 0.5,
  ankle: 0.08,
} as const;

const EPS = 1e-6;
const FOOT_TOP = 0.1;
const HAND_TOP = 0.9;
const KNEE_BAND = 0.05;
const ELBOW_BAND = 0.04;
const NECK_FROM = 1.47;
/** Head-limb parts (hair, hijab drape) blend from the head at this height to the chest at `HEAD_DRAPE_TO`. */
const HEAD_DRAPE_FROM = 1.5;
const HEAD_DRAPE_TO = 1.38;
const NECK_SPAN = 0.05;
const HEM_BLEND = 0.25;
const TORSO_KNOTS_Y = [1.0, 1.1, 1.2, 1.32] as const;
const TORSO_KNOTS_U = [0, 0.75, 1.25, 2] as const;

type Vertex = number[];

/** Reads an indexed or non-indexed pedestrian geometry into a triangle soup. */
export function soupFromGeometry(g: BufferGeometry): TriangleSoup {
  const pos = g.getAttribute('position');
  const nrm = g.getAttribute('normal');
  const col = g.getAttribute('color');
  const part = g.getAttribute('part');
  const rig = g.getAttribute('rig');
  const index = g.getIndex();
  const count = index ? index.count : pos.count;
  const data = new Float64Array(count * SOUP_STRIDE);
  for (let i = 0; i < count; i++) {
    const v = index ? index.getX(i) : i;
    const o = i * SOUP_STRIDE;
    data[o] = pos.getX(v);
    data[o + 1] = pos.getY(v);
    data[o + 2] = pos.getZ(v);
    data[o + 3] = nrm.getX(v);
    data[o + 4] = nrm.getY(v);
    data[o + 5] = nrm.getZ(v);
    data[o + 6] = col.getX(v);
    data[o + 7] = col.getY(v);
    data[o + 8] = col.getZ(v);
    data[o + 9] = part.getX(v);
    data[o + 10] = rig.getX(v);
    data[o + 11] = rig.getY(v);
    data[o + 12] = rig.getZ(v);
  }
  return { data };
}

const at = (a: ArrayLike<number>, i: number): number => a[i] ?? 0;

type Tri = [Vertex, Vertex, Vertex];

function lerpVertex(p: Vertex, q: Vertex, k: number, y: number): Vertex {
  const m = p.slice();
  for (let i = 0; i < 9; i++) m[i] = at(p, i) + (at(q, i) - at(p, i)) * k;
  m[1] = y;
  const len = Math.hypot(at(m, NRM), at(m, NRM + 1), at(m, NRM + 2));
  if (len > 1e-9) {
    for (let i = 0; i < 3; i++) m[NRM + i] = at(m, NRM + i) / len;
  }
  return m;
}

function fan(poly: Vertex[], out: Tri[]): void {
  const first = poly[0];
  if (!first) return;
  for (let j = 1; j + 1 < poly.length; j++) {
    const b = poly[j];
    const c = poly[j + 1];
    if (b && c) out.push([first, b, c]);
  }
}

/** Splits one triangle at the plane y = h; a triangle that does not cross it passes through unchanged. */
function splitAt(tri: Tri, h: number, out: Tri[]): void {
  let above = false;
  let below = false;
  for (const v of tri) {
    const d = at(v, 1) - h;
    if (d > EPS) above = true;
    else if (d < -EPS) below = true;
  }
  if (!(above && below)) {
    out.push(tri);
    return;
  }
  const up: Vertex[] = [];
  const lo: Vertex[] = [];
  const [a, b, c] = tri;
  const edges: Array<[Vertex, Vertex]> = [
    [a, b],
    [b, c],
    [c, a],
  ];
  for (const [p, q] of edges) {
    const dp = at(p, 1) - h;
    const dq = at(q, 1) - h;
    if (dp >= -EPS) up.push(p);
    if (dp <= EPS) lo.push(p);
    if ((dp > EPS && dq < -EPS) || (dp < -EPS && dq > EPS)) {
      const m = lerpVertex(p, q, dp / (dp - dq), h);
      up.push(m);
      lo.push(m);
    }
  }
  fan(up, out);
  fan(lo, out);
}

/**
 * Cuts every triangle of a limb along that limb's horizontal planes so no triangle straddles one. Positions,
 * normals and colours are interpolated along the cut edges; part, limb and pivot are constant per primitive and
 * copied. Winding and total surface area are preserved.
 */
export function sliceSoup(
  soup: TriangleSoup,
  planes: Readonly<Record<number, readonly number[]>> = SLICE_PLANES,
): TriangleSoup {
  const src = soup.data;
  const count = src.length / SOUP_STRIDE;
  const tris: Tri[] = [];
  const vertexAt = (i: number): Vertex => Array.from(src.subarray(i * SOUP_STRIDE, (i + 1) * SOUP_STRIDE));
  for (let t = 0; t < count; t += 3) {
    const tri: Tri = [vertexAt(t), vertexAt(t + 1), vertexAt(t + 2)];
    let list: Tri[] = [tri];
    const cuts = planes[Math.round(at(tri[0], LIMB))] ?? [];
    for (const h of cuts) {
      const next: Tri[] = [];
      for (const piece of list) splitAt(piece, h, next);
      list = next;
    }
    for (const piece of list) tris.push(piece);
  }
  const data = new Float64Array(tris.length * 3 * SOUP_STRIDE);
  let o = 0;
  for (const tri of tris) {
    for (const v of tri) {
      data.set(v, o);
      o += SOUP_STRIDE;
    }
  }
  return { data };
}

/** Writes the packed colour slots into the soup's colour channel; part 7 keeps the vertex colour. */
export function bakeColors(soup: TriangleSoup, slots: readonly number[]): void {
  const d = soup.data;
  for (let o = 0; o < d.length; o += SOUP_STRIDE) {
    const part = Math.round(at(d, o + PART));
    if (part >= 7) continue;
    const v = slots[part] ?? 0;
    d[o + COL] = Math.floor(v / 65536) / 255;
    d[o + COL + 1] = (Math.floor(v / 256) % 256) / 255;
    d[o + COL + 2] = (v % 256) / 255;
  }
}

export const BONE_INDEX = Object.fromEntries(POSE_BONE_NAMES.map((n, i) => [n, i])) as Record<PoseBoneName, number>;

export interface VertexSkin {
  boneA: number;
  weightA: number;
  boneB: number;
  weightB: number;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/**
 * Two-bone skin weights for a vertex of `limb` at height `y`; `hemTop` is the top of the skirt hem. `weight` below 1
 * (a trouser seat, a skirt's waist: meshKit `limbCode`) shares a hip-high leg vertex with the pelvis and a hem vertex
 * with the pelvis by that much.
 */
export function skinFor(limb: number, y: number, hemTop: number, out: VertexSkin, weight = 1): VertexSkin {
  const set = (a: PoseBoneName, wa: number, b: PoseBoneName): VertexSkin => {
    out.boneA = BONE_INDEX[a];
    out.weightA = wa;
    out.boneB = BONE_INDEX[b];
    out.weightB = 1 - wa;
    return out;
  };
  switch (limb) {
    case Limb.legL:
    case Limb.legR: {
      const s = limb === Limb.legL ? 'L' : 'R';
      const thigh = `thigh${s}` as const;
      const shin = `shin${s}` as const;
      if (y < FOOT_TOP) return set(`foot${s}` as const, 1, shin);
      if (weight < 1 && y > JOINTS.knee + KNEE_BAND) return set(thigh, weight, 'pelvis');
      return set(thigh, clamp01((y - (JOINTS.knee - KNEE_BAND)) / (2 * KNEE_BAND)), shin);
    }
    case Limb.armL:
    case Limb.armR: {
      const s = limb === Limb.armL ? 'L' : 'R';
      if (y < HAND_TOP) return set(`hand${s}` as const, 1, `forearm${s}` as const);
      return set(
        `upperArm${s}` as const,
        clamp01((y - (JOINTS.elbow - ELBOW_BAND)) / (2 * ELBOW_BAND)),
        `forearm${s}` as const,
      );
    }
    case Limb.head:
      // Long hair and the hijab drape below the neck follow the chest, so they don't swing off the back or sink into
      // the torso when the head turns or nods.
      if (y < HEAD_DRAPE_FROM)
        return set('head', clamp01((y - HEAD_DRAPE_TO) / (HEAD_DRAPE_FROM - HEAD_DRAPE_TO)), 'chest');
      return set('head', 1, 'chest');
    case Limb.hem:
      return set('hem', Math.min(weight, clamp01((hemTop - y) / HEM_BLEND)), 'pelvis');
    case Limb.body: {
      if (y >= NECK_FROM) return set('head', clamp01((y - NECK_FROM) / NECK_SPAN), 'chest');
      if (y <= at(TORSO_KNOTS_Y, 0)) return set('pelvis', 1, 'spine');
      if (y >= at(TORSO_KNOTS_Y, 3)) return set('chest', 1, 'spine');
      let u = 0;
      for (let i = 0; i < 3; i++) {
        const y0 = at(TORSO_KNOTS_Y, i);
        const y1 = at(TORSO_KNOTS_Y, i + 1);
        if (y <= y1) {
          const u0 = at(TORSO_KNOTS_U, i);
          u = u0 + ((y - y0) / (y1 - y0)) * (at(TORSO_KNOTS_U, i + 1) - u0);
          break;
        }
      }
      return u < 1 ? set('spine', u, 'pelvis') : set('chest', u - 1, 'spine');
    }
    default:
      return set('pelvis', 1, 'spine');
  }
}

/** Mean X of a limb's vertices (the bone's lateral position), or `fallback` when it has none. */
export function limbCentreX(soup: TriangleSoup, limb: number, fallback: number): number {
  const d = soup.data;
  let sum = 0;
  let n = 0;
  for (let o = 0; o < d.length; o += SOUP_STRIDE) {
    if (Math.round(at(d, o + LIMB)) !== limb) continue;
    sum += at(d, o + POS);
    n++;
  }
  return n > 0 ? sum / n : fallback;
}

function hemTopOf(soup: TriangleSoup): number {
  const d = soup.data;
  let top = 0;
  for (let o = 0; o < d.length; o += SOUP_STRIDE) {
    if (Math.round(at(d, o + LIMB)) === Limb.hem) top = Math.max(top, at(d, o + POS + 1));
  }
  return top > 0 ? top : 0.55;
}

/** The shared material of the player's skinned body (vertex colours carry the baked outfit colours). */
export function createPlayerMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0, vertexColors: true, side: DoubleSide });
  material.name = 'player';
  return material;
}

export interface PlayerRig {
  readonly mesh: SkinnedMesh;
  readonly bones: Record<PoseBoneName, Bone>;
  /** Distance between the shoulder joints (m): narrower for the woman's body. */
  readonly shoulderGap: number;
  /** Most thigh swing and swing-phase knee flex (rad) the gait may use: an ankle-length hem hides only a short step. */
  readonly legLimit: LegLimit;
  /** Distance between the hip joints (m); the legs hang straight down from them in the bind pose. */
  readonly hipGap: number;
  dispose(): void;
}

/** The skeleton's hierarchy, shared by the procedural body and the realistic models (ADR-045). */
export const BONE_PARENTS: Readonly<Record<PoseBoneName, PoseBoneName | null>> = {
  root: null,
  pelvis: 'root',
  spine: 'pelvis',
  chest: 'spine',
  head: 'chest',
  hem: 'pelvis',
  upperArmL: 'chest',
  forearmL: 'upperArmL',
  handL: 'forearmL',
  upperArmR: 'chest',
  forearmR: 'upperArmR',
  handR: 'forearmR',
  thighL: 'pelvis',
  shinL: 'thighL',
  footL: 'shinL',
  thighR: 'pelvis',
  shinR: 'thighR',
  footR: 'shinR',
};

interface RestJoint {
  readonly parent: PoseBoneName | null;
  readonly x: number;
  readonly y: number;
}

function restJoints(legL: number, legR: number, armL: number, armR: number): Record<PoseBoneName, RestJoint> {
  const j = JOINTS;
  const at = (x: number, y: number) => ({ x, y });
  const pos: Record<PoseBoneName, { x: number; y: number }> = {
    root: at(0, 0),
    pelvis: at(0, j.hip),
    spine: at(0, j.spine),
    chest: at(0, j.chest),
    head: at(0, j.neck),
    hem: at(0, j.hem),
    upperArmL: at(armL, j.shoulder),
    forearmL: at(armL, j.elbow),
    handL: at(armL, j.hand),
    upperArmR: at(armR, j.shoulder),
    forearmR: at(armR, j.elbow),
    handR: at(armR, j.hand),
    thighL: at(legL, j.hip),
    shinL: at(legL, j.knee),
    footL: at(legL, j.ankle),
    thighR: at(legR, j.hip),
    shinR: at(legR, j.knee),
    footR: at(legR, j.ankle),
  };
  const out = {} as Record<PoseBoneName, RestJoint>;
  for (const name of POSE_BONE_NAMES) out[name] = { parent: BONE_PARENTS[name], ...pos[name] };
  return out;
}

/** Builds the skinned player body for an outfit: sliced geometry, baked colours, skeleton and bind pose. */
export function buildPlayerRig(
  outfit: OutfitId,
  look: LookOverrides,
  colors: readonly number[],
  material: MeshStandardNodeMaterial,
): PlayerRig {
  const source = createPedestrianGeometry(outfit, look, { bags: false });
  const raw = soupFromGeometry(source);
  source.dispose();
  const shape = BODY_SHAPES[bodySexOf(outfit)];
  const joints = restJoints(
    limbCentreX(raw, Limb.legL, -shape.legX),
    limbCentreX(raw, Limb.legR, shape.legX),
    limbCentreX(raw, Limb.armL, -shape.armX),
    limbCentreX(raw, Limb.armR, shape.armX),
  );
  const soup = sliceSoup(raw);
  bakeColors(soup, colors);
  const hemTop = hemTopOf(soup);

  const n = soup.data.length / SOUP_STRIDE;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const color = new Float32Array(n * 3);
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  const skin: VertexSkin = { boneA: 0, weightA: 0, boneB: 0, weightB: 0 };
  const d = soup.data;
  for (let i = 0; i < n; i++) {
    const o = i * SOUP_STRIDE;
    for (let c = 0; c < 3; c++) {
      position[i * 3 + c] = at(d, o + POS + c);
      normal[i * 3 + c] = at(d, o + NRM + c);
      color[i * 3 + c] = at(d, o + COL + c);
    }
    const code = at(d, o + LIMB);
    skinFor(Math.round(code), at(d, o + POS + 1), hemTop, skin, limbWeight(code));
    skinIndex[i * 4] = skin.boneA;
    skinIndex[i * 4 + 1] = skin.boneB;
    skinWeight[i * 4] = skin.weightA;
    skinWeight[i * 4 + 1] = skin.weightB;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('color', new BufferAttribute(color, 3));
  geometry.setAttribute('skinIndex', new BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(skinWeight, 4));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();

  const bones = {} as Record<PoseBoneName, Bone>;
  const list: Bone[] = [];
  for (const name of POSE_BONE_NAMES) {
    const joint = joints[name];
    const bone = new Bone();
    bone.name = name;
    bone.rotation.order = 'YXZ';
    const parent = joint.parent ? joints[joint.parent] : null;
    bone.position.set(joint.x - (parent?.x ?? 0), joint.y - (parent?.y ?? 0), 0);
    bones[name] = bone;
    list.push(bone);
  }
  for (const name of POSE_BONE_NAMES) {
    const parent = joints[name].parent;
    if (parent) bones[parent].add(bones[name]);
  }

  const mesh = new SkinnedMesh(geometry, material);
  mesh.name = 'player';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.add(bones.root);
  mesh.updateMatrixWorld(true);
  const skeleton = new Skeleton(list);
  mesh.bind(skeleton);
  return {
    mesh,
    bones,
    shoulderGap: joints.upperArmR.x - joints.upperArmL.x,
    legLimit: NO_LEG_LIMIT,
    hipGap: joints.thighR.x - joints.thighL.x,
    dispose: () => {
      // The object's 'dispose' event is what frees its render objects (bindings, bone uniforms, shadow pass); the
      // material is shared and stays.
      disposeObject(mesh, { materials: false });
      skeleton.dispose();
    },
  };
}

/** Copies a solved pose onto the rig's bones. */
export function applyFootPose(rig: PlayerRig, pose: FootPose): void {
  for (const name of POSE_BONE_NAMES) {
    const a = pose.bones[name];
    rig.bones[name].rotation.set(a.x, a.y, a.z);
  }
  rig.bones.pelvis.position.set(0, JOINTS.hip + pose.pelvisY, pose.pelvisZ);
  rig.bones.root.position.y = pose.rootY;
}
