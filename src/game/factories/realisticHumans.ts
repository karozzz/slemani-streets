import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshStandardNodeMaterial,
  Skeleton,
  SkinnedMesh,
  type Node,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import { attribute, dot, float, floor, mix, mod, select, smoothstep, texture, uniform, uv, vec3 } from 'three/tsl';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  lookShows,
  REALISTIC_HUMANS,
  type Look,
  type RealisticId,
  type RealisticSpec,
} from '../../content/realisticHumans';
import { disposeObject } from '../../engine/render/disposeObject';
import { fetchBinary } from '../../engine/streaming/fetchBinary';
import { assetUrl } from '../../engine/streaming/assetUrl';
import { retryAsync } from '../../engine/streaming/backoff';
import { STREAMING } from '../../content/streaming';
import { createCrowdMaterial } from '../world/CrowdMaterial';
import { sharedKtx2Loader } from '../world/sharedKtx2';
import { NO_LEG_LIMIT, POSE_BONE_NAMES, type PoseBoneName } from '../player/footAnimator';
import { BONE_PARENTS, type PlayerRig } from '../player/playerRig';
import { Limb } from './meshKit';

type Vec3 = readonly [number, number, number];

/**
 * A realistic MakeHuman-based character (ADR-045): three LOD geometries (`lod0` player, `lod1` near crowd, `lod2` far
 * crowd) with position, normal, uv, `_skin` (bone A, bone B, weight A, weight B as bytes) and `_rig` (crowd limb,
 * colour slot, variant tag: 0 always, 1–3 hair style, 4 moustache, 5 beard; only the crowd LODs carry 2–5), the rest joints of the game skeleton, and one albedo + normal atlas. Only the player's close
 * view uses the normal map, so it loads on first use (`normal()`): one model's instead of all of them.
 */
export interface RealisticModel {
  readonly id: RealisticId;
  readonly lods: readonly [BufferGeometry, BufferGeometry, BufferGeometry];
  readonly joints: Readonly<Record<PoseBoneName, Vec3>>;
  readonly albedo: Texture;
  /** The normal map, fetched on the first call (the same promise after). */
  readonly normal: () => Promise<Texture>;
}

/** Copies a loaded (quantized) primitive into plain float attributes with its node transform applied. */
function plainGeometry(mesh: Mesh): BufferGeometry {
  const src = mesh.geometry;
  const pos = src.getAttribute('position');
  const nrm = src.getAttribute('normal');
  const tex = src.getAttribute('uv');
  const skin = src.getAttribute('_skin');
  const rig = src.getAttribute('_rig');
  if (!pos || !nrm || !tex || !skin || !rig) throw new Error(`${mesh.name}: missing character attributes`);
  const n = pos.count;
  const e = mesh.matrixWorld.elements;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const uvs = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // Quantization is a translation + uniform scale on the node (KHR_mesh_quantization): no rotation.
    position[i * 3] = (e[0] ?? 1) * x + (e[12] ?? 0);
    position[i * 3 + 1] = (e[5] ?? 1) * y + (e[13] ?? 0);
    position[i * 3 + 2] = (e[10] ?? 1) * z + (e[14] ?? 0);
    const nx = nrm.getX(i);
    const ny = nrm.getY(i);
    const nz = nrm.getZ(i);
    const len = Math.hypot(nx, ny, nz) || 1;
    normal[i * 3] = nx / len;
    normal[i * 3 + 1] = ny / len;
    normal[i * 3 + 2] = nz / len;
    uvs[i * 2] = tex.getX(i);
    uvs[i * 2 + 1] = tex.getY(i);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('normal', new BufferAttribute(normal, 3));
  g.setAttribute('uv', new BufferAttribute(uvs, 2));
  // Read per component: glTF pads the 2-byte `_RIG` to a 4-byte stride, so its raw array is interleaved.
  const skinBytes = new Uint8Array(n * 4);
  const rigBytes = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    skinBytes.set([skin.getX(i), skin.getY(i), skin.getZ(i), skin.getW(i)], i * 4);
    rigBytes.set([rig.getX(i), rig.getY(i), rig.getZ(i)], i * 3);
  }
  g.setAttribute('_skin', new BufferAttribute(skinBytes, 4));
  g.setAttribute('_rig', new BufferAttribute(rigBytes, 3));
  const index = src.getIndex();
  if (index) g.setIndex(new BufferAttribute(Uint32Array.from(index.array as ArrayLike<number>), 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function isVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((c) => typeof c === 'number' && Number.isFinite(c));
}

/** Reads a `.glbz` character (meshes `lod0..2`, joints in the scene extras); textures are attached by the caller. */
export async function parseRealisticGeometry(
  id: RealisticId,
  data: ArrayBuffer,
): Promise<Pick<RealisticModel, 'id' | 'lods' | 'joints'>> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '');
  gltf.scene.updateMatrixWorld(true);
  const lod = (name: string): BufferGeometry => {
    const m = gltf.scene.getObjectByName(name);
    if (!(m instanceof Mesh)) throw new Error(`${id}: no ${name} mesh`);
    return plainGeometry(m);
  };
  const extras: unknown = gltf.scene.userData['joints'];
  const joints = {} as Record<PoseBoneName, Vec3>;
  for (const name of POSE_BONE_NAMES) {
    const j: unknown = typeof extras === 'object' && extras !== null ? (extras as Record<string, unknown>)[name] : null;
    if (!isVec3(j)) throw new Error(`${id}: joint ${name} missing`);
    joints[name] = j;
  }
  return { id, lods: [lod('lod0'), lod('lod1'), lod('lod2')], joints };
}

/** Loads realistic models (default: all) with their KTX2 textures (shared KTX2 loader). */
export async function loadRealisticModels(
  renderer: WebGPURenderer,
  specs: readonly RealisticSpec[] = REALISTIC_HUMANS.models,
): Promise<RealisticModel[]> {
  const ktx2 = sharedKtx2Loader(renderer);
  return Promise.all(
    specs.map(async (spec) => {
      // Slow phone links drop or stall these files: retry with backoff like the city chunks do.
      const [geo, albedo] = await retryAsync(
        () =>
          Promise.all([
            fetchBinary(assetUrl(spec.url), STREAMING.fetchTimeoutMs).then((d) => parseRealisticGeometry(spec.id, d)),
            ktx2.loadAsync(assetUrl(spec.albedoUrl)),
          ]),
        STREAMING.modelAttempts,
        STREAMING.retry,
        (n, err) => console.warn(`character ${spec.id} failed (attempt ${n})`, err),
      );
      albedo.anisotropy = 4;
      let normal: Promise<Texture> | null = null;
      return { ...geo, albedo, normal: () => (normal ??= ktx2.loadAsync(assetUrl(spec.normalUrl))) };
    }),
  );
}

export function specOf(id: RealisticId): RealisticSpec {
  const spec = REALISTIC_HUMANS.models.find((m) => m.id === id);
  if (!spec) throw new Error(`no realistic spec ${id}`);
  return spec;
}

const unpack = (v: Node<'float'>): Node<'vec3'> =>
  vec3(floor(v.div(65536)), mod(floor(v.div(256)), 256), mod(v, 256)).div(255);

/**
 * Cloth colour: hair (slot 1) takes the person's hair colour; tops (slot 2), bottoms (3), accents such as the sash or kawa (5) and headwear (6) move to the person's
 * colour over the texture's own shading, so folds, stripes and checks stay. Near-white texels (shirts under a
 * jacket, light stripes, coins) keep their own colour. Skin, hair, shoes and fixed parts stay as textured.
 */
function clothColor(
  tex: Node<'vec3'>,
  part: Node<'float'>,
  slots: readonly [Node<'vec3'>, Node<'vec3'>, Node<'vec3'>, Node<'vec3'>],
  hair: Node<'vec3'>,
): Node<'vec3'> {
  const h = REALISTIC_HUMANS;
  const luma = dot(tex, vec3(0.299, 0.587, 0.114));
  const slot = select(
    part.lessThan(2.5),
    slots[0],
    select(part.lessThan(3.5), slots[1], select(part.lessThan(5.5), slots[2], slots[3])),
  );
  const amount = float(h.tintAmount).mul(float(1).sub(smoothstep(h.keepWhiteFrom, h.keepWhiteTo, luma)));
  const tinted = mix(tex, slot.mul(luma).mul(h.tintGain), amount);
  const isCloth = part
    .greaterThan(1.5)
    .and(part.lessThan(3.5))
    .or(part.greaterThan(4.5).and(part.lessThan(6.5)));
  // Hair, brows and facial hair (slot 1) take the person's hair colour over the levelled strand texture.
  const isHair = part.greaterThan(0.5).and(part.lessThan(1.5));
  return select(isCloth, tinted, select(isHair, hair.mul(luma).mul(h.hairGain), tex));
}

/**
 * Cloth (slots 2, 3, 5, 6 and the fixed slot 7: shirts, braid, coins) is matte woven fabric; texels the build marked
 * shiny (albedo alpha below 1) get a soft metallic sheen. Skin, hair and shoes keep the material's own roughness.
 */
function clothSurface(material: MeshStandardNodeMaterial, alpha: Node<'float'>, part: Node<'float'>): void {
  const h = REALISTIC_HUMANS;
  const isCloth = part.greaterThan(1.5).and(part.lessThan(3.5).or(part.greaterThan(4.5)));
  const shine = select(
    isCloth,
    float(1)
      .sub(alpha)
      .div(1 - h.shineAlpha)
      .clamp(0, 1),
    float(0),
  );
  material.roughnessNode = select(
    isCloth,
    mix(float(h.clothRoughness), float(h.shineRoughness), shine),
    float(material.roughness),
  );
  material.metalnessNode = shine.mul(h.shineMetalness);
}

/** The player's material for a realistic model, tinted by the character's colours (`setColors`). */
export interface RealisticPlayerMaterial {
  readonly material: MeshStandardNodeMaterial;
  /** Packed colour slots as `characterColors` gives them (skin, hair, top, bottom, shoes, accent, headwear, -). */
  setColors(colors: readonly number[]): void;
  /** Called when the player puts the model on: fetches its normal map (once) and applies it when it arrives. */
  wear(): void;
}

/** Atlas albedo (alpha-tested hair, brows, lashes), normal map once worn, and the cloth tint of the creator's colours. */
export function createRealisticPlayerMaterial(model: RealisticModel): RealisticPlayerMaterial {
  const material = new MeshStandardNodeMaterial({
    roughness: 0.82,
    metalness: 0,
    alphaTest: 0.5,
    side: DoubleSide,
  });
  material.name = `player_${model.id}`;
  const tex = texture(model.albedo, uv());
  // Slots 2, 3, 5, 6 as packed floats (the same packing as the crowd's instance colours).
  const packed = [uniform(0), uniform(0), uniform(0), uniform(0)] as const;
  const hair = uniform(0);
  material.colorNode = clothColor(
    tex.rgb,
    attribute('part', 'float'),
    [unpack(packed[0]), unpack(packed[1]), unpack(packed[2]), unpack(packed[3])],
    unpack(hair),
  );
  material.opacityNode = tex.a;
  clothSurface(material, tex.a, attribute('part', 'float'));
  return {
    material,
    setColors: (colors) => {
      hair.value = colors[1] ?? 0;
      packed[0].value = colors[2] ?? 0;
      packed[1].value = colors[3] ?? 0;
      packed[2].value = colors[5] ?? 0;
      packed[3].value = colors[6] ?? 0;
    },
    wear: () => {
      if (material.normalMap) return;
      model
        .normal()
        .then((normal) => {
          material.normalMap = normal;
          material.needsUpdate = true;
        })
        .catch((err: unknown) => {
          // The body still renders without it, only flatter up close.
          console.error(`${model.id}: normal map failed to load`, err);
        });
    },
  };
}

/**
 * The player's mesh for a look: `lod0` (own hair tagged 1) plus the near-crowd `lod1` pieces it lacks (alternate hair,
 * moustache, beard; tags 2–5), keeping only the triangles the look shows, widened in x/z by the build.
 */
export function playerGeometry(model: Pick<RealisticModel, 'lods'>, look: Look): BufferGeometry {
  const [lod0, lod1] = model.lods;
  const width = REALISTIC_HUMANS.builds[look.build]?.width ?? 1;
  const n0 = lod0.getAttribute('position').count;
  const index: number[] = [];
  // lod1 vertices taken (by lod1 index), and where each lands after lod0's.
  const taken: number[] = [];
  const slot = new Map<number, number>();
  const keep = (src: BufferGeometry, own: boolean): void => {
    const idx = src.getIndex();
    if (!idx) throw new Error('realistic LOD without an index');
    const rig = src.getAttribute('_rig');
    for (let t = 0; t < idx.count; t += 3) {
      const tag = rig.getZ(idx.getX(t));
      // lod1 only adds what lod0 lacks; the base body and own hair come from lod0, at full detail.
      if (!(own ? tag <= 1 : tag >= 2) || !lookShows(tag, look)) continue;
      for (let k = 0; k < 3; k++) {
        const v = idx.getX(t + k);
        if (own) {
          index.push(v);
          continue;
        }
        let at = slot.get(v);
        if (at === undefined) {
          at = n0 + taken.length;
          slot.set(v, at);
          taken.push(v);
        }
        index.push(at);
      }
    }
  };
  keep(lod0, true);
  keep(lod1, false);
  const n = n0 + taken.length;
  const g = new BufferGeometry();
  for (const name of ['position', 'normal', 'uv', '_skin', '_rig'] as const) {
    const a = lod0.getAttribute(name);
    const b = lod1.getAttribute(name);
    const size = a.itemSize;
    // plainGeometry made these plain arrays: floats, and bytes for `_skin` / `_rig`.
    const out = a.array instanceof Uint8Array ? new Uint8Array(n * size) : new Float32Array(n * size);
    out.set(a.array);
    taken.forEach((v, i) => out.set(b.array.subarray(v * size, v * size + size), (n0 + i) * size));
    if (name === 'position') {
      for (let i = 0; i < n; i++) {
        out[i * 3] = (out[i * 3] ?? 0) * width;
        out[i * 3 + 2] = (out[i * 3 + 2] ?? 0) * width;
      }
    }
    g.setAttribute(name, new BufferAttribute(out, size));
  }
  g.setIndex(index);
  return g;
}

/**
 * MakeHuman's rest pose stands with the legs leaning out (feet ~40 cm apart). Bound like that, every pose the animator
 * builds on it keeps the feet wide and the knee hinges tilted, so the legs straighten here, before binding: each leg
 * swings in about its hip until the ankle is under it (what skinning would do with that roll, the foot kept level),
 * and the knee and ankle joints move with it. Rewrites `position` / `normal` of `g` and `joints` in place.
 */
function straightenLegs(g: BufferGeometry, joints: Record<PoseBoneName, Vec3>): void {
  const pos = g.getAttribute('position');
  const nrm = g.getAttribute('normal');
  const skin = g.getAttribute('_skin');
  // Per bone: the roll (rad, about Z through `pivot`) and the shift (m) its vertices take.
  const roll = new Float64Array(POSE_BONE_NAMES.length);
  const pivotX = new Float64Array(POSE_BONE_NAMES.length);
  const pivotY = new Float64Array(POSE_BONE_NAMES.length);
  const shiftX = new Float64Array(POSE_BONE_NAMES.length);
  const shiftY = new Float64Array(POSE_BONE_NAMES.length);
  for (const s of ['L', 'R'] as const) {
    const hip = joints[`thigh${s}`];
    const ankle = joints[`foot${s}`];
    const a = Math.atan((ankle[0] - hip[0]) / (ankle[1] - hip[1]));
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const turn = (j: Vec3): Vec3 => {
      const x = j[0] - hip[0];
      const y = j[1] - hip[1];
      return [hip[0] + x * c - y * sn, hip[1] + x * sn + y * c, j[2]];
    };
    const ankle2 = turn(ankle);
    joints[`shin${s}`] = turn(joints[`shin${s}`]);
    joints[`foot${s}`] = ankle2;
    for (const bone of [`thigh${s}`, `shin${s}`] as const) {
      const i = POSE_BONE_NAMES.indexOf(bone);
      roll[i] = a;
      pivotX[i] = hip[0];
      pivotY[i] = hip[1];
    }
    // The foot turns back by the same angle about the ankle, so it only moves: the sole stays flat.
    const f = POSE_BONE_NAMES.indexOf(`foot${s}`);
    shiftX[f] = ankle2[0] - ankle[0];
    shiftY[f] = ankle2[1] - ankle[1];
  }
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = nrm.getX(i);
    const ny = nrm.getY(i);
    let px = 0;
    let py = 0;
    let qx = 0;
    let qy = 0;
    const wa = skin.getZ(i) / 255;
    for (const [bone, w] of [
      [skin.getX(i), wa],
      [skin.getY(i), 1 - wa],
    ] as const) {
      const a = roll[bone] ?? 0;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const ox = pivotX[bone] ?? 0;
      const oy = pivotY[bone] ?? 0;
      px += w * (ox + (x - ox) * c - (y - oy) * sn + (shiftX[bone] ?? 0));
      py += w * (oy + (x - ox) * sn + (y - oy) * c + (shiftY[bone] ?? 0));
      qx += w * (nx * c - ny * sn);
      qy += w * (nx * sn + ny * c);
    }
    const nz = nrm.getZ(i);
    const len = Math.hypot(qx, qy, nz) || 1;
    pos.setXY(i, px, py);
    nrm.setXYZ(i, qx / len, qy / len, nz / len);
  }
}

/**
 * Skinned player body from a realistic model (`playerGeometry` for the look): the game's 18-bone skeleton placed at
 * the model's joints, widened with the build.
 */
export function buildRealisticRig(
  model: Pick<RealisticModel, 'id' | 'lods' | 'joints'>,
  material: MeshStandardNodeMaterial,
  look: Look = { hair: 1, beard: 0, build: 1 },
): PlayerRig {
  const src = playerGeometry(model, look);
  const width = REALISTIC_HUMANS.builds[look.build]?.width ?? 1;
  const joints = {} as Record<PoseBoneName, Vec3>;
  for (const name of POSE_BONE_NAMES) {
    const j = model.joints[name];
    joints[name] = [j[0] * width, j[1], j[2] * width];
  }
  straightenLegs(src, joints);
  const at = (name: PoseBoneName): Vec3 => joints[name];
  const skin = src.getAttribute('_skin');
  const rigBytes = src.getAttribute('_rig');
  const n = skin.count;
  const part = new Float32Array(n);
  for (let i = 0; i < n; i++) part[i] = rigBytes.getY(i);
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    skinIndex[i * 4] = skin.getX(i);
    skinIndex[i * 4 + 1] = skin.getY(i);
    const wa = skin.getZ(i) / 255;
    skinWeight[i * 4] = wa;
    skinWeight[i * 4 + 1] = 1 - wa;
  }
  const geometry = new BufferGeometry();
  for (const name of ['position', 'normal', 'uv'] as const) geometry.setAttribute(name, src.getAttribute(name));
  geometry.setIndex(src.getIndex());
  geometry.setAttribute('skinIndex', new BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(skinWeight, 4));
  geometry.setAttribute('part', new BufferAttribute(part, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const bones = {} as Record<PoseBoneName, Bone>;
  const list: Bone[] = [];
  for (const name of POSE_BONE_NAMES) {
    const bone = new Bone();
    bone.name = name;
    bone.rotation.order = 'YXZ';
    const j = at(name);
    const parent = BONE_PARENTS[name];
    const p = parent ? at(parent) : ([0, 0, 0] as const);
    bone.position.set(j[0] - p[0], j[1] - p[1], j[2] - p[2]);
    bones[name] = bone;
    list.push(bone);
  }
  for (const name of POSE_BONE_NAMES) {
    const parent = BONE_PARENTS[name];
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
    shoulderGap: at('upperArmR')[0] - at('upperArmL')[0],
    hipGap: at('thighR')[0] - at('thighL')[0],
    legLimit: specOf(model.id).longSkirt
      ? { thigh: REALISTIC_HUMANS.skirtThighMax, knee: REALISTIC_HUMANS.skirtKneeMax }
      : NO_LEG_LIMIT,
    dispose: () => {
      disposeObject(mesh, { materials: false });
      skeleton.dispose();
    },
  };
}

/**
 * Pivot (y, z) the crowd shader swings each limb about, from the model's own joints. Legs swing about the hip, or for
 * a long-skirt body about a point just above the knee, which keeps the feet under the hem.
 */
function limbPivot(joints: RealisticModel['joints'], limb: number, longSkirt: boolean): readonly [number, number] {
  if (longSkirt && (limb === Limb.legL || limb === Limb.legR)) {
    const knee = limb === Limb.legL ? joints.shinL : joints.shinR;
    return [knee[1] + REALISTIC_HUMANS.skirtPivotAboveKnee, knee[2]];
  }
  const j =
    limb === Limb.legL
      ? joints.thighL
      : limb === Limb.legR
        ? joints.thighR
        : limb === Limb.armL
          ? joints.upperArmL
          : limb === Limb.armR
            ? joints.upperArmR
            : limb === Limb.hem
              ? joints.hem
              : limb === Limb.head
                ? joints.head
                : null;
  return j ? [j[1], j[2]] : [0, 0];
}

/**
 * Crowd geometry for `CrowdMaterial`: the LOD's mesh with `part` (colour slot), `variant` (look tag) and `rig` (limb,
 * pivot y, pivot z).
 */
export function realisticCrowdGeometry(
  model: Pick<RealisticModel, 'id' | 'lods' | 'joints'>,
  lod: 1 | 2,
): BufferGeometry {
  const { longSkirt } = specOf(model.id);
  const src = model.lods[lod];
  const r = src.getAttribute('_rig');
  const n = r.count;
  const part = new Float32Array(n);
  const variant = new Float32Array(n);
  const rig = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const limb = r.getX(i);
    const [py, pz] = limbPivot(model.joints, limb, longSkirt);
    part[i] = r.getY(i);
    variant[i] = r.getZ(i);
    rig[i * 3] = limb;
    rig[i * 3 + 1] = py;
    rig[i * 3 + 2] = pz;
  }
  const g = new BufferGeometry();
  for (const name of ['position', 'normal', 'uv'] as const) g.setAttribute(name, src.getAttribute(name));
  g.setIndex(src.getIndex());
  g.setAttribute('part', new BufferAttribute(part, 1));
  g.setAttribute('variant', new BufferAttribute(variant, 1));
  g.setAttribute('rig', new BufferAttribute(rig, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/**
 * The crowd shader (limb swing, poses, instancing) with the model's atlas as colour. Cloth and hair take the
 * instance's colour slots (`clothColor`), and the free slot 7 carries the person's look (`encodeLook`): one hair
 * style, facial hair and build. Pieces of the other looks collapse to the origin (zero-area triangles).
 */
export function createRealisticCrowdMaterial(model: RealisticModel): MeshStandardNodeMaterial {
  const colA = attribute('iColA', 'vec4');
  const colB = attribute('iColB', 'vec4');
  const look = colB.w;
  const hairStyle = mod(look, 4);
  const beard = mod(floor(look.div(4)), 4);
  const build = floor(look.div(16));
  const [b0, b1, b2] = [0, 1, 2].map((i) => REALISTIC_HUMANS.builds[i]?.width ?? 1);
  const width = select(build.lessThan(0.5), float(b0), select(build.lessThan(1.5), float(b1), float(b2)));
  const tag = attribute('variant', 'float');
  const shown = tag
    .lessThan(0.5)
    .or(tag.lessThan(3.5).and(tag.sub(hairStyle).abs().lessThan(0.5)))
    .or(tag.greaterThan(3.5).and(tag.lessThan(4.5)).and(beard.greaterThan(0.5)))
    .or(tag.greaterThan(4.5).and(beard.greaterThan(1.5)));
  const material = createCrowdMaterial({
    bob: true,
    shape: (p) => select(shown, vec3(p.x.mul(width), p.y, p.z.mul(width)), vec3(0, 0, 0)),
  });
  material.name = `crowd_${model.id}`;
  const tex = texture(model.albedo, uv());
  material.colorNode = clothColor(
    tex.rgb,
    attribute('part', 'float'),
    [unpack(colA.z), unpack(colA.w), unpack(colB.y), unpack(colB.z)],
    unpack(colA.y),
  );
  material.opacityNode = tex.a;
  material.alphaTest = 0.5;
  clothSurface(material, tex.a, attribute('part', 'float'));
  return material;
}
