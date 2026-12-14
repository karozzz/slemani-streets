import { MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cameraWorldMatrix,
  clamp,
  dFdx,
  dFdy,
  distance,
  dot,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  normalWorldGeometry,
  normalize,
  positionView,
  positionWorld,
  select,
  smoothstep,
  step,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from 'three/tsl';
import { wetGround } from './wetGround';
import { SIDEWALK_BAKED, STREET_SURFACES } from '../../content/streetSurfaces';
import { SURFACE_TEXTURES } from '../../content/surfaceTextures';
import {
  bumpNormal,
  gridLine,
  hash2,
  inRange,
  palette,
  valueNoise,
  type FloatNode,
  type Rgb,
  type Vec2Node,
  type Vec3Node,
} from './proceduralNodes';
import { surfaceNodes, wallTangent } from './SurfaceDetail';
import type { TerrainSurface } from './TerrainMaterial';

const LOOK = STREET_SURFACES;
/** Size of the local cells the sidewalk pattern is laid out in (metres). */
const LOCAL_CELL = 16;

function rgb(c: Rgb): Vec3Node {
  return vec3(c[0], c[1], c[2]);
}

/** Thin band mask centred on `centre` with half width `half` (metres), anti-aliased over `aa`. */
function band(x: FloatNode, centre: FloatNode | number, half: number, aa: FloatNode): FloatNode {
  const d = abs(x.sub(centre));
  return float(1).sub(smoothstep(float(half), aa.add(half), d));
}

/** Fine-detail fade with camera distance. */
function fineFade(dist: FloatNode): FloatNode {
  return float(1).sub(smoothstep(LOOK.fineFade[0], LOOK.fineFade[1], dist));
}

/**
 * Paving in street-aligned coordinates (`along`, `across`, metres): running-bond interlocking pavers in a field
 * colour with accent bands (plus the `border` mask, e.g. the row along the curb), or grooved square cement tiles
 * in older areas. Returns colour and relief (metres).
 */
function paving(
  along: FloatNode,
  across: FloatNode,
  base: Vec3Node,
  area: FloatNode,
  dist: FloatNode,
  aa: FloatNode,
  border: FloatNode,
): { color: Vec3Node; height: FloatNode } {
  const sw = LOOK.sidewalk;
  const fine = fineFade(dist);
  // Interlocking pavers, running bond (every other row shifted half a paver).
  const row = floor(across.div(sw.paver[1]));
  const pu = along.div(sw.paver[0]).add(row.mul(0.5));
  const paverId = floor(pu);
  const joint = max(
    gridLine(across.div(sw.paver[1]), 0.05, aa.div(sw.paver[1])),
    gridLine(pu, 0.025, aa.div(sw.paver[0])),
  );
  const field = palette(sw.paverField, hash2(area, 41));
  const accent = palette(sw.paverAccent, hash2(area, 43));
  // Accent rows: a band every `accentEvery` metres along the street, two pavers wide.
  const accentBand = max(step(fract(along.div(sw.accentEvery)), (sw.paver[0] * 2) / sw.accentEvery), border);
  const paverTone = hash2(paverId, row).mul(0.14).add(0.92);
  const broken = step(hash2(paverId.add(7.1), row), sw.broken);
  let paver: Vec3Node = mix(field, accent, accentBand).mul(paverTone);
  paver = mix(paver, paver.mul(0.78), broken);
  paver = mix(paver, paver.mul(0.62), joint.mul(fine));
  // Older grooved cement tiles (square, with a cross groove pattern).
  const tu = along.div(sw.tile);
  const tv = across.div(sw.tile);
  const tileJoint = max(gridLine(tu, 0.02, aa.div(sw.tile)), gridLine(tv, 0.02, aa.div(sw.tile)));
  const groove = max(
    gridLine(tu.mul(4), 0.04, aa.mul(4).div(sw.tile)),
    gridLine(tv.mul(4), 0.04, aa.mul(4).div(sw.tile)),
  );
  const tileTone = hash2(floor(tu), floor(tv)).mul(0.1).add(0.93);
  const tile = base
    .mul(tileTone)
    .mul(mix(float(1), float(0.7), tileJoint.mul(fine)))
    .mul(mix(float(1), float(0.88), groove.mul(fine)));
  const isTile = step(hash2(area, 47), sw.tileAreas);
  const stain = valueNoise(along.div(3), across.div(3)).mul(0.16).add(0.87);
  const color = mix(paver, tile, isTile).mul(stain);
  const height = mix(
    joint.mul(-0.006).sub(broken.mul(0.008)),
    tileJoint.mul(-0.005).sub(groove.mul(0.002)),
    isTile,
  ).mul(fine);
  return { color, height };
}

/**
 * Road surface material. The `_road` attribute = (lateral −1..1, along / 4096, width / 32 (negative = paving),
 * near-junction flag). Draws aggregate grain, repair patches, cracks, tyre-darkened wheel tracks, oil drips,
 * dusty gutters, worn centre lines (dashed on 2-lane roads, double solid on 4+ lanes), dashed lane dividers,
 * solid edge lines on major roads and none inside junctions; footpaths get street-aligned pavers.
 */
export function createRoadMaterial(): MeshStandardNodeMaterial {
  const road = attribute('_road', 'vec4');
  const lateral = road.x;
  const along = road.y.mul(4096);
  const code = road.z.mul(32);
  const isPaving = step(code, float(0));
  const width = abs(code);
  const hw = width.mul(0.5);
  const x = lateral.mul(hw);
  const p = positionWorld;
  const dist = distance(cameraPosition, p);
  const aa = dist.mul(0.0025).add(0.01);
  const fine = fineFade(dist);
  // Inside junctions the ribbons of all roads overlap: ribbon-relative detail (patches, cracks, gutters, tracks)
  // is masked there so only world-space noise is drawn and overlapping ribbons render identically.
  const open = float(1).sub(road.w);
  const markFade = float(1)
    .sub(smoothstep(90, 220, dist))
    .mul(open);
  const a = LOOK.asphalt;

  const base = vertexColor().rgb;
  // Aggregate grain (two scales) and large tonal variation.
  // Grain on rotated axes so no grid shows; bright aggregate specks close up.
  const qx = p.x.mul(0.8).add(p.z.mul(0.6));
  const qz = p.z.mul(0.8).sub(p.x.mul(0.6));
  const speck = step(0.93, hash2(floor(qx.div(a.grain[0] * 0.4)), floor(qz.div(a.grain[0] * 0.4))));
  const grainFine = valueNoise(qx.div(a.grain[0]), qz.div(a.grain[0]));
  const grainCoarse = valueNoise(qz.div(a.grain[1]), qx.div(a.grain[1]))
    .mul(0.5)
    .add(valueNoise(qx.div(0.9), qz.div(0.9)).mul(0.5));
  const tone = valueNoise(p.x.div(6), p.z.div(6));
  let asphalt: Vec3Node = base.mul(tone.mul(0.2).add(0.9));
  const grainNear = float(1).sub(smoothstep(4, 12, dist));
  asphalt = asphalt.mul(mix(float(1), grainCoarse.mul(0.12).add(0.94), fine));
  asphalt = asphalt.mul(mix(float(1), grainFine.mul(0.08).add(0.96).add(speck.mul(0.05)), grainNear));

  // Rectangular repair patches in 7 m cells along the road, one lane wide.
  const lk = a.lanes;
  const arterial = step(lk.arterialMinWidth, width);
  const lanes = mix(
    max(float(1), floor(width.div(lk.laneWidth).add(0.5))),
    max(float(2), floor(width.div(lk.arterialPairWidth).add(0.5)).mul(2)),
    arterial,
  );
  const laneW = width.div(lanes);
  const cellA = floor(along.div(7));
  const laneI = floor(x.div(laneW).add(lanes.mul(0.5)));
  const patchRnd = hash2(cellA, laneI.add(3));
  const patchLen = hash2(cellA, laneI.add(5)).mul(3).add(1.5);
  const fa = fract(along.div(7)).mul(7);
  const fl = fract(x.div(laneW).add(lanes.mul(0.5))).mul(laneW);
  const patch = step(patchRnd, a.patches)
    .mul(inRange(fa, 1, float(1).add(patchLen), aa))
    .mul(inRange(fl, 0.25, laneW.sub(0.25), aa))
    .mul(open);
  const patchSeam = patch.mul(
    float(1).sub(inRange(fa, 1.04, float(0.96).add(patchLen), aa).mul(inRange(fl, 0.29, laneW.sub(0.29), aa))),
  );
  const patchTone = mix(float(0.78), float(1.15), step(0.5, hash2(cellA, laneI.add(9))));
  asphalt = mix(asphalt, asphalt.mul(patchTone), patch);
  asphalt = mix(asphalt, asphalt.mul(0.72), patchSeam.mul(fine));

  // Tyre-polished, darker wheel tracks and oil drips in the lane centres.
  const laneFrac = fract(x.div(laneW).add(0.5));
  const wheelTrack = band(laneFrac, 0.27, 0.06, float(0.05))
    .add(band(laneFrac, 0.73, 0.06, float(0.05)))
    .mul(open);
  asphalt = asphalt.mul(float(1).sub(wheelTrack.mul(a.wheelTracks)));
  const oilNoise = valueNoise(along.div(1.6), x.mul(2.2));
  const oil = band(laneFrac, 0.5, 0.12, float(0.12))
    .mul(smoothstep(0.62, 0.8, oilNoise))
    .mul(step(hash2(floor(along.div(11)), laneI), a.oil))
    .mul(open);
  asphalt = asphalt.mul(float(1).sub(oil.mul(0.2)));

  // Cracks: thin iso-lines of a stretched noise, denser near the edges and in the wheel tracks.
  const crackField = mix(valueNoise(along.div(2.5), x.mul(1.4)), valueNoise(p.x.div(2.5), p.z.div(2.5)), road.w);
  const crackDensity = mix(valueNoise(along.div(20), x.div(4)), valueNoise(p.x.div(20), p.z.div(20)), road.w)
    .mul(a.cracks)
    .add(smoothstep(hw.sub(1.2), hw, abs(x)).mul(0.5).mul(open));
  const crack = float(1)
    .sub(smoothstep(0.0, aa.mul(0.6).add(0.012), abs(crackField.sub(0.5))))
    .mul(smoothstep(0.35, 0.7, crackDensity))
    .mul(fine);
  asphalt = mix(asphalt, asphalt.mul(0.45), crack);

  // Dusty gutter along the curb.
  const gutter = smoothstep(hw.sub(a.gutterWidth), hw, abs(x))
    .mul(valueNoise(along.div(1.5), x.mul(3)).mul(0.5).add(0.5))
    .mul(open);
  asphalt = mix(asphalt, rgb(a.gutterDust), gutter.mul(0.55));

  // Markings.
  const dash = step(fract(along.div(9)), 0.42);
  const major = step(3.5, lanes);
  const twoWay = step(1.5, lanes).mul(step(lk.centreMinWidth, width));
  const centreSingle = band(x, 0, 0.07, aa).mul(dash).mul(float(1).sub(major));
  const centreDouble = max(band(x, 0.16, 0.06, aa), band(x, -0.16, 0.06, aa)).mul(major);
  const centre = max(centreSingle, centreDouble).mul(twoWay);
  // Lane dividers: dashed at every lane boundary except the centre.
  const laneCoord = x.div(laneW).add(lanes.mul(0.5));
  const laneEdge = abs(fract(laneCoord.add(0.5)).sub(0.5)).mul(laneW);
  const isCentreBoundary = step(abs(x), laneW.mul(0.5));
  const dividers = float(1)
    .sub(smoothstep(float(0.06), aa.add(0.06), laneEdge))
    .mul(dash)
    .mul(major)
    .mul(float(1).sub(isCentreBoundary))
    .mul(step(abs(x), hw.sub(0.6)));
  const edge = band(abs(x), hw.sub(0.35), 0.06, aa).mul(major);
  const white = vec3(0.86, 0.86, 0.82);
  const yellow = vec3(0.86, 0.68, 0.16);
  // Worn paint: large faded stretches and tyre wear across the lines; soft chips darken the paint towards the
  // asphalt instead of cutting holes, and the fine octave is gone with grain distance.
  const fade = valueNoise(along.div(6), x.mul(0.5))
    .mul(a.markingWear)
    .add(1 - a.markingWear);
  const ch = a.chips;
  const chipN = valueNoise(along.div(ch.coarse[0]), x.div(ch.coarse[1]))
    .mul(ch.coarseShare)
    .add(valueNoise(along.div(ch.fine[0]), x.div(ch.fine[1])).mul(1 - ch.coarseShare));
  const chipEdge = ch.threshold * a.markingWear;
  const chips = mix(float(1), smoothstep(chipEdge, chipEdge + ch.soft, chipN), grainNear);
  const paintTone = mix(float(ch.dark), float(1), chips);
  const wear = fade.mul(float(1).sub(wheelTrack.mul(0.3)));
  const paint = max(dividers, edge).mul(markFade).mul(wear);
  const centrePaint = centre.mul(markFade).mul(wear);
  let surface: Vec3Node = mix(asphalt, white.mul(paintTone), paint);
  surface = mix(surface, mix(white, yellow, major).mul(paintTone), centrePaint);

  // Footpaths in parks/plazas: street-aligned pavers.
  const pave = paving(
    along,
    x,
    base,
    floor(p.x.div(LOOK.curb.areaSize)).add(floor(p.z.div(LOOK.curb.areaSize)).mul(31)),
    dist,
    aa,
    float(0),
  );

  const roadHeight = grainFine
    .mul(grainNear.mul(0.0015))
    .add(grainCoarse.mul(0.004))
    .sub(crack.mul(0.012))
    .add(patch.mul(0.004))
    .sub(patchSeam.mul(0.004))
    .add(max(paint, centrePaint).mul(0.002))
    .mul(fine);

  const material = new MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0 });
  material.name = 'roads';
  const roadRough = mix(float(0.9), float(0.62), min(float(1), max(paint, centrePaint)))
    .sub(oil.mul(0.35))
    .sub(wheelTrack.mul(0.08));
  // Rain soaks the street (puddles, darker, glossier); the photo asphalt is the surface textures' layer (ADR-044).
  const roadWet = wetGround(mix(surface, pave.color, isPaving), mix(roadRough, float(0.85), isPaving));
  material.colorNode = roadWet.color;
  material.roughnessNode = roadWet.roughness;
  material.normalNode = bumpNormal(mix(roadHeight, pave.height, isPaving), LOOK.bumpMaxSlope);
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  return material;
}

/**
 * Street direction on the sidewalk top, from the screen-space gradient of the baked lateral position (the
 * vertex colour runs from SIDEWALK at the outer edge to CURB at the curb). Returns the unit across direction
 * (towards the curb), the gradient length in 1/metres (= 1 / sidewalk width) and the world xz screen derivatives.
 */
function lateralGradient(t: FloatNode): { across: Vec2Node; perMetre: FloatNode; dx: Vec2Node; dy: Vec2Node } {
  // Camera-relative derivatives keep full precision far from the world origin.
  const a = cameraWorldMatrix.mul(vec4(dFdx(positionView), 0)).xz;
  const b = cameraWorldMatrix.mul(vec4(dFdy(positionView), 0)).xz;
  const tx = dFdx(t);
  const ty = dFdy(t);
  const det = a.x.mul(b.y).sub(a.y.mul(b.x));
  const safeDet = select(abs(det).lessThan(1e-10), float(1e-10), det);
  const g = vec2(b.y.mul(tx).sub(a.y.mul(ty)), a.x.mul(ty).sub(b.x.mul(tx))).div(safeDet);
  const len = length(g);
  return { across: g.div(max(len, 1e-6)), perMetre: len, dx: a, dy: b };
}

/** Raised sidewalks: street-aligned interlocking pavers on top, curb stones with painted stripes. */
export function createSidewalkMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  material.name = 'sidewalks';
  applySidewalkDetail(material, null);
  return material;
}

/**
 * Rebuilds the sidewalk nodes (tier changes only). With `surface`, the kerb stones take the concrete photo (ADR-044):
 * faces in their own frame, tops from above; the paver tops keep their drawn street-aligned pattern.
 */
export function applySidewalkDetail(material: MeshStandardNodeMaterial, surface: TerrainSurface | null): void {
  const p = positionWorld;
  const dist = distance(cameraPosition, p);
  const aa = dist.mul(0.0025).add(0.006);
  const fine = fineFade(dist);
  const n = normalWorldGeometry;
  const top = step(0.5, n.y);
  const base = vertexColor().rgb;
  const t = clamp(
    base.z.sub(SIDEWALK_BAKED.sidewalkBlue).div(SIDEWALK_BAKED.curbBlue - SIDEWALK_BAKED.sidewalkBlue),
    0,
    1,
  );
  const grad = lateralGradient(t);
  // Along-street direction, sign-normalised so the curb face and the curb top agree on the stripe phase.
  const faceDir = vec2(n.z.negate(), n.x);
  const topDir = vec2(grad.across.y.negate(), grad.across.x);
  const dirRaw = mix(faceDir, topDir, top);
  const flip = select(
    dirRaw.x.lessThan(0).or(abs(dirRaw.x).lessThan(1e-3).and(dirRaw.y.lessThan(0))),
    float(-1),
    float(1),
  );
  const dir = dirRaw.mul(flip);
  // Street-aligned coordinates relative to a 16 m cell origin: the estimated direction is slightly noisy, and
  // multiplying it by a small local position keeps the pattern stable (a phase seam every 16 m is invisible).
  const local = p.xz.sub(floor(p.xz.div(LOCAL_CELL)).mul(LOCAL_CELL));
  const along = dot(local, dir);
  const across = dot(local, vec2(dir.y.negate(), dir.x));
  const area = floor(p.x.div(LOOK.curb.areaSize)).add(floor(p.z.div(LOOK.curb.areaSize)).mul(31));
  // Distance from the curb edge across the top (metres).
  const fromCurb = float(1).sub(t).div(max(grad.perMetre, 0.05));
  const curbTop = top.mul(step(fromCurb, LOOK.sidewalk.curbTop)).mul(step(0.5, t));
  const isCurb = max(float(1).sub(top), curbTop);

  const pave = paving(
    along,
    across,
    base,
    area,
    dist,
    aa,
    inRange(fromCurb, LOOK.sidewalk.curbTop, LOOK.sidewalk.curbTop + 0.2, 0.01),
  );

  // Curb stones: 1 m blocks of concrete, painted in alternating stripes in most areas.
  const c = LOOK.curb;
  const schemeRnd = hash2(area, 53);
  const yb = step(schemeRnd, c.yellowBlack);
  const wb = step(c.yellowBlack, schemeRnd).mul(step(schemeRnd, c.yellowBlack + c.whiteBlack));
  const stripeI = floor(along.div(c.stripe));
  // Anti-aliased square wave (period of two stripes): a triangle wave thresholded over one pixel footprint. The
  // footprint is fwidth(along) with the direction held constant (the world xz derivatives projected on it), so the
  // derivative noise of the estimated direction and the cell wrap of `local` do not blur the edges.
  const footprint = abs(dot(grad.dx, dir)).add(abs(dot(grad.dy, dir)));
  const stripeAa = clamp(footprint.div(c.stripe), c.stripeAa[0], c.stripeAa[1]);
  const triangle = abs(fract(along.div(c.stripe * 2).add(0.25)).sub(0.5)).mul(2);
  const odd = smoothstep(float(0.5).sub(stripeAa), float(0.5).add(stripeAa), triangle);
  const light = mix(rgb(c.white), rgb(c.yellow), yb);
  // Far away the stripes blend to their average colour instead of crawling.
  const stripeColor = mix(mix(light, rgb(c.black), 0.5), mix(light, rgb(c.black), odd), fine);
  const painted = max(yb, wb);
  const paintWear = smoothstep(c.wear, c.wear + c.wearSoft, valueNoise(along.mul(c.wearScale), float(0.5)));
  const concrete = vec3(0.7, 0.69, 0.66).mul(mix(float(1), hash2(stripeI, 3).mul(0.08).add(0.95), fine));
  const curbJoint = gridLine(along.div(c.stripe), 0.006, aa.div(c.stripe)).mul(fine);
  let curb: Vec3Node = mix(concrete, stripeColor, painted.mul(paintWear));
  curb = mix(curb, curb.mul(0.6), curbJoint);
  // Road grime splashed on the curb face.
  const grime = float(1)
    .sub(top)
    .mul(valueNoise(along.mul(1.5), p.y.mul(8)).mul(0.2).add(0.06));
  curb = curb.mul(float(1).sub(grime));

  let color: Vec3Node = mix(pave.color, curb, isCurb);
  let roughness: FloatNode = mix(float(0.9), mix(float(0.88), float(0.7), painted.mul(paintWear)), isCurb);
  let normal: Vec3Node = bumpNormal(mix(pave.height, curbJoint.mul(-0.006), isCurb).mul(fine), LOOK.bumpMaxSlope);
  if (surface) {
    const [tu, , tw] = wallTangent(n.x, n.z, (x) => x.negate());
    const texU = mix(normalize(vec3(tu, 0, tw).add(vec3(1e-5, 0, 0))), vec3(1, 0, 0), top);
    const texV = mix(vec3(0, -1, 0), vec3(0, 0, 1), top);
    const layer = mix(float(-1), float(SURFACE_TEXTURES.kerbLayer), isCurb);
    const s = surfaceNodes(surface.textures, layer, surface.level, roughness, {
      projection: { uv: (q) => vec2(dot(texU, q), dot(texV, q)), tangent: texU, bitangent: texV.negate() },
    });
    color = color.mul(s.color);
    roughness = s.roughness;
    normal = normalize(mix(normal, s.normal, isCurb));
  }
  // Rain soaks the pavers and kerbs (puddles, darker, glossier).
  const wet = wetGround(color, roughness);
  material.colorNode = wet.color;
  material.roughnessNode = wet.roughness;
  material.normalNode = normal;
  material.needsUpdate = true;
}
