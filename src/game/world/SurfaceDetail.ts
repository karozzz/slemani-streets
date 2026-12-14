import { assetUrl } from '../../engine/streaming/assetUrl';
import {
  InterpolationSamplingType,
  RepeatWrapping,
  type CompressedArrayTexture,
  type MeshStandardNodeMaterial,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  dFdx,
  dFdy,
  distance,
  dot,
  float,
  floor,
  max,
  min,
  mix,
  mx_noise_float,
  negateOnBackSide,
  normalWorldGeometry,
  normalize,
  positionWorld,
  pow,
  smoothstep,
  step,
  texture,
  transformDirection,
  uniformArray,
  vec2,
  vec3,
  varying,
} from 'three/tsl';
import { sharedKtx2Loader } from './sharedKtx2';
import { GRIME, SURFACE_TEXTURES } from '../../content/surfaceTextures';
import { groundField } from './GroundField';
import { SKY } from './nightUniforms';

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;
type Vec3Node = Node<'vec3'>;

/**
 * The texture arrays of ADR-044/046: detail albedo + roughness (alpha), tangent normal X (rgb) / Y (alpha), and the
 * height map the parallax marches.
 */
export interface SurfaceTextures {
  readonly albedo: CompressedArrayTexture;
  readonly normal: CompressedArrayTexture;
  readonly height: CompressedArrayTexture;
}

/** `full` = triplanar albedo + normal (6 taps, High); `lite` = the dominant axis only (2 taps, Medium). */
export type SurfaceLevel = 'full' | 'lite';

/** Loads the KTX2 arrays through the shared loader. */
export async function loadSurfaceTextures(renderer: WebGPURenderer): Promise<SurfaceTextures> {
  const loader = sharedKtx2Loader(renderer);
  const all = await Promise.all(
    [SURFACE_TEXTURES.albedoUrl, SURFACE_TEXTURES.normalUrl, SURFACE_TEXTURES.heightUrl].map((u) =>
      loader.loadAsync(assetUrl(u)),
    ),
  );
  const arrays = all.map((t) => {
    if (!('isCompressedArrayTexture' in t)) throw new Error('surface textures: expected KTX2 array textures');
    // World-projected UVs run to hundreds: the default clamp-to-edge painted every surface its layer's edge texel.
    t.wrapS = t.wrapT = RepeatWrapping;
    t.anisotropy = 4;
    return t as CompressedArrayTexture;
  });
  const [albedo, normal, height] = arrays as [CompressedArrayTexture, CompressedArrayTexture, CompressedArrayTexture];
  return { albedo, normal, height };
}

export interface Projection {
  /** Texture coordinates of a position in tile units. Linear, so it also maps offsets and position derivatives. */
  readonly uv: (p: Vec3Node) => Vec2Node;
  /** World direction of the image's +u and +v-up axes, for the normal map. */
  readonly tangent: Vec3Node;
  readonly bitangent: Vec3Node;
}

type Vec3 = readonly [number, number, number];

/**
 * Box projection (ADR-044) of the face looking along +/- world `axis` (`side` = the sign of the normal there): texture
 * u = U.p and v = V.p (p in tile units). Image-up (-V) is world-up on walls and north on the ground; U flips with the
 * side so the image never reads mirrored. The normal map's frame is then tangent = U, bitangent = -V, and U x -V is the
 * outward normal: a wrong sign here lights every joint from the wrong side (tests/unit/surfaceFrames.test.ts).
 */
export function boxAxes(axis: 0 | 1 | 2, side: 1 | -1): { readonly u: Vec3; readonly v: Vec3 } {
  if (axis === 0) return { u: [0, 0, -side], v: [0, -1, 0] };
  if (axis === 1) return { u: [side, 0, 0], v: [0, 0, 1] };
  return { u: [side, 0, 0], v: [0, -1, 0] };
}

/**
 * Along-wall texture axis (u) of a wall with horizontal normal (nx, nz), in the facades' own frame (image-up = world
 * up, so v = -y): u x up must be the outward normal, else the joints light from the wrong side. Generic so the shader
 * and the unit test run the same formula.
 */
export function wallTangent<T>(nx: T, nz: T, negate: (x: T) => T): readonly [T, 0, T] {
  return [nz, 0, negate(nx)];
}

/** The three box projections for normal `n`, each face's side picked branch-free (see `surfaceNodes`). */
function projections(n: Vec3Node): readonly [Projection, Projection, Projection] {
  const frame = (axis: 0 | 1 | 2): Projection => {
    const front = step(0, axis === 0 ? n.x : axis === 1 ? n.y : n.z);
    const [back, face] = [boxAxes(axis, -1), boxAxes(axis, 1)];
    const u = mix(vec3(...back.u), vec3(...face.u), front);
    const v = mix(vec3(...back.v), vec3(...face.v), front);
    return { uv: (p) => vec2(dot(u, p), dot(v, p)), tangent: u, bitangent: v.negate() };
  };
  return [frame(0), frame(1), frame(2)];
}

/** The ground projection turned by `variation.groundAngle` and scaled by `variation.groundScale`, with its frame. */
function rotatedGround(): Projection {
  const v = SURFACE_TEXTURES.variation;
  const c = Math.cos(v.groundAngle);
  const sn = Math.sin(v.groundAngle);
  return {
    uv: (p) => {
      const q = p.mul(v.groundScale);
      return vec2(q.x.mul(c).sub(q.z.mul(sn)), q.x.mul(sn).add(q.z.mul(c)));
    },
    tangent: vec3(c, 0, -sn),
    bitangent: vec3(-sn, 0, -c),
  };
}

export interface SurfaceNodes {
  /** Multiplier for the base colour (1 = unchanged). */
  readonly color: Vec3Node;
  readonly roughness: FloatNode;
  /** View-space normal for `material.normalNode`. */
  readonly normal: Vec3Node;
  /** Sun light reaching the relief (joints shadowed by the bricks beside them), or null without self-shadowing. */
  readonly shadow: FloatNode | null;
  /** Sky-light occlusion of the relief's low points (joints, pits), or null without relief. */
  readonly occlusion: FloatNode | null;
  /** World-space normal offset the maps add (already scaled by bump and fade), for materials with their own normal. */
  readonly perturb: Vec3Node;
}

export interface SurfaceOptions {
  /** Forces one projection (the ground's: 1) for flat surfaces such as roads. */
  readonly onlyAxis?: 0 | 1 | 2;
  /** Parallax from the height map (ADR-046): a march on `full`, one offset tap on `lite`. */
  readonly relief?: boolean;
  /**
   * One projection of the caller's own (the city facades' wall-aligned frame): a single albedo + normal tap on every
   * level. Linear in the position, like the box projections. Not combined with `relief`.
   */
  readonly projection?: Projection;
  /** Caps of walls take the `wall` look too (landmarks). Not on terrain: a slope also stands above its floor. */
  readonly wallCaps?: boolean;
}

/**
 * Detail nodes for texture layer `layer` (a float node; < 0 = untextured). Fades to no detail by `fadeEnd`, where mips
 * flatten it anyway.
 */
export function surfaceNodes(
  tex: SurfaceTextures,
  layer: FloatNode,
  level: SurfaceLevel,
  fallbackRoughness: FloatNode,
  options: SurfaceOptions = {},
): SurfaceNodes {
  const cfg = SURFACE_TEXTURES;
  const { onlyAxis } = options;
  const index = max(layer, 0).toInt();
  const perLayer = (values: number[]): FloatNode => uniformArray<'float'>(values, 'float').element(index);
  const tile = perLayer(cfg.layers.map((l) => l.tile));
  // The geometry's normal (flipped on back faces: the landmarks draw both sides), not `normalWorld`: outside the
  // normal pass that one is the material's own perturbed normal, and the projections must follow the surface.
  const n = normalize(negateOnBackSide(normalWorldGeometry));
  const field = fieldAt();
  // Walls of a layer with a `wall` look (mud plaster vs mud lanes): 1 on vertical faces and on the caps of walls that
  // stand above the floor around them (else a low wall's top kept the dark earth: a seam), 0 on floors and roofs.
  const vertical = float(1).sub(smoothstep(0.3, 0.7, abs(n.y)));
  const wallness = options.wallCaps
    ? max(vertical, smoothstep(cfg.wallCap[0], cfg.wallCap[1], positionWorld.y.sub(field.floor)).mul(field.inside))
    : vertical;
  const strength = mix(
    perLayer(cfg.layers.map((l) => l.detail)),
    perLayer(cfg.layers.map((l) => l.wall?.detail ?? l.detail)),
    wallness,
  );
  const tintOf = (c: 0 | 1 | 2) => perLayer(cfg.layers.map((l) => l.wall?.tint[c] ?? 1));
  const wallTint = vec3(tintOf(0), tintOf(1), tintOf(2));
  const bump = perLayer(cfg.layers.map((l) => l.bump));
  const dist = distance(cameraPosition, positionWorld);
  const near = float(1).sub(smoothstep(cfg.fadeEnd * 0.4, cfg.fadeEnd, dist));
  const on = step(0, layer).mul(near);
  const proj = projections(n);
  const ground = rotatedGround();
  // Positions in tile units, and their screen derivatives: every tap below takes its mip from these, so a parallax
  // offset that jumps between neighbouring pixels (at the edge of a brick) never jumps to a blurry mip.
  const p0 = positionWorld.div(tile);
  const gx = dFdx(p0);
  const gy = dFdy(p0);

  // Everything that leads to a texture coordinate or its derivatives stays branch-free arithmetic: three compiles a
  // `select` with non-trivial operands into if / else, and dFdx inside a divergent branch is undefined (on Medium it
  // gave every wall not facing x the coarsest mip, i.e. no texture).
  let w: Vec3Node = pow(abs(n), vec3(4));
  const ox = onlyAxis !== undefined ? float(onlyAxis === 0 ? 1 : 0) : step(max(w.y, w.z), w.x);
  const oy = onlyAxis !== undefined ? float(onlyAxis === 1 ? 1 : 0) : float(1).sub(ox).mul(step(w.z, w.y));
  const one: Vec3Node = vec3(ox, oy, float(1).sub(ox).sub(oy));
  if (onlyAxis !== undefined || level === 'lite') w = one;
  else w = w.div(w.x.add(w.y).add(w.z));
  const pick2 = (a: Vec2Node, b: Vec2Node, c: Vec2Node): Vec2Node => a.mul(one.x).add(b.mul(one.y)).add(c.mul(one.z));
  const pick3 = (a: Vec3Node, b: Vec3Node, c: Vec3Node): Vec3Node => a.mul(one.x).add(b.mul(one.y)).add(c.mul(one.z));
  // Ground anti-tiling (full only): a second, rotated and rescaled copy shows through world-space blobs, so a sett or
  // a patch of mud never lines up in rows across a square. Walls keep one copy: brick courses must stay level.
  // Regular patterns (setts) opt out (`antiTile` 0): their turned copy read as a double pattern where it blended.
  const blend =
    level === 'full'
      ? smoothstep(-0.2, 0.2, mx_noise_float(positionWorld.xz.mul(cfg.variation.blendScale))).mul(
          perLayer(cfg.layers.map((l) => l.antiTile)),
        )
      : null;

  let p: Vec3Node = p0;
  let shadow: FloatNode | null = null;
  let occlusion: FloatNode | null = null;
  if (options.relief) {
    const r = cfg.relief;
    const view = normalize(positionWorld.sub(cameraPosition));
    const cosV = dot(view, n).negate();
    // No parallax far off (it is sub-pixel there) or at grazing angles (where a march would swim).
    const fade = on
      .mul(float(1).sub(smoothstep(r.fadeStart, r.fadeEnd, dist)))
      .mul(smoothstep(r.grazing[0], r.grazing[1], cosV));
    const depth = perLayer(cfg.layers.map((l) => l.relief))
      .mul(fade)
      .div(tile);
    // The height comes from the projection the surface faces most (and on the ground from whichever copy shows
    // more): one tap a step. Linear, so a ray is its start uv plus a uv step.
    const heightUv = (q: Vec3Node): Vec2Node => {
      const uv = pick2(proj[0].uv(q), proj[1].uv(q), proj[2].uv(q));
      return blend ? mix(uv, ground.uv(q), step(0.5, blend).mul(one.y)) : uv;
    };
    const hdx = heightUv(gx);
    const hdy = heightUv(gy);
    const height = (uv: Vec2Node): FloatNode => texture(tex.height, uv).depth(index).grad(hdx, hdy).r;
    const uv0 = heightUv(p0);
    // Sky-light occlusion from the depth share, divided by its value at the layer's mean depth: the average stays 1.
    const mean = float(1).sub(perLayer(cfg.layers.map((l) => l.heightMean)));
    const cavity = (share: FloatNode): FloatNode =>
      mix(
        float(1),
        float(1)
          .sub(share.mul(r.cavity))
          .div(float(1).sub(mean.mul(r.cavity))),
        on,
      );
    if (level === 'full') {
      // Parallax occlusion: step down the view ray through the relief slab (top = the mesh surface, bottom =
      // `relief` below it); the first step below the height field, refined linearly against the step before it.
      const ray = view.mul(depth.div(max(cosV, 0.05)));
      const uvRay = heightUv(ray);
      const ts: number[] = [];
      const gaps: FloatNode[] = [];
      for (let i = 0; i < r.steps; i++) {
        const t = i / (r.steps - 1);
        ts.push(t);
        // Depth of the height field below the top minus the ray's, as shares of the slab: < 0 = the ray is inside.
        // (Step 0 is the top itself, gap >= 0, so a height of 1 there hits at once through step 1's crossing.)
        gaps.push(
          float(1)
            .sub(height(uv0.add(uvRay.mul(t))))
            .sub(t),
        );
      }
      let hit: FloatNode = float(1);
      for (let i = r.steps - 1; i >= 1; i--) {
        const [g0, g1] = [gaps[i - 1] as FloatNode, gaps[i] as FloatNode];
        const [t0, t1] = [ts[i - 1] as number, ts[i] as number];
        const crossing = step(0, g0).mul(float(1).sub(step(0, g1)));
        hit = mix(
          hit,
          g0
            .div(max(g0.sub(g1), 1e-4))
            .mul(t1 - t0)
            .add(t0),
          crossing,
        );
      }
      p = p0.add(ray.mul(hit));
      // The hit's depth share is the height there whatever the fade (a zero-length ray lands at 1 - height).
      occlusion = cavity(hit);
      if (r.shadowSteps > 0) {
        // Self-shadow: from the hit towards the sun, up to the top of the slab; the deepest an occluder rises above
        // that light ray darkens the sun on this pixel (joints beside lit bricks at a low sun).
        const sun = SKY.sunDir;
        const cosL = dot(sun, n);
        const uvSun = heightUv(sun.mul(depth.mul(hit).div(max(cosL, 0.15))));
        const uvHit = uv0.add(uvRay.mul(hit));
        let occluded: FloatNode = float(0);
        for (let k = 1; k <= r.shadowSteps; k++) {
          const s = k / r.shadowSteps;
          const above = hit.mul(1 - s).sub(float(1).sub(height(uvHit.add(uvSun.mul(s)))));
          occluded = max(occluded, above);
        }
        const lit = float(1).sub(clamp(occluded.mul(r.shadowSharpness), 0, 1));
        shadow = mix(float(1), lit, fade.mul(step(0, cosL))).toVar('reliefSun');
      }
    } else {
      // Offset parallax with offset limiting: one height tap, shifted along the view's slide over the surface.
      const slide = view.sub(n.mul(dot(view, n)));
      const low = float(1).sub(height(uv0));
      p = p0.add(slide.mul(low.mul(depth)));
      occlusion = cavity(low);
    }
  }

  const tap = (pr: Projection): [Node<'vec4'>, Vec3Node] => {
    const uv = pr.uv(p);
    const dx = pr.uv(gx);
    const dy = pr.uv(gy);
    const t = texture(tex.normal, uv).depth(index).grad(dx, dy);
    return [
      texture(tex.albedo, uv).depth(index).grad(dx, dy),
      pr.tangent.mul(t.r.mul(2).sub(1)).add(pr.bitangent.mul(t.a.mul(2).sub(1))),
    ];
  };
  let albedo: Node<'vec4'>;
  let perturb: Vec3Node;
  if (options.projection) {
    [albedo, perturb] = tap(options.projection);
  } else if (onlyAxis === undefined && level === 'lite') {
    // Lite: pick the uv/frame of the dominant axis before sampling, so it stays one albedo + one normal tap.
    [albedo, perturb] = tap({
      uv: (q) => pick2(proj[0].uv(q), proj[1].uv(q), proj[2].uv(q)),
      tangent: pick3(proj[0].tangent, proj[1].tangent, proj[2].tangent),
      bitangent: pick3(proj[0].bitangent, proj[1].bitangent, proj[2].bitangent),
    });
  } else {
    let a: Node<'vec4'> | null = null;
    let d: Vec3Node | null = null;
    for (const i of onlyAxis !== undefined ? [onlyAxis] : [0, 1, 2]) {
      const wi = i === 0 ? w.x : i === 1 ? w.y : w.z;
      let [s, pt] = tap(proj[i] as Projection);
      if (i === 1 && blend) {
        const [s2, pt2] = tap(ground);
        s = mix(s, s2, blend);
        pt = mix(pt, pt2, blend);
      }
      a = a === null ? s.mul(wi) : a.add(s.mul(wi));
      d = d === null ? pt.mul(wi) : d.add(pt.mul(wi));
    }
    albedo = a as Node<'vec4'>;
    perturb = d as Vec3Node;
  }
  const amount = on.mul(strength);
  // The albedo layer is a detail map with mean linear luminance 0.5 (build_surfaces.py); `detail` above 1
  // extrapolates, i.e. raises the photo's contrast. A slow world-space noise varies the brightness by a few per cent
  // so a long wall or square does not read as one repeated photo.
  const macro = float(1).add(
    mx_noise_float(positionWorld.mul(cfg.variation.macroScale)).mul(cfg.variation.macroStrength).mul(on),
  );
  const dirt = grime(n, field).mul(on);
  const color = clamp(mix(vec3(1), albedo.rgb.mul(2), amount), 0.05, 2.5)
    .mul(macro)
    .mul(mix(vec3(1), wallTint, wallness.mul(on)))
    .mul(mix(vec3(1), vec3(...GRIME.tint), dirt));
  const roughness = clamp(mix(fallbackRoughness, albedo.a, min(amount, 1)).add(dirt.mul(0.3)), 0.05, 1);
  // World to view by the camera alone: `transformNormalToView` would also apply the mesh's model matrix, i.e. turn
  // this world-space normal a second time on any landmark placed with a heading.
  const offset = perturb.mul(bump).mul(on);
  const normal = transformDirection(normalize(n.add(offset)), cameraViewMatrix);
  return { color, roughness, normal, shadow, occlusion, perturb: offset };
}

interface FieldSample {
  /** Floor level (m) around this point. */
  readonly floor: FloatNode;
  /** How much higher the tallest thing nearby stands (0..1 of `GRIME.wallHeight`). */
  readonly wallNear: FloatNode;
  /** 1 inside the field's window, fading to 0 at its edge. */
  readonly inside: FloatNode;
}

function fieldAt(): FieldSample {
  const at = positionWorld.xz.sub(groundField.origin).div(groundField.size);
  const s = groundField.node.sample(at);
  const inside = float(1).sub(smoothstep(0.42, 0.5, max(abs(at.x.sub(0.5)), abs(at.y.sub(0.5)))));
  return { floor: s.r, wallNear: s.g, inside };
}

/**
 * Dirt (0..1) at the foot of walls and on the floor beside them (ADR-045), from the ray-cast ground field: a wall
 * fragment within `band` m of the floor level around it, or an up-facing fragment the field marks as next to a wall,
 * broken up by world noise. Outside the field's window it fades to nothing.
 */
function grime(n: Vec3Node, field: FieldSample): FloatNode {
  const g = GRIME;
  const wall = float(1)
    .sub(smoothstep(0, g.band, positionWorld.y.sub(field.floor)))
    .mul(float(1).sub(abs(n.y)));
  const floor = field.wallNear.mul(smoothstep(0.6, 0.9, n.y)).mul(g.floor);
  const patches = clamp(mx_noise_float(positionWorld.mul(g.noiseScale)).mul(0.6).add(0.7), 0, 1);
  return max(wall, floor).mul(patches).mul(field.inside).mul(g.strength);
}

/**
 * Texture layer of a landmark triangle: its exported class (a normalized u8) minus one (class 0 = untextured → -1).
 * Flat, from one vertex: interpolated across a triangle whose corners differ, the id ran through every layer in
 * between and painted concentric bands of unrelated textures.
 */
export function landmarkLayer(): FloatNode {
  return varying(floor(attribute('_class', 'float').mul(255).add(0.5)).sub(1)).setInterpolation(
    InterpolationSamplingType.FLAT,
  );
}

/** Applies surface detail on top of a material's existing colour / roughness nodes. */
export function applySurface(
  material: MeshStandardNodeMaterial,
  base: { readonly color: Vec3Node; readonly roughness: FloatNode },
  nodes: SurfaceNodes,
): void {
  const self = nodes.shadow;
  // The self-shadow is computed once, in the colour pass, and the shadow hook below reads that variable: the factor
  // here is exactly 1 and only makes the colour pass evaluate it first. Referenced from the hook alone, three re-ran
  // the whole march inside each shadow cascade's branch, where it came out wrong (walls 100-250 m off went dark).
  material.colorNode = base.color.mul(nodes.color).mul(self ? self.mul(0).add(1) : float(1));
  material.roughnessNode = nodes.roughness;
  material.normalNode = nodes.normal;
  // Self-shadow dims only the sun (the shadow-casting light), not the sky light: a joint at a low sun goes dark
  // the way the cast shadows do, not black.
  // three calls it with the light's shadow node (ShadowNode.setup); its typings declare no parameter, hence the
  // rest form.
  material.receivedShadowNode = self
    ? (...received: FloatNode[]): Node => {
        const [shadow] = received;
        if (!shadow) throw new Error('receivedShadowNode: called without the shadow node');
        return shadow.mul(self);
      }
    : null;
  // Joints and pits see less sky: in the shade, where neither the sun's self-shadow nor the normals show, the relief
  // still reads.
  material.aoNode = nodes.occlusion;
  material.needsUpdate = true;
}
