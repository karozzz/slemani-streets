import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  cos,
  cross,
  distance,
  dot,
  float,
  floor,
  fract,
  fwidth,
  max,
  min,
  mix,
  normalView,
  normalWorldGeometry,
  normalize,
  positionView,
  positionWorld,
  select,
  sign,
  sin,
  smoothstep,
  step,
  vec2,
  vec3,
  vertexColor,
} from 'three/tsl';
import { SURFACE_TEXTURES } from '../../content/surfaceTextures';
import type { TerrainLook } from '../../content/terrain';
import { GROUND_ATTRIBUTE } from '../../engine/render/TerrainMesh';
import { gridLine } from './proceduralNodes';
import { surfaceNodes, type SurfaceLevel, type SurfaceTextures } from './SurfaceDetail';
import { hexToLinear, type Rgb } from './terrainTint';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/** Cheap 2D hash; inputs are wrapped first so large world coordinates keep full float precision. */
export function hash2(a: FloatNode, b: FloatNode): FloatNode {
  const wa = fract(a.div(289)).mul(289);
  const wb = fract(b.div(289)).mul(289);
  return fract(sin(dot(vec2(wa, wb), vec2(12.9898, 78.233))).mul(43758.5453));
}

/** Smooth value noise in [0, 1) (four hashes). */
export function valueNoise(x: FloatNode, y: FloatNode): FloatNode {
  const ix = floor(x);
  const iy = floor(y);
  const fx = fract(x);
  const fy = fract(y);
  const ux = fx.mul(fx).mul(float(3).sub(fx.mul(2)));
  const uy = fy.mul(fy).mul(float(3).sub(fy.mul(2)));
  const a = hash2(ix, iy);
  const b = hash2(ix.add(1), iy);
  const c = hash2(ix, iy.add(1));
  const d = hash2(ix.add(1), iy.add(1));
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

const rgb = (c: Rgb): Vec3Node => vec3(c[0], c[1], c[2]);

/** Large-scale colour patches shared by the terrain and the grass tufts so both vary together. */
export interface GroundPatterns {
  /** Macro brightness / dryness noises at (x, z): `macro` mixes both octaves, `dry` is the finer one. */
  macro(x: FloatNode, z: FloatNode): { readonly macro: FloatNode; readonly dry: FloatNode };
  /** Grass colour from a base colour: macro brightness, dry patches and lush clumps (`meso` in [0, 1)). */
  vegetation(base: Vec3Node, macro: FloatNode, dry: FloatNode, meso: FloatNode): Vec3Node;
  /** Dirt-patch mask on grass. */
  dirt(dry: FloatNode, meso: FloatNode): FloatNode;
  /** Weed-patch mask on urban earth. */
  weeds(dry: FloatNode, meso: FloatNode): FloatNode;
  /** Field colour and greenness of the field containing (x, z), plus distance (m) to its edge. */
  field(x: FloatNode, z: FloatNode): { readonly color: Vec3Node; readonly green: FloatNode; readonly edge: FloatNode };
  readonly colors: {
    readonly weeds: Vec3Node;
    readonly dirt: Vec3Node;
    readonly rock: Vec3Node;
    readonly rockDark: Vec3Node;
  };
}

export function groundPatterns(look: TerrainLook): GroundPatterns {
  const d = look.detail;
  const dryGrass = rgb(hexToLinear(look.dryGrass));
  const lushGrass = rgb(hexToLinear(look.lushGrass));
  const fields = look.fields.map((f) => ({ color: rgb(hexToLinear(f.color)), green: f.green }));
  const ca = Math.cos(look.fieldAngle);
  const sa = Math.sin(look.fieldAngle);
  const [fw, fh] = look.fieldSize;
  return {
    macro(x, z) {
      const n1 = valueNoise(x.div(d.macro[0]), z.div(d.macro[0]));
      const dry = valueNoise(x.div(d.macro[1]).add(17.3), z.div(d.macro[1]).sub(9.1));
      return { macro: n1.mul(0.6).add(dry.mul(0.4)), dry };
    },
    vegetation(base, macro, dry, meso) {
      let c: Vec3Node = base.mul(macro.mul(0.44).add(0.78));
      c = mix(c, dryGrass, smoothstep(0.6, 0.92, dry).mul(0.5));
      c = mix(c, lushGrass, smoothstep(0.5, 0.85, meso).mul(0.4));
      return c;
    },
    dirt(dry, meso) {
      return smoothstep(0.76, 0.84, dry.mul(0.6).add(meso.mul(0.4)));
    },
    weeds(dry, meso) {
      return smoothstep(0.48, 0.66, meso.mul(0.45).add(dry.mul(0.55)));
    },
    field(x, z) {
      const u = x.mul(ca).add(z.mul(sa)).div(fw);
      const v = z.mul(ca).sub(x.mul(sa)).div(fh);
      const pick = hash2(floor(u), floor(v).add(31));
      const last = fields[fields.length - 1] ?? { color: lushGrass, green: 1 };
      let color: Vec3Node = last.color;
      let green: FloatNode = float(last.green);
      for (let i = fields.length - 2; i >= 0; i--) {
        const f = fields[i];
        if (!f) continue;
        const below = pick.lessThan((i + 1) / fields.length);
        color = select(below, f.color, color);
        green = select(below, float(f.green), green);
      }
      const eu = min(fract(u), float(1).sub(fract(u))).mul(fw);
      const ev = min(fract(v), float(1).sub(fract(v))).mul(fh);
      return { color, green, edge: min(eu, ev) };
    },
    colors: {
      weeds: rgb(hexToLinear(look.weeds)),
      dirt: rgb(hexToLinear(look.dirt)),
      rock: rgb(hexToLinear(look.mountain.rock)),
      rockDark: rgb(hexToLinear(look.mountain.rockDark)),
    },
  };
}

/**
 * Perturbs the view-space geometry normal by the gradient of a world-space height field `h` (metres), using screen
 * derivatives (Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU") without normalising the position
 * derivatives, so the bump has its true metric slope at any distance.
 */
function bumpNormal(h: FloatNode): Vec3Node {
  const sx = positionView.dFdx();
  const sy = positionView.dFdy();
  const n = normalView;
  const r1 = cross(sy, n);
  const r2 = cross(n, sx);
  const det = dot(sx, r1);
  const grad = sign(det).mul(h.dFdx().mul(r1).add(h.dFdy().mul(r2)));
  return normalize(abs(det).mul(n).sub(grad));
}

/**
 * Procedural ground material for the streamed terrain chunks and the far terrain. Base colour and detail weights
 * come from the vertices (TerrainMesh / terrainTint); the shader adds macro colour patches, grass clumps, dirt and
 * weed patches, fields with furrows, slope rock with strata and (high detail) micro grain with a bump normal, all in
 * world space. High detail: 4 value noises + 3 hashes (field, speckle, slab); low detail: 3 value noises + 1 hash
 * (field), no bump and no slab joints.
 */
export function createTerrainMaterial(look: TerrainLook, high: boolean): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
  material.name = 'terrain';
  applyTerrainDetail(material, look, high);
  return material;
}

/** The surface texture arrays and how many taps the tier spends on them (ADR-044), for the landmark ground. */
export interface TerrainSurface {
  readonly textures: SurfaceTextures;
  readonly level: SurfaceLevel;
}

/**
 * Rebuilds the material's nodes for the given detail level (a shader recompile, done on tier changes only). With
 * `surface`, landmark ground (a `groundColor` area, marked by negative weeds) and the bare share of the city's ground
 * also take the earth photo.
 */
export function applyTerrainDetail(
  material: MeshStandardNodeMaterial,
  look: TerrainLook,
  high: boolean,
  surface: TerrainSurface | null = null,
): void {
  const d = look.detail;
  const pat = groundPatterns(look);
  const p = positionWorld;
  const dist = distance(cameraPosition, p);
  const w = attribute(GROUND_ATTRIBUTE, 'vec4');
  const veg = w.x;
  const paved = w.y;
  const farm = w.z;
  const water = w.w;
  const bare = max(float(0), float(1).sub(veg).sub(paved).sub(farm).sub(water));
  const base = vertexColor().rgb;
  const weedShare = max(vertexColor().a, 0);

  const { macro, dry } = pat.macro(p.x, p.z);
  const meso = valueNoise(p.x.div(d.meso), p.z.div(d.meso));
  const microFade = float(1).sub(smoothstep(d.microFade[0], d.microFade[1], dist));
  const micro = high ? valueNoise(p.x.div(d.micro), p.z.div(d.micro).add(5.7)) : float(0.5);
  // Fine soil / blade speckle (one hash, ~5 cm cells) only right in front of the camera.
  const speckle = high
    ? hash2(floor(p.x.div(0.05)), floor(p.z.div(0.05)))
        .sub(0.5)
        .mul(float(1).sub(smoothstep(d.speckleFade[0], d.speckleFade[1], dist)))
        .mul(0.14)
    : float(0);
  const grain = mix(float(1), micro.mul(0.4).add(0.8), microFade).add(speckle);

  // Grass, parks, mountain scrub.
  let vegC = pat.vegetation(base, macro, dry, meso);
  vegC = mix(vegC, pat.colors.dirt.mul(macro.mul(0.2).add(0.9)), pat.dirt(dry, meso).mul(0.85));
  vegC = vegC.mul(grain);

  // Urban / bare earth with patchy weeds and gravel grain.
  let earthC: Vec3Node = base.mul(macro.mul(0.3).add(0.85)).mul(meso.mul(0.12).add(0.94));
  earthC = mix(earthC, pat.colors.weeds.mul(macro.mul(0.3).add(0.85)), pat.weeds(dry, meso).mul(0.8).mul(weedShare));
  earthC = earthC.mul(grain);

  // Fields: one crop per parcel, weedy margins, furrows that fade with distance.
  const field = pat.field(p.x, p.z);
  const furrowV = p.z.mul(Math.cos(look.fieldAngle)).sub(p.x.mul(Math.sin(look.fieldAngle)));
  const furrows = sin(furrowV.mul((2 * Math.PI) / 0.9))
    .mul(float(1).sub(smoothstep(25, 70, dist)))
    .mul(0.07);
  let farmC: Vec3Node = mix(field.color, base, 0.2).mul(macro.mul(0.25).add(0.88)).mul(float(1).sub(furrows));
  farmC = mix(pat.colors.weeds, farmC, smoothstep(1, 3.5, field.edge));
  farmC = farmC.mul(grain);

  // Paved yards and plazas: concrete slabs with faint joints (world axes), fading with the micro grain. A fine
  // layer, so low detail drops it like the micro grain.
  let pavedC: Vec3Node = base.mul(meso.mul(0.16).add(0.9));
  if (high) {
    const slab = d.slab;
    const slabAa = dist.mul(0.003).add(0.008).div(slab.size);
    const slabJoint = max(
      gridLine(p.x.div(slab.size), slab.joint / 2 / slab.size, slabAa),
      gridLine(p.z.div(slab.size), slab.joint / 2 / slab.size, slabAa),
    ).mul(microFade);
    const slabTone = mix(
      float(1),
      hash2(floor(p.x.div(slab.size)), floor(p.z.div(slab.size)))
        .sub(0.5)
        .mul(slab.tone)
        .add(1),
      microFade,
    );
    pavedC = pavedC.mul(slabTone).mul(float(1).sub(slabJoint.mul(slab.dark)));
  }
  pavedC = pavedC.mul(grain);
  const waterC = base.mul(macro.mul(0.18).add(0.91));

  let color: Vec3Node = earthC
    .mul(bare)
    .add(vegC.mul(veg))
    .add(farmC.mul(farm))
    .add(pavedC.mul(paved))
    .add(waterC.mul(water));

  // Steep faces turn to grey limestone outcrops (patchy on moderate slopes) with strata bands.
  const steep = float(1)
    .sub(normalWorldGeometry.y)
    .mul(macro.mul(1.2).add(meso.mul(0.4)).add(0.4));
  // Landmark ground (a `groundColor` area, marked by negative weeds; the marker -1 fades to the neighbours' 0..1
  // across one grid cell). The Citadel tell is fill earth, not limestone: no outcrops or strata there.
  const landmarkGround = clamp(vertexColor().a.negate(), 0, 1);
  const rockMask = smoothstep(d.rockSteepness[0], d.rockSteepness[1], steep)
    .mul(float(1).sub(paved).sub(water))
    .mul(float(1).sub(landmarkGround));
  // Smooth periodic strata (no wrap jump), fading with distance and where the bands get thinner than a pixel.
  const strataS = p.y.div(d.strata).add(meso.mul(0.6)).add(macro.mul(1.5));
  const strataBand = sin(strataS.mul(2 * Math.PI))
    .mul(0.5)
    .add(0.5);
  const strataFade = float(1)
    .sub(smoothstep(d.strataFade[0], d.strataFade[1], dist))
    .mul(clamp(float(1).sub(fwidth(strataS).mul(2)), 0, 1));
  const strata = strataBand.sub(0.5).mul(strataFade).add(0.5);
  const rockC = mix(pat.colors.rock, pat.colors.rockDark, meso.mul(0.6).add(dry.mul(0.4)))
    .mul(strata.mul(0.18).add(0.82))
    .mul(grain);
  color = mix(color, rockC, rockMask);

  let roughness: FloatNode = mix(float(0.96), float(0.25), water);
  let normal: Vec3Node | null = null;
  if (high) {
    const bumpFade = float(1).sub(smoothstep(d.bumpFade[0], d.bumpFade[1], dist));
    const soft = float(1).sub(paved).sub(water);
    const h = meso
      .mul(0.05)
      .add(micro.mul(0.045).mul(microFade))
      .add(strataBand.mul(strataFade).mul(0.12).mul(rockMask))
      .add(
        cos(furrowV.mul((2 * Math.PI) / 0.9))
          .mul(0.03)
          .mul(farm),
      )
      .mul(soft)
      .mul(bumpFade)
      .mul(d.bump);
    normal = bumpNormal(h);
  }
  if (surface) {
    // Landmark ground: the earth photo (packed earth and gravel) in world space, triplanar on High so the steep
    // flanks of the mound do not stretch it. The shader samples it everywhere (no branch around texture taps); only
    // the marked ground shows it. The flanks also get light/dark patches and dry scrub, which do not fade with
    // distance: from the park the photo itself has averaged out.
    const g = SURFACE_TEXTURES.ground;
    // City lots, yards and verges (the bare share) take the photo too, without the mound's patches and scrub; the
    // taps are paid on every terrain pixel anyway.
    // Lawns and park grass (the vegetation share, off the mound and the rock) take the grass photo: one tap set
    // still, the layer switching per pixel where vegetation dominates.
    const lawn = veg.mul(float(1).sub(landmarkGround)).mul(float(1).sub(rockMask));
    const ground = max(max(landmarkGround, bare.mul(g.lots)), lawn.mul(g.lawns));
    const flank = smoothstep(0.03, 0.15, float(1).sub(normalWorldGeometry.y));
    const patch = valueNoise(p.x.div(g.patchSize), p.z.div(g.patchSize))
      .mul(0.65)
      .add(valueNoise(p.x.div(g.patchSize / 3).add(4.3), p.z.div(g.patchSize / 3).sub(2.9)).mul(0.35));
    const scrub = smoothstep(0.45, 0.65, valueNoise(p.x.div(g.scrubSize).sub(8.1), p.z.div(g.scrubSize).add(3.7))).mul(
      mix(float(g.scrubTop), float(g.scrubFlank), flank),
    );
    let earth: Vec3Node = color.mul(
      patch
        .sub(0.5)
        .mul(2 * g.patchStrength)
        .mul(flank)
        .add(1),
    );
    earth = mix(earth, rgb(hexToLinear(look.dryGrass)).mul(macro.mul(0.3).add(0.75)), scrub.mul(0.7));
    const layer = mix(float(g.layer), float(g.lawnLayer), step(max(bare, landmarkGround), lawn));
    const s = surfaceNodes(surface.textures, layer, surface.level, roughness);
    color = mix(color, mix(color, earth, landmarkGround).mul(s.color), ground);
    roughness = mix(roughness, s.roughness, ground);
    normal = normalize(mix(normal ?? normalView, s.normal, ground));
  }
  material.colorNode = color;
  material.roughnessNode = roughness;
  material.normalNode = normal;
  material.needsUpdate = true;
}
