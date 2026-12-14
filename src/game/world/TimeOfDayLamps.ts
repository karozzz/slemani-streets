import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  PointLight,
  Vector3,
  type Node,
  type Object3D,
} from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  clamp,
  dot,
  float,
  length,
  modelViewMatrix,
  positionLocal,
  pow,
  vec3,
  vec4,
} from 'three/tsl';
import { STREET_LIGHTS } from '../../content/timeOfDay';
import type { TierId } from '../../engine/render/QualityTiers';
import { NIGHT } from './nightUniforms';

/** Below this lamp factor the pools and halos are hidden, so daytime costs no draw calls. */
const VISIBLE_EPSILON = 0.001;
/** Minimum accumulated time between merged-mesh rebuilds (s) and between nearest-lamp re-picks (s). */
const REBUILD_INTERVAL = 0.5;
const PICK_INTERVAL = 0.25;
/** Point lights hang this far below the lamp head (m). */
const LIGHT_DROP = 0.6;
/** Where point lights with no lamp to sit on are parked. */
const PARKED_Y = -10000;
const RENDER_ORDER = 2;
const QUAD_CORNERS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

/**
 * Centroids (local space, xyz triples) of each contiguous run of vertices whose colour matches `target` within
 * `tolerance` per channel. `colorSize` is the colour attribute's item size (3 or 4).
 */
export function findLampHeads(
  position: ArrayLike<number>,
  color: ArrayLike<number>,
  colorSize: number,
  target: readonly [number, number, number],
  tolerance: number,
): Float32Array {
  const vertexCount = Math.min(Math.floor(position.length / 3), Math.floor(color.length / colorSize));
  const out: number[] = [];
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let n = 0;
  const flush = (): void => {
    if (n > 0) out.push(sx / n, sy / n, sz / n);
    sx = 0;
    sy = 0;
    sz = 0;
    n = 0;
  };
  for (let v = 0; v < vertexCount; v++) {
    const c = v * colorSize;
    const match =
      Math.abs(color[c]! - target[0]) <= tolerance &&
      Math.abs(color[c + 1]! - target[1]) <= tolerance &&
      Math.abs(color[c + 2]! - target[2]) <= tolerance;
    if (!match) {
      flush();
      continue;
    }
    sx += position[v * 3]!;
    sy += position[v * 3 + 1]!;
    sz += position[v * 3 + 2]!;
    n++;
  }
  flush();
  return Float32Array.from(out);
}

/**
 * Colour of a lamp pool or halo, faded by the haze. Additive quads cannot take the scene fog: it would blend them
 * towards the haze colour and so add the haze over each whole quad (glowing squares at dusk), so they fade instead.
 */
function lampColor(base: Node<'vec3'>, haze: Node<'float'> | null): Node<'vec3'> {
  const lit = base.mul(NIGHT.lamps);
  return haze === null ? lit : lit.mul(float(1).sub(haze));
}

function buildPoolMaterial(haze: Node<'float'> | null): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const offset = attribute('offset', 'vec2');
  const edge = clamp(float(1).sub(dot(offset, offset)), 0, 1);
  const falloff = edge.mul(edge);
  const { color, strength } = STREET_LIGHTS.pool;
  material.colorNode = lampColor(
    vec3(...color)
      .mul(strength)
      .mul(falloff),
    haze,
  );
  material.opacityNode = float(1);
  material.fog = false;
  return material;
}

function buildHaloMaterial(haze: Node<'float'> | null): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
  const corner = attribute('corner', 'vec2');
  const { color, strength, size } = STREET_LIGHTS.halo;
  const soft = pow(clamp(float(1).sub(length(corner)), 0, 1), float(3));
  material.colorNode = lampColor(
    vec3(...color)
      .mul(strength)
      .mul(soft),
    haze,
  );
  material.opacityNode = float(1);
  material.fog = false;
  /* The quad is offset in view space so it always faces the camera. */
  material.vertexNode = Fn(() => {
    const view = modelViewMatrix.mul(vec4(positionLocal, 1));
    return cameraProjectionMatrix.mul(view.add(vec4(corner.mul(size), 0, 0)));
  })();
  return material;
}

/** Grows a typed array to hold at least `length` elements, keeping it when it is already big enough. */
function ensureFloat(array: Float32Array<ArrayBuffer>, length: number): Float32Array<ArrayBuffer> {
  return array.length >= length ? array : new Float32Array(Math.max(length, array.length * 2));
}

function ensureIndex(array: Uint32Array<ArrayBuffer>, quads: number): Uint32Array<ArrayBuffer> {
  if (array.length >= quads * 6) return array;
  const grown = new Uint32Array(Math.max(quads, (array.length / 6) * 2) * 6);
  for (let q = 0; q < grown.length / 6; q++) {
    const v = q * 4;
    grown.set([v, v + 1, v + 2, v, v + 2, v + 3], q * 6);
  }
  return grown;
}

/**
 * Night street lighting for the streamed city (ADR-034): one merged mesh of ground light pools, one of camera-facing
 * halos, and a few real point lights on the lamps nearest the player. Lamp heads are found in each chunk's merged
 * props mesh by their vertex colour, so no lamp list needs baking.
 */
export class StreetLamps {
  readonly root = new Group();
  private readonly lampsByChunk = new Map<string, Float32Array>();
  private readonly pools: Mesh;
  private readonly halos: Mesh;
  private readonly lights: PointLight[] = [];
  private tier: TierId | null = null;
  private dirty = false;
  private built = false;
  private sinceRebuild = 0;
  private sincePick = PICK_INTERVAL;
  private heads: Float32Array<ArrayBuffer> = new Float32Array(0);
  private headCount = 0;
  private poolPositions: Float32Array<ArrayBuffer> = new Float32Array(0);
  private poolOffsets: Float32Array<ArrayBuffer> = new Float32Array(0);
  private haloPositions: Float32Array<ArrayBuffer> = new Float32Array(0);
  private haloCorners: Float32Array<ArrayBuffer> = new Float32Array(0);
  private indices: Uint32Array<ArrayBuffer> = new Uint32Array(0);
  private nearestDist: Float32Array = new Float32Array(0);
  private nearestIndex: Int32Array = new Int32Array(0);
  private readonly scratch = new Vector3();

  constructor(tier: TierId) {
    const poolMaterial = buildPoolMaterial(null);
    const haloMaterial = buildHaloMaterial(null);
    this.pools = new Mesh(new BufferGeometry(), poolMaterial);
    this.halos = new Mesh(new BufferGeometry(), haloMaterial);
    for (const mesh of [this.pools, this.halos]) {
      mesh.frustumCulled = false;
      mesh.renderOrder = RENDER_ORDER;
      mesh.visible = false;
      this.root.add(mesh);
    }
    this.pools.name = 'streetLampPools';
    this.halos.name = 'streetLampHalos';
    this.setTier(tier);
  }

  /** Fades the pools and halos by the scene haze (`HazeFog.factor`); call before the first night frame. */
  setFog(haze: Node<'float'>): void {
    for (const [mesh, build] of [
      [this.pools, buildPoolMaterial],
      [this.halos, buildHaloMaterial],
    ] as const) {
      (mesh.material as MeshBasicNodeMaterial).dispose();
      mesh.material = build(haze);
    }
  }

  /** Lamps currently loaded across all chunks. */
  get count(): number {
    let total = 0;
    for (const heads of this.lampsByChunk.values()) total += heads.length / 3;
    return total;
  }

  /** Extracts the lamp heads from a streamed chunk's props mesh (world space) and queues a rebuild. */
  chunkReady(key: string, group: Group): void {
    const props = group.getObjectByName('props') as Object3D | undefined;
    if (!props || !(props instanceof Mesh)) return;
    const geometry = props.geometry as BufferGeometry;
    const position = geometry.getAttribute('position');
    const color = geometry.getAttribute('color');
    if (!position || !color) return;
    const local = findLampHeads(
      position.array,
      color.array,
      color.itemSize,
      STREET_LIGHTS.headVertexColor,
      STREET_LIGHTS.headColorTolerance,
    );
    props.updateWorldMatrix(true, false);
    for (let i = 0; i < local.length; i += 3) {
      this.scratch.set(local[i]!, local[i + 1]!, local[i + 2]!).applyMatrix4(props.matrixWorld);
      local[i] = this.scratch.x;
      local[i + 1] = this.scratch.y;
      local[i + 2] = this.scratch.z;
    }
    if (local.length === 0) {
      this.chunkRemoved(key);
      return;
    }
    this.lampsByChunk.set(key, local);
    this.dirty = true;
  }

  chunkRemoved(key: string): void {
    if (this.lampsByChunk.delete(key)) this.dirty = true;
  }

  /** Applies a tier's pool/halo switches and point-light count. Light objects change only here. */
  setTier(tier: TierId): void {
    if (tier === this.tier) return;
    this.tier = tier;
    const wanted = STREET_LIGHTS.tiers[tier].pointLights;
    while (this.lights.length > wanted) {
      const light = this.lights.pop();
      if (light) this.root.remove(light);
    }
    const { distance, decay } = STREET_LIGHTS.pointLights;
    while (this.lights.length < wanted) {
      const light = new PointLight(0xffffff, 0, distance, decay);
      light.color.setRGB(...STREET_LIGHTS.pool.color);
      light.castShadow = false;
      light.position.set(0, PARKED_Y, 0);
      this.lights.push(light);
      this.root.add(light);
    }
    this.nearestDist = new Float32Array(wanted);
    this.nearestIndex = new Int32Array(wanted);
    this.sincePick = PICK_INTERVAL;
    this.dirty = true;
  }

  /** Per frame: visibility, throttled rebuild of the merged meshes, nearest-lamp point lights and their intensity. */
  update(dt: number, focusX: number, focusZ: number): void {
    const level = NIGHT.lamps.value as number;
    const settings = STREET_LIGHTS.tiers[this.tier ?? 'low'];
    const on = level > VISIBLE_EPSILON;
    this.sinceRebuild += dt;
    this.sincePick += dt;

    if (on && this.dirty && (!this.built || this.sinceRebuild >= REBUILD_INTERVAL)) {
      this.rebuild();
      this.built = true;
      this.dirty = false;
      this.sinceRebuild = 0;
    }

    const lit = on && this.headCount > 0;
    this.pools.visible = lit && settings.pools;
    this.halos.visible = lit && settings.halos;

    if (this.lights.length === 0) return;
    const intensity = STREET_LIGHTS.pointLights.intensity * level;
    for (const light of this.lights) light.intensity = intensity;
    if (on && this.sincePick >= PICK_INTERVAL) {
      this.sincePick = 0;
      this.pickLights(focusX, focusZ);
    }
  }

  dispose(): void {
    for (const mesh of [this.pools, this.halos]) {
      mesh.geometry.dispose();
      (mesh.material as MeshBasicNodeMaterial).dispose();
    }
    for (const light of this.lights) this.root.remove(light);
    this.lights.length = 0;
    this.lampsByChunk.clear();
    this.headCount = 0;
  }

  private rebuild(): void {
    const total = this.count;
    this.heads = ensureFloat(this.heads, total * 3);
    let at = 0;
    for (const heads of this.lampsByChunk.values()) {
      this.heads.set(heads, at);
      at += heads.length;
    }
    this.headCount = total;

    this.poolPositions = ensureFloat(this.poolPositions, total * 12);
    this.poolOffsets = ensureFloat(this.poolOffsets, total * 8);
    this.haloPositions = ensureFloat(this.haloPositions, total * 12);
    this.haloCorners = ensureFloat(this.haloCorners, total * 8);
    this.indices = ensureIndex(this.indices, total);

    const { radius, lift } = STREET_LIGHTS.pool;
    for (let i = 0; i < total; i++) {
      const x = this.heads[i * 3]!;
      const y = this.heads[i * 3 + 1]!;
      const z = this.heads[i * 3 + 2]!;
      const groundY = y - STREET_LIGHTS.headHeight + lift;
      for (let k = 0; k < 4; k++) {
        const [cx, cz] = QUAD_CORNERS[k]!;
        const p = (i * 4 + k) * 3;
        const o = (i * 4 + k) * 2;
        this.poolPositions[p] = x + cx * radius;
        this.poolPositions[p + 1] = groundY;
        this.poolPositions[p + 2] = z + cz * radius;
        this.poolOffsets[o] = cx;
        this.poolOffsets[o + 1] = cz;
        this.haloPositions[p] = x;
        this.haloPositions[p + 1] = y;
        this.haloPositions[p + 2] = z;
        this.haloCorners[o] = cx;
        this.haloCorners[o + 1] = cz;
      }
    }
    this.replaceGeometry(this.pools, this.poolPositions, 'offset', this.poolOffsets, total);
    this.replaceGeometry(this.halos, this.haloPositions, 'corner', this.haloCorners, total);
  }

  private replaceGeometry(mesh: Mesh, positions: Float32Array, name: string, extra: Float32Array, quads: number): void {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute(name, new BufferAttribute(extra, 2));
    geometry.setIndex(new BufferAttribute(this.indices, 1));
    geometry.setDrawRange(0, quads * 6);
    mesh.geometry.dispose();
    mesh.geometry = geometry;
  }

  /** Puts each point light on one of the nearest lamp heads to the focus point. */
  private pickLights(focusX: number, focusZ: number): void {
    const n = this.lights.length;
    const dist = this.nearestDist;
    const index = this.nearestIndex;
    let found = 0;
    for (let i = 0; i < this.headCount; i++) {
      const dx = this.heads[i * 3]! - focusX;
      const dz = this.heads[i * 3 + 2]! - focusZ;
      const d = dx * dx + dz * dz;
      if (found === n && d >= dist[n - 1]!) continue;
      let slot = found < n ? found : n - 1;
      while (slot > 0 && dist[slot - 1]! > d) {
        dist[slot] = dist[slot - 1]!;
        index[slot] = index[slot - 1]!;
        slot--;
      }
      dist[slot] = d;
      index[slot] = i;
      if (found < n) found++;
    }
    for (let k = 0; k < n; k++) {
      const light = this.lights[k]!;
      if (k < found) {
        const i = index[k]! * 3;
        light.position.set(this.heads[i]!, this.heads[i + 1]! - LIGHT_DROP, this.heads[i + 2]!);
      } else {
        light.position.set(0, PARKED_Y, 0);
      }
    }
  }
}
