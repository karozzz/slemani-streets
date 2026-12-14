import { MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  distance,
  dot,
  float,
  floor,
  fract,
  max,
  mix,
  mod,
  normalViewGeometry,
  normalWorldGeometry,
  normalize,
  normalLocal,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  select,
  sin,
  smoothstep,
  step,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from 'three/tsl';
import {
  FACADE_BASE_SCALE,
  FACADE_DROP_RANGE,
  FACADE_LOOK,
  FACADE_STYLE_SCALE,
  FACADE_STYLES,
  FacadeStyleId,
  frameSlot,
  styleRuns,
  surfaceThresholds,
  type FacadeFrame,
  type FacadeStyle,
  type StyleRun,
} from '../../content/facades';
import {
  bumpNormal,
  gridLine,
  hash2,
  inRange,
  palette,
  valueNoise,
  type FloatNode,
  type Rgb,
  type Vec3Node,
} from './proceduralNodes';
import { SURFACE_TEXTURES } from '../../content/surfaceTextures';
import { roomColor } from './interiorNodes';
import { WEATHER } from '../../content/weather';
import { WEATHER_UNIFORMS } from './weatherUniforms';
import { surfaceNodes, wallTangent } from './SurfaceDetail';
import type { TerrainSurface } from './TerrainMaterial';
import { NIGHT } from './nightUniforms';
import { STREET_LIGHTS, TIME_OF_DAY } from '../../content/timeOfDay';

const LOOK = FACADE_LOOK;

function rgb(c: Rgb): Vec3Node {
  return vec3(c[0], c[1], c[2]);
}

/**
 * Procedural facade material for the baked city buildings (ADR-018 keeps text out of textures; this keeps
 * windows out of textures too). Per-building data comes from the `_facade` vertex attribute =
 * (floor line y, style, seed, roof y); the seed also picks the wall finish of the style (render / limestone ashlar /
 * brick / aluminium composite panels, `FacadeStyle.surfaces`) so the baked style ids stay stable.
 *
 * Layers (see docs/slemani-streets-look.md): wall finish with joints and tone variation, slab lines and stone
 * plinths, rain streaks and a street dirt band, framed windows with stone / plaster surrounds, reveals, sills and heads, sliding-window mullions,
 * fake sky reflection, curtains and a few lit rooms, steel grilles, stacked balconies (slab, railing, recess),
 * split AC units, shopfronts (piers, shutter rails, shutters or lit interiors with goods, housing box, sign boards
 * with abstract lettering on a share of the bays), parapet coping with a cornice band and flat roofs. Window
 * surrounds, frame colours, railings, cornice and shop piers come from the style's `frame` block, so one style
 * (and one wall finish within it) keeps one visual language. Fine detail and the bump fade with distance;
 * the LOD variant (`lod: true`) only keeps the coarse layers. On a slope the floor line is the highest ground; where
 * the ground falls away (vertex colour alpha, `FACADE_DROP_RANGE`) whole storeys are added below it, the street-level
 * storey (shops) follows the ground in steps and a stone plinth fills the rest down to the ground. Props (tanks, trees, lamps, domes) keep their vertex colour.
 */
export function createFacadeMaterial(opts: { lod?: boolean } = {}): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
  applyFacadeNodes(material, opts.lod === true, opts.lod !== true);
  return material;
}

/**
 * Low tier: drops the fine layers (grilles, railings, bump) of the near-chunk building material in place, so
 * already streamed chunks keep their shared material. No-op for the LOD material.
 */
export function setFacadeDetail(
  material: MeshStandardNodeMaterial,
  full: boolean,
  surface: TerrainSurface | null = null,
): void {
  if (material.name !== 'buildings') return;
  applyFacadeNodes(material, false, full, surface);
  material.needsUpdate = true;
}

function applyFacadeNodes(
  material: MeshStandardNodeMaterial,
  lod: boolean,
  full: boolean,
  surface: TerrainSurface | null = null,
): void {
  const facade = attribute('_facade', 'vec4');
  const floorLine = facade.x.mul(FACADE_BASE_SCALE);
  const style = facade.y.mul(FACADE_STYLE_SCALE).round();
  const seed = facade.z;
  const roofY = facade.w.mul(FACADE_BASE_SCALE);
  const seedI = floor(seed.mul(1000).add(0.5));
  /** Per-building hash for decision `k`. */
  const hb = (k: number): FloatNode => hash2(seedI, k);

  /**
   * Picks a per-style value with a select chain (style ids are exact small integers). A select is only emitted
   * where the value changes from the next style's (`styleRuns`), so shared values cost nothing per fragment.
   */
  const pick = (get: (s: FacadeStyle) => number): FloatNode => {
    const runs = styleRuns(FACADE_STYLES.map(get), (a, b) => a === b);
    let node: FloatNode = float((runs[0] as StyleRun<number>).value);
    for (const run of runs.slice(1)) node = select(style.lessThan(run.below), float(run.value), node);
    return node;
  };
  const pickColor = (get: (s: FacadeStyle) => Rgb): Vec3Node => {
    const runs = styleRuns(FACADE_STYLES.map(get), (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]);
    let node: Vec3Node = rgb((runs[0] as StyleRun<Rgb>).value);
    for (const run of runs.slice(1)) node = select(style.lessThan(run.below), rgb(run.value), node);
    return node;
  };
  const isProp = step(FacadeStyleId.plainProp - 0.5, style).mul(step(style, FacadeStyleId.plainProp + 0.5));

  // ── Wall finish of this building ────────────────────────────────────────────────────────────────
  const hs = hb(1);
  const t1 = pick((s) => surfaceThresholds(s.surfaces)[0]);
  const t2 = pick((s) => surfaceThresholds(s.surfaces)[1]);
  const t3 = pick((s) => surfaceThresholds(s.surfaces)[2]);
  const kRender = float(1).sub(step(t1, hs));
  const kStone = step(t1, hs).mul(float(1).sub(step(t2, hs)));
  const kBrick = step(t2, hs).mul(float(1).sub(step(t3, hs)));
  const kPanel = step(t3, hs);

  const curtainWall = pick((s) => (s.curtainWall ? 1 : 0));
  const arched = pick((s) => (s.arched ? 1 : 0));
  const floorH = pick((s) => s.floorHeight);
  const bayW = pick((s) => s.bayWidth).mul(seed.mul(0.25).add(0.9));
  const winW = mix(
    pick((s) => s.windowW),
    float(0.86),
    kPanel,
  );
  const winH = mix(
    pick((s) => s.windowH),
    max(
      pick((s) => s.windowH),
      float(0.5),
    ),
    kPanel,
  );
  const blankBays = pick((s) => s.blankBays).mul(float(1).sub(kPanel));
  const shops = pick((s) => (s.shops ? 1 : 0));
  const slabs = pick((s) => (s.slabLines ? 1 : 0));
  const acShare = pick((s) => s.acUnits).mul(float(1).sub(kPanel.mul(0.7)));
  const balconyShare = pick((s) => s.balconies)
    .mul(float(1).sub(kPanel))
    .mul(float(1).sub(curtainWall))
    .mul(float(1).sub(arched));
  const grilleOn = step(
    hb(5),
    pick((s) => s.grilles),
  );
  // Night (ADR-034): the share of open shops follows the clock; the same low-hash shops stay open late.
  const shopOpen = pick((s) => s.shopOpen).mul(NIGHT.shopShare);
  const curtainShare = pick((s) => s.curtains);
  const styleGlass = pickColor((s) => s.glass);
  const glass = mix(styleGlass, palette(LOOK.panelGlass, hb(9)), kPanel);

  // ── Facade coordinates ──────────────────────────────────────────────────────────────────────────
  const p = positionWorld;
  const n = normalWorldGeometry;
  const roof = step(0.5, n.y);
  // Finish per building: tiles / screed / bitumen / silver bitumen (FACADE_LOOK.roofs.shares).
  const rs = LOOK.roofs.shares;
  const rTotal = rs[0] + rs[1] + rs[2] + rs[3];
  const hr = hb(14).mul(rTotal);
  const kTiles = float(1).sub(step(rs[0], hr));
  const kScreed = step(rs[0], hr).mul(float(1).sub(step(rs[0] + rs[1], hr)));
  const kBitumen = step(rs[0] + rs[1], hr).mul(float(1).sub(step(rs[0] + rs[1] + rs[2], hr)));
  const kSilver = step(rs[0] + rs[1] + rs[2], hr);
  const tangent = normalize(vec2(n.z.negate(), n.x).add(vec2(1e-5, 0)));
  const u = dot(p.xz, tangent).add(seed.mul(17));
  const v = p.y.sub(floorLine);
  const fu = fract(u.div(bayW));
  const fv = fract(v.div(floorH));
  const floorI = floor(v.div(floorH));
  const bayI = floor(u.div(bayW));
  /** Whole storeys under the floor line that stand above this wall's own ground (a slope falling away). */
  const lowerFloors = floor(float(1).sub(vertexColor().a).mul(FACADE_DROP_RANGE).add(0.05).div(floorH));
  /** Storey index from the local ground: 0 = the storey at street level here. */
  const storey = floorI.add(lowerFloors);
  const isGround = step(storey, float(0.5));
  const dist = distance(cameraPosition, p);
  /** Anti-aliasing width in metres (about a pixel at 1080p). */
  const aa = dist.mul(0.0012).add(0.004);
  /** 1 from the lowest whole storey up, 0 on the plinth below it. */
  const above = smoothstep(aa.negate(), 0, v.add(lowerFloors.mul(floorH)));
  const fine = float(1).sub(smoothstep(LOOK.fineFade[0], LOOK.fineFade[1], dist));
  const mid = float(1).sub(smoothstep(LOOK.midFade[0], LOOK.midFade[1], dist));
  const detail = float(1).sub(smoothstep(LOOK.farFade[0], LOOK.farFade[1], dist));

  // PBR surface photos (ADR-044) by wall / roof finish, in the wall's own frame: image-up is world-up and u runs along
  // the wall, so brick courses stay level on walls at any heading (a box projection smeared them at 45°).
  const fs = SURFACE_TEXTURES.facades;
  const wallLayer = kRender
    .mul(fs.render)
    .add(kStone.mul(fs.stone))
    .add(kBrick.mul(fs.brick))
    .add(kPanel.mul(fs.panel));
  const roofLayer = kTiles.add(kScreed).mul(fs.roof).add(kBitumen.add(kSilver).mul(fs.membrane));
  const layer = mix(mix(wallLayer, roofLayer, roof), float(-1), isProp);
  const [tu, , tw] = wallTangent(n.x, n.z, (x) => x.negate());
  const wallU = normalize(vec3(tu, 0, tw).add(vec3(1e-5, 0, 0)));
  const texU = mix(wallU, vec3(1, 0, 0), roof);
  const texV = mix(vec3(0, -1, 0), vec3(0, 0, 1), roof);
  const tex = surface
    ? surfaceNodes(surface.textures, layer, surface.level, float(0.9), {
        projection: { uv: (q) => vec2(dot(texU, q), dot(texV, q)), tangent: texU, bitangent: texV.negate() },
      })
    : null;
  /** Share of the pixel that is still plain wall finish (openings, frames, shops and signs drop it). */
  let wallShare: FloatNode = float(1);

  const wall = vertexColor().rgb;
  const stoneBase = mix(wall, palette(LOOK.stone, hb(2)), LOOK.stoneTint);
  const brickBase = mix(wall, palette(LOOK.brick, hb(3)), LOOK.stoneTint);
  const panelBase = mix(palette(LOOK.panel, hb(4)), wall, 0.2);
  const finishBase = wall.mul(kRender).add(stoneBase.mul(kStone)).add(brickBase.mul(kBrick)).add(panelBase.mul(kPanel));

  // ── Frame language of this building: the style's sets, the hash only picks within them ─────────────
  const fr = (get: (f: FacadeFrame) => number): FloatNode => pick((s) => get(s.frame));
  const frameColors = (get: (f: FacadeFrame) => readonly Rgb[], h: FloatNode): Vec3Node => {
    const slot = (i: number): Vec3Node => pickColor((s) => frameSlot(get(s.frame), i));
    return select(h.lessThan(1 / 3), slot(0), select(h.lessThan(2 / 3), slot(1), slot(2)));
  };
  const windowFrameColor = frameColors((f) => f.windowFrames, hb(6));
  const railColor = frameColors((f) => f.railings, hb(8));
  const surrW = fr((f) => f.surround.width);
  const surrHead = fr((f) => f.surround.head);
  const surrReveal = fr((f) => f.surround.reveal);
  const surrRevealShade = fr((f) => f.surround.revealShade);
  const surrSill = fr((f) => f.surround.sillDepth);
  const surrRelief = fr((f) => f.surround.relief);
  const hasSurround = step(0.001, surrW).mul(float(1).sub(kPanel)).mul(float(1).sub(curtainWall));
  // Surround material: plaster (wall lifted) or dressed stone on render, smooth stone (no joints) on ashlar, cream
  // stone / concrete on brick.
  const stoneSurround = step(
    hb(20),
    fr((f) => f.surround.stoneShare),
  );
  const plasterSurround = wall.mul(fr((f) => f.surround.plasterTint)).min(1);
  const dressedStone = mix(
    pickColor((s) => s.frame.surround.stoneColor),
    wall,
    0.2,
  );
  const smoothStone = stoneBase.mul(1.1).min(1);
  const surroundCol = plasterSurround
    .mul(kRender.mul(float(1).sub(stoneSurround)))
    .add(dressedStone.mul(kRender.mul(stoneSurround).add(kBrick)))
    .add(smoothStone.mul(kStone))
    .add(panelBase.mul(kPanel));

  /** Relief in metres (outwards positive) for the procedural bump. */
  let height: FloatNode = float(0);
  let wallColor: Vec3Node = finishBase;
  let roughness: FloatNode = mix(float(0.9), float(0.5), kPanel);

  // Wall finish texture.
  const blotch = valueNoise(u.div(5), v.div(3.5)).mul(0.1).add(0.95);
  wallColor = wallColor.mul(mix(float(1), blotch, kRender.add(kStone)));
  if (full) {
    const grain = valueNoise(u.mul(6), v.mul(6));
    // Stone: ~36 cm courses of random-length ashlar blocks.
    const rowH = 0.36;
    const stoneRow = floor(v.div(rowH));
    const stoneU = u.div(0.62).add(hash2(stoneRow, seedI.add(5)));
    const stoneJoint = max(
      gridLine(v.div(rowH), 0.008 / rowH, aa.div(rowH)),
      gridLine(stoneU, 0.008 / 0.62, aa.div(0.62)),
    );
    const stoneTone = hash2(floor(stoneU), stoneRow).mul(0.16).add(0.9).mul(grain.mul(0.08).add(0.96));
    // Brick: 7.5 cm courses, stretcher bond.
    const brickRow = floor(v.div(0.075));
    const brickU = u.div(0.25).add(brickRow.mul(0.5));
    const brickJoint = max(gridLine(v.div(0.075), 0.12, aa.div(0.075)), gridLine(brickU, 0.04, aa.div(0.25)));
    const brickTone = hash2(floor(brickU), brickRow).mul(0.2).add(0.88);
    const brickFine = tex ? float(0) : float(1).sub(smoothstep(LOOK.fineFade[0] * 0.5, LOOK.fineFade[1] * 0.5, dist));
    // Panels: 1.25 m × half-storey cassettes with dark open joints.
    const panelJoint = max(
      gridLine(v.div(floorH.mul(0.5)), float(0.006).div(floorH.mul(0.5)), aa.div(floorH.mul(0.5))),
      gridLine(u.div(1.25), 0.006 / 1.25, aa.div(1.25)),
    );
    const panelTone = hash2(floor(u.div(1.25)), floor(v.div(floorH.mul(0.5))))
      .mul(0.06)
      .add(0.97);

    // With the surface photos the procedural joints would draw a second, mismatched course pattern.
    const jointFade = tex ? float(0) : fine;
    const stoneShade = mix(float(1), stoneTone.mul(mix(float(1), float(0.68), stoneJoint)), jointFade);
    const brickShade = mix(float(1), brickTone, brickFine);
    const brickColor = mix(wallColor.mul(brickShade), vec3(0.62, 0.6, 0.55), brickJoint.mul(brickFine).mul(0.6));
    const panelShade = mix(float(1), panelTone.mul(mix(float(1), float(0.25), panelJoint)), mid);
    const renderShade = mix(float(1), grain.mul(0.06).add(0.97), fine);
    wallColor = wallColor
      .mul(kRender.mul(renderShade).add(kStone.mul(stoneShade)).add(kPanel.mul(panelShade)))
      .add(brickColor.mul(kBrick));
    height = height
      .add(kStone.mul(stoneJoint.mul(-0.01).add(stoneTone.mul(0.006))).mul(jointFade))
      .add(kBrick.mul(brickJoint.mul(-0.006)).mul(brickFine))
      .add(kPanel.mul(panelJoint.mul(-0.008)))
      .add(kRender.mul(grain.mul(0.002)));
  }

  // Slab lines between floors (render), a smooth string course (stone).
  // Signed metres from the nearest floor line, so the band's lower edge is smoothed too (fract() wraps exactly on
  // the line; a hard step there turns into dashed bump artefacts).
  const lineV = fract(v.div(floorH).add(0.5)).sub(0.5).mul(floorH);
  const lineI = floor(v.div(floorH).add(0.5));
  const slabBand = inRange(lineV, 0, 0.14, aa).mul(slabs).mul(float(1).sub(kPanel)).mul(step(0.5, lineI));
  wallColor = mix(wallColor, wallColor.mul(mix(float(0.8), float(1.08), kStone)), slabBand);
  height = height.add(slabBand.mul(0.02));
  // Stone plinth at street level on rendered houses.
  const plinth = float(1)
    .sub(smoothstep(float(1.15), aa.add(1.15), v))
    .mul(kRender)
    .mul(float(1).sub(shops))
    .max(float(1).sub(above));
  wallColor = mix(wallColor, palette(LOOK.stone, hb(12)).mul(0.82), plinth);
  height = height.add(plinth.mul(0.02));

  // Large-scale weathering and streaks under the parapet.
  const fromTop = roofY.sub(p.y);
  const weathering = valueNoise(u.div(7), v.div(5)).mul(0.1).add(0.95);
  wallColor = wallColor.mul(weathering);
  const streakNoise = valueNoise(u.mul(7), v.mul(0.6));
  const parapetStreak = float(1)
    .sub(smoothstep(0, LOOK.streakLength * 1.6, fromTop))
    .mul(streakNoise.mul(streakNoise))
    .mul(mid);
  wallColor = wallColor.mul(float(1).sub(parapetStreak.mul(0.3)));
  if (tex) wallColor = wallColor.mul(tex.color);

  // ── Windows ─────────────────────────────────────────────────────────────────────────────────────
  const colRnd = hash2(bayI.add(seedI.mul(1.01)), float(3.1));
  const notBlank = float(1).sub(step(colRnd, blankBays));
  const du = fu.sub(0.5).mul(bayW);
  const dx = abs(du);
  const vm = fv.mul(floorH);
  const halfWm = winW.mul(0.5).mul(bayW);
  const halfHm = winH.mul(0.5).mul(floorH);
  const cy = floorH.mul(0.55);
  const dy = vm.sub(cy);
  // Only complete floors get openings (no window slivers at the roofline).
  const floorFits = step(floorI.add(1).mul(floorH), roofY.sub(floorLine).add(0.45));
  const shopFloor = isGround.mul(shops).mul(above);
  const windowFloor = float(1).sub(shopFloor).mul(floorFits).mul(notBlank).mul(above);

  // Stacked balconies: whole bay columns, from the first floor up.
  const balcony = step(hash2(bayI.add(seedI.mul(7)), 19), balconyShare)
    .mul(step(0.5, storey))
    .mul(windowFloor);
  const holeHalfW = mix(halfWm, max(halfWm, float(0.45)), balcony);
  const holeBottom = mix(cy.sub(halfHm), float(0.16), balcony);
  const holeTop = cy.add(halfHm);
  // Arched styles round off the top of each opening (radius = half the opening width).
  const archCy = holeTop.sub(holeHalfW);
  // Distance from the arch centre above the spring line and plain |dx| below it, so an arch of any radius joins its
  // straight jambs without a kink; the edge is soft over `aa` like inRange (a hard step dashes the bump along it).
  const archUp = max(vm.sub(archCy), 0);
  const archR = dx.mul(dx).add(archUp.mul(archUp)).sqrt();
  /** 1 inside the arch of `radius` round the opening's arch centre; always 1 on styles without arches. */
  const archFit = (radius: FloatNode): FloatNode =>
    mix(float(1), float(1).sub(smoothstep(radius, radius.add(aa), archR)), arched);
  const archShape = archFit(holeHalfW);
  const hole = inRange(dx, -1, holeHalfW, aa)
    .mul(inRange(vm, holeBottom, holeTop, aa))
    .mul(archShape)
    .mul(windowFloor);
  const frameW = mix(float(0.06), float(0.035), curtainWall);
  const glassArea = inRange(dx, -1, holeHalfW.sub(frameW), aa)
    .mul(inRange(vm, holeBottom.add(frameW), holeTop.sub(frameW), aa))
    .mul(hole);
  // Sliding windows have a meeting rail in the middle.
  const meetingRail = float(1)
    .sub(smoothstep(float(0.02), aa.add(0.02), dx))
    .mul(float(1).sub(curtainWall))
    .mul(float(1).sub(balcony));
  const paneMask = glassArea.mul(float(1).sub(meetingRail));
  const frameMask = hole.sub(paneMask).max(0);
  const frameColor = windowFrameColor;

  // Glass: fake sky / street reflection with Fresnel over a dark room, curtains or a lit room.
  const viewDir = normalize(p.sub(cameraPosition));
  const r = reflect(viewDir, n);
  const sky = mix(rgb(LOOK.skyHorizon), rgb(LOOK.skyZenith), clamp(r.y.mul(1.6), 0, 1));
  const reflection = mix(sky, rgb(LOOK.reflectedGround), clamp(r.y.mul(-5), 0, 1)).mul(NIGHT.skyTint);
  const cosV = abs(dot(viewDir, n));
  const fresnel = pow(float(1).sub(cosV), 3).mul(LOOK.windowFresnelGrazing).add(LOOK.windowFresnelBase);
  const windowRnd = hash2(bayI.add(seedI.mul(13)), floorI.add(0.5));
  const paneHash = hash2(bayI.add(floorI.mul(7)), seedI);
  const paneTone = paneHash.mul(0.25).add(0.85);
  // Each pane tilts the reflection vector a little: some catch the bright horizon, others the darker street.
  // Higher floors also see more open sky (lower ones are blocked by the neighbours).
  const floorLift = clamp(floorI, 0, LOOK.paneLiftFloors).mul(LOOK.paneFloorLift);
  const paneR = vec3(r.x, r.y.add(paneHash.sub(LOOK.paneTiltPivot).mul(LOOK.paneTilt)).add(floorLift), r.z);
  const paneSky = mix(rgb(LOOK.skyHorizon), rgb(LOOK.skyZenith), clamp(paneR.y.mul(1.6), 0, 1));
  // Soft sky band: the upper part of a pane mirrors more of the open sky than its sill.
  const paneRise = clamp(vm.sub(holeBottom).div(holeTop.sub(holeBottom)), 0, 1);
  const paneBand = mix(paneSky, mix(rgb(LOOK.skyHorizon), rgb(LOOK.skyZenith), paneRise), LOOK.paneSkyBand);
  const paneReflection = mix(
    paneBand,
    rgb(LOOK.reflectedGround),
    clamp(paneR.y.mul(-LOOK.paneGroundRamp), 0, LOOK.paneGroundMax),
  ).mul(NIGHT.skyTint);
  const curtain = step(windowRnd, curtainShare);
  // Lit rooms: a share that follows the clock (few by day, many in the evening); its own hash, so curtained rooms
  // light up too and a room keeps its light as the share grows.
  const litRnd = hash2(windowRnd.mul(97).add(seedI), floorI.add(3.3));
  const lit = step(float(1).sub(NIGHT.windowShare), litRnd).mul(float(1).sub(curtainWall));
  const folds = sin(du.mul(38)).mul(0.08).add(0.92);
  // Interior mapping: the view ray into a fake room box behind the glass, with curtains hung in front of it.
  const rm = LOOK.room;
  const rr = (k: number): FloatNode => hash2(bayI.add(seedI.mul(31)), floorI.add(k * 3.7));
  const tangent3 = vec3(tangent.x, 0, tangent.y);
  const roomDirU = dot(viewDir, tangent3);
  const roomDirIn = dot(viewDir, n).negate();
  const hasRoom = float(1).sub(max(kPanel, curtainWall).mul(step(rm.panelShare, rr(9))));
  const roomWeight = float(1)
    .sub(smoothstep(rm.fade[0], rm.fade[1], dist))
    .mul(hasRoom)
    .mul(full ? float(1) : float(0));
  const roomTone = roomColor(
    {
      x: du,
      y: vm,
      dirU: roomDirU,
      dirV: viewDir.y,
      dirInward: roomDirIn,
      bayWidth: bayW,
      floorHeight: floorH,
      rnd: rr,
      fine,
      lit,
    },
    rm,
  );
  const flatRoom = mix(glass.mul(0.45), vec3(0.8, 0.66, 0.45), lit);
  const roomInterior = mix(flatRoom, roomTone, roomWeight);
  const glassHalf = holeHalfW.sub(frameW);
  const curtainMode = rr(10);
  const curtainCover = mix(float(rm.curtainSideCover[0]), float(rm.curtainSideCover[1]), rr(11));
  const sideSign = select(rr(12).lessThan(0.5), float(-1), float(1));
  const fullDrawn = step(curtainMode, float(rm.curtainFullShare));
  const bothSides = step(curtainMode, float(rm.curtainFullShare + rm.curtainBothShare)).sub(fullDrawn);
  const edgeBoth = glassHalf.mul(float(1).sub(curtainCover));
  const edgeOne = glassHalf.mul(float(1).sub(curtainCover.mul(2)));
  const coverBoth = smoothstep(edgeBoth.sub(aa), edgeBoth.add(aa), dx);
  const coverOne = smoothstep(edgeOne.sub(aa), edgeOne.add(aa), du.mul(sideSign));
  const curtainCoverMask = mix(mix(coverOne, coverBoth, bothSides), float(1), fullDrawn);
  const curtainMask = curtain.mul(curtainCoverMask);
  const curtainTone = palette(LOOK.curtains, hash2(windowRnd, 2)).mul(folds).mul(0.5);
  const room = mix(roomInterior, curtainTone.mul(lit.mul(1.2).add(1)), curtainMask);
  const reflective = mix(float(LOOK.windowReflectivity), float(LOOK.panelReflectivity), max(kPanel, curtainWall));
  const glassColor = mix(room, paneReflection.mul(glass.mul(2.2).add(0.35)).mul(paneTone), fresnel.mul(reflective));
  wallColor = mix(wallColor, frameColor, frameMask.mul(mid.mul(0.6).add(0.4)));
  wallShare = wallShare.mul(float(1).sub(frameMask.mul(mid.mul(0.6).add(0.4))));
  wallColor = mix(wallColor, glassColor, paneMask);
  wallShare = wallShare.mul(float(1).sub(paneMask));
  height = height.sub(paneMask.mul(0.06)).sub(frameMask.mul(0.03));
  roughness = mix(roughness, float(0.12), paneMask);
  let emissive: Vec3Node = vec3(0.95, 0.78, 0.5)
    .mul(
      paneMask
        .mul(lit)
        .mul(float(1).sub(curtainMask.mul(float(1).sub(NIGHT.factor.mul(0.55)))))
        .mul(LOOK.interiorGlow * 0.6),
    )
    .mul(NIGHT.windowGlow.add(1))
    .mul(mix(vec3(1, 1, 1), rgb(TIME_OF_DAY.windowTint), NIGHT.factor))
    .add(
      roomTone
        .mul(paneMask)
        .mul(roomWeight)
        .mul(float(1).sub(curtainMask))
        .mul(float(1).sub(fresnel.mul(reflective)))
        .mul(rm.glow)
        // Daylight rooms go dark at night; rooms with the light on glow brighter.
        .mul(mix(float(1), lit.mul(NIGHT.windowGlow), NIGHT.factor))
        .mul(mix(vec3(1, 1, 1), rgb(TIME_OF_DAY.windowTint), NIGHT.factor)),
    );

  // Window surrounds (punched windows only): a dark reveal (inner jamb, darker at the head) inside a band of plaster /
  // stone with a deeper head and a projecting sill; the arched styles get an arched band. Relief and the soft side
  // shadow are skipped on the Low tier.
  const punched = windowFloor.mul(float(1).sub(curtainWall)).mul(float(1).sub(balcony));
  const surroundOn = punched.mul(hasSurround).mul(float(1).sub(hole)).mul(mid);
  const revealOuter = holeHalfW.add(surrReveal);
  const surroundOuter = revealOuter.add(surrW);
  const sillT = 0.09;
  const sillBottom = holeBottom.sub(sillT);
  const revealTop = mix(holeTop.add(surrReveal), archCy.add(revealOuter), arched);
  const surroundTop = mix(holeTop.add(surrReveal).add(surrHead), archCy.add(surroundOuter), arched);
  const revealRect = inRange(dx, -1, revealOuter, aa)
    .mul(inRange(vm, holeBottom, revealTop, aa))
    .mul(archFit(revealOuter));
  const surroundBody = inRange(dx, -1, surroundOuter, aa)
    .mul(inRange(vm, sillBottom, surroundTop, aa))
    .mul(archFit(surroundOuter));
  const sillRect = inRange(dx, -1, surroundOuter.add(0.04), aa).mul(inRange(vm, sillBottom, holeBottom, aa));
  const bandMask = max(surroundBody, sillRect).mul(surroundOn);
  const revealMask = revealRect.mul(surroundOn);
  const sillMask = sillRect.mul(surroundOn);
  const headLine = mix(holeTop, archCy, arched);
  const headPart = smoothstep(headLine.sub(aa), headLine, vm);
  const revealTone = mix(float(1), surrRevealShade, 0.65).mul(mix(float(1), float(0.8), headPart));
  const below = sillBottom.sub(vm);
  const streak = step(0, below)
    .mul(float(1).sub(smoothstep(0, LOOK.streakLength, below)))
    .mul(step(dx, halfWm.mul(0.9)))
    .mul(pow(valueNoise(du.mul(9).add(bayI.mul(13)), vm.mul(0.7)), 2))
    .mul(punched)
    .mul(mid);
  const sillShadowLength = surrSill.mul(2).add(0.08);
  const sillShadow = inRange(dx, -1, surroundOuter.add(0.05), aa)
    .mul(inRange(vm, -1, sillBottom, aa))
    .mul(float(1).sub(smoothstep(0, sillShadowLength, below)))
    .mul(punched)
    .mul(hasSurround)
    .mul(mid);
  wallColor = wallColor.mul(float(1).sub(streak.mul(0.35)));
  wallColor = mix(wallColor, wallColor.mul(0.66), sillShadow);
  wallColor = mix(wallColor, surroundCol, bandMask);
  wallShare = wallShare.mul(float(1).sub(bandMask));
  wallColor = mix(wallColor, surroundCol.mul(1.05).min(1), sillMask);
  wallShare = wallShare.mul(float(1).sub(sillMask));
  wallColor = mix(wallColor, surroundCol.mul(revealTone), revealMask);
  wallShare = wallShare.mul(float(1).sub(revealMask));
  height = mix(height, surrRelief, bandMask)
    .add(sillMask.mul(surrSill.sub(surrRelief)))
    .sub(revealMask.mul(surrRelief.mul(0.8)));
  if (full) {
    const shadowRing = inRange(dx, -1, surroundOuter.add(0.05), aa)
      .mul(inRange(vm, sillBottom, surroundTop, aa))
      .mul(archFit(surroundOuter.add(0.05)))
      .mul(float(1).sub(surroundBody))
      .mul(float(1).sub(sillRect))
      .mul(punched)
      .mul(hasSurround)
      .mul(mid);
    wallColor = wallColor.mul(float(1).sub(shadowRing.mul(0.2)));
  }

  // Steel grilles on ground and first floor windows.
  const grille = grilleOn
    .mul(step(storey, 1.5))
    .mul(glassArea)
    .mul(float(1).sub(balcony))
    .mul(float(1).sub(curtainWall));
  if (full) {
    const bars = max(gridLine(du.div(0.12), 0.07, aa.div(0.12)), gridLine(dy.div(halfHm.mul(0.5).max(0.1)), 0.04, aa));
    const grilleMask = grille.mul(bars).mul(fine);
    wallColor = mix(wallColor, railColor, grilleMask);
    wallShare = wallShare.mul(float(1).sub(grilleMask));
    height = height.add(grilleMask.mul(0.02));
  }

  // Balconies: slab edge, railing or solid parapet, shaded recess, and the slab's shadow on the floor below.
  const span = inRange(dx, -1, bayW.mul(0.43), aa);
  const balconyCol = step(hash2(bayI.add(seedI.mul(7)), 19), balconyShare).mul(notBlank);
  const slabEdge = inRange(vm, -1, 0.16, aa).mul(span).mul(balcony);
  const railZone = inRange(vm, 0.16, 1.16, aa).mul(span).mul(balcony);
  const recess = span.mul(balcony).mul(float(1).sub(hole)).mul(step(0.16, vm));
  const slabShadow = inRange(vm, floorH.sub(0.35), floorH.add(1), aa)
    .mul(span)
    .mul(balconyCol)
    .mul(step(floorI.add(2).mul(floorH), roofY.sub(floorLine).add(0.45)))
    .mul(float(1).sub(shopFloor))
    .mul(above);
  wallColor = mix(wallColor, wallColor.mul(0.74), recess);
  wallColor = mix(wallColor, wallColor.mul(0.62), slabShadow);
  wallColor = mix(wallColor, surroundCol, slabEdge);
  wallShare = wallShare.mul(float(1).sub(slabEdge));
  const solidParapet = step(0.6, hb(7));
  const topRail = inRange(vm, 1.1, 1.16, aa);
  const parapetColor = mix(wallColor, finishBase.mul(1.04), solidParapet);
  let railing: FloatNode = topRail.add(inRange(vm, 0.16, 0.2, aa)).min(1);
  if (full) railing = max(railing, gridLine(du.div(0.11), 0.065, aa.div(0.11)).mul(fine));
  const railingColor = mix(mix(wallColor.mul(0.5), railColor, railing), parapetColor, solidParapet);
  wallColor = mix(wallColor, railingColor, railZone);
  wallShare = wallShare.mul(float(1).sub(railZone));
  height = height
    .add(slabEdge.mul(0.1))
    .add(railZone.mul(mix(railing, float(1), solidParapet)).mul(0.08))
    .sub(recess.mul(0.02));

  // Split AC units hung beside and under windows.
  const acRnd = hash2(bayI.add(seedI.mul(31)), floorI.add(7));
  const acX = du.sub(halfWm.mul(0.15));
  const acY = vm.sub(cy.sub(halfHm).sub(0.78));
  const acBox = inRange(acX, 0, 0.8, aa)
    .mul(inRange(acY, 0, 0.55, aa))
    .mul(step(acRnd, acShare))
    .mul(windowFloor)
    .mul(float(1).sub(balcony))
    .mul(float(1).sub(curtainWall))
    .mul(mid);
  const fanD = acX
    .sub(0.53)
    .mul(acX.sub(0.53))
    .add(acY.sub(0.27).mul(acY.sub(0.27)));
  const fan = float(1)
    .sub(smoothstep(0.03, 0.036, fanD))
    .mul(fine);
  const acShadow = inRange(acX, 0.05, 0.85, aa)
    .mul(inRange(acY, -0.18, 0, aa))
    .mul(step(acRnd, acShare))
    .mul(windowFloor)
    .mul(float(1).sub(balcony))
    .mul(float(1).sub(curtainWall))
    .mul(mid);
  wallColor = mix(wallColor, wallColor.mul(0.7), acShadow);
  wallColor = mix(wallColor, mix(vec3(0.88, 0.88, 0.86), vec3(0.32, 0.33, 0.34), fan.mul(0.8)), acBox);
  wallShare = wallShare.mul(float(1).sub(acBox));
  height = height.add(acBox.mul(0.12));

  // ── Ground-floor shops ──────────────────────────────────────────────────────────────────────────
  const shopMask = shopFloor.mul(floorFits);
  const shopRnd = hash2(bayI.add(seedI.mul(53)), float(11));
  const openTop = floorH.mul(0.66);
  const signLo = openTop.add(0.26);
  const signHi = floorH.sub(0.1);
  const pierHalf = fr((f) => f.shopFrame.pierWidth).mul(0.5);
  const shopHalf = bayW.mul(0.5).sub(pierHalf);
  const inShop = inRange(dx, -1, shopHalf, aa)
    .mul(inRange(vm, -1, openTop, aa))
    .mul(shopMask);
  const housing = inRange(dx, -1, shopHalf, aa)
    .mul(inRange(vm, openTop, openTop.add(0.24), aa))
    .mul(shopMask);
  const inSign = inRange(dx, -1, bayW.mul(0.5).sub(0.08), aa)
    .mul(inRange(vm, signLo, signHi, aa))
    .mul(shopMask);
  const isOpen = step(shopRnd, shopOpen);
  // Closed: corrugated rolling shutter, bottom rail, dust.
  const shutterPaint = palette(LOOK.shutters, hash2(bayI, seedI.add(3)));
  const rib = sin(vm.mul((Math.PI * 2) / 0.075))
    .mul(0.5)
    .add(0.5);
  const shutter = shutterPaint
    .mul(mix(float(1), rib.mul(0.14).add(0.86), fine))
    .mul(mix(float(1), float(0.55), inRange(vm, -1, 0.1, aa)));
  // Open: lit back wall, shelves of goods along the sides, a deep doorway in the middle.
  const goodsCell = floor(du.div(LOOK.goodsCell));
  const shelfRow = floor(vm.div(0.42));
  const goods = palette(LOOK.goods, hash2(goodsCell.add(bayI.mul(17)), shelfRow.add(seedI)));
  const shelfLine = gridLine(vm.div(0.42), 0.06, aa.div(0.42));
  const onShelf = step(0.5, dx).mul(inRange(vm, 0.2, openTop.sub(0.3), aa));
  const backWall = vec3(0.74, 0.69, 0.6);
  let interior: Vec3Node = mix(backWall, mix(backWall, goods, LOOK.goodsContrast).mul(0.85), onShelf.mul(mid));
  interior = mix(interior, vec3(0.3, 0.27, 0.22), onShelf.mul(shelfLine).mul(fine));
  interior = mix(interior, vec3(0.42, 0.36, 0.28), step(dx, 0.45).mul(step(vm, 2.1)));
  const shopFront = mix(shutter, mix(interior, reflection, fresnel.mul(0.35)), isOpen);
  wallColor = mix(wallColor, shopFront, inShop);
  wallShare = wallShare.mul(float(1).sub(inShop));
  // Piers between the bays (surround material), steel shutter guide rails at both jambs, and a housing box that is
  // grey steel or painted to match the wall.
  const pier = inRange(dx, shopHalf, bayW.mul(0.5), aa)
    .mul(inRange(vm, -1, openTop.add(0.24), aa))
    .mul(shopMask)
    .mul(fr((f) => (f.shopFrame.pier === 'surround' ? 1 : 0)));
  const guideRail = inRange(dx, shopHalf.sub(0.05), shopHalf, aa)
    .mul(inRange(vm, -1, openTop, aa))
    .mul(shopMask)
    .mul(mid);
  const housingCol = mix(
    pickColor((s) => s.frame.shopFrame.housing),
    finishBase.mul(0.92),
    step(
      hb(21),
      fr((f) => f.shopFrame.housingMatch),
    ),
  );
  wallColor = mix(wallColor, surroundCol, pier);
  wallShare = wallShare.mul(float(1).sub(pier));
  wallColor = mix(
    wallColor,
    pickColor((s) => s.frame.shopFrame.railColor),
    guideRail,
  );
  wallShare = wallShare.mul(float(1).sub(guideRail));
  wallColor = mix(wallColor, housingCol, housing);
  wallShare = wallShare.mul(float(1).sub(housing));
  emissive = emissive.add(
    interior
      .mul(inShop.mul(isOpen).mul(LOOK.interiorGlow))
      .mul(NIGHT.shopGlow.add(1))
      .mul(mix(vec3(1, 1, 1), rgb(TIME_OF_DAY.shopTint), NIGHT.factor)),
  );
  height = height
    .add(inShop.mul(isOpen).mul(-0.1))
    .add(inShop.mul(float(1).sub(isOpen)).mul(rib.mul(0.006).mul(fine).sub(0.03)))
    .add(housing.mul(0.06))
    .add(pier.mul(surrRelief.mul(0.8).add(0.01)));
  roughness = mix(roughness, mix(float(0.55), float(0.3), isOpen), inShop);

  // Sign boards on a share of the bays: calm colours, contrasting abstract lettering (no real text), some backlit.
  const signRnd = hash2(bayI.add(seedI.mul(29)), float(23));
  const hasSign = step(hash2(bayI.add(seedI.mul(37)), float(41)), LOOK.signShare);
  const signColor = palette(LOOK.signs, signRnd);
  const signLum = dot(signColor, vec3(0.3, 0.55, 0.15));
  const letterColor = mix(vec3(0.98, 0.96, 0.9), vec3(0.08, 0.08, 0.1), step(0.55, signLum));
  const signH = signHi.sub(signLo);
  const sv = vm.sub(signLo).div(signH);
  let signFace: Vec3Node = signColor;
  if (full) {
    const glyph = step(0.35, hash2(floor(du.div(0.16)).add(bayI.mul(31)), floor(sv.mul(3)).add(seedI)))
      .mul(inRange(sv, 0.28, 0.74, 0.01))
      .mul(step(dx, bayW.mul(0.32)))
      .mul(step(0.25, fract(du.div(0.16))));
    const border = float(1).sub(inRange(sv, 0.08, 0.92, 0.01).mul(inRange(dx, -1, bayW.mul(0.5).sub(0.14), aa)));
    signFace = mix(signFace, letterColor, glyph.mul(mid));
    signFace = mix(signFace, signColor.mul(0.6), border.mul(mid));
  }
  // Far away signs blend towards the wall finish instead of striping whole blocks.
  signFace = mix(mix(finishBase, signColor, LOOK.signFarTint), signFace, mid);
  // Bays without a sign keep a plain housing strip in a muted, wall-derived colour.
  const finishGrey = vec3(dot(finishBase, vec3(0.3, 0.55, 0.15)));
  const plainStrip = mix(finishBase, finishGrey, LOOK.signlessHousing).mul(LOOK.signlessShade);
  wallColor = mix(wallColor, mix(plainStrip, signFace, hasSign), inSign);
  wallShare = wallShare.mul(float(1).sub(inSign));
  emissive = emissive.add(
    signFace.mul(inSign.mul(hasSign).mul(step(signRnd, 0.45)).mul(0.18)).mul(NIGHT.signGlow.mul(isOpen).add(1)),
  );
  height = height.add(inSign.mul(mix(float(0.03), float(0.07), hasSign)));
  roughness = mix(roughness, mix(float(0.7), float(0.45), hasSign), inSign);

  // Shop awnings: slanted fabric (optionally striped, scalloped valance) or a metal roll over the opening, with a
  // soft shadow on the shopfront below. Far away they blend to their average tone so blocks stay colourful.
  const awnRnd = hash2(bayI.add(seedI.mul(61)), float(67));
  const hasAwning = step(awnRnd, float(LOOK.awningShare).add(isOpen.mul(LOOK.awningOpenBoost))).mul(shopMask);
  const awnKind = hash2(bayI.add(seedI.mul(67)), float(71));
  const isMetal = step(awnKind, LOOK.awningMetalShare);
  const isStriped = step(hash2(bayI.add(seedI.mul(71)), float(73)), LOOK.awningStripeShare).mul(float(1).sub(isMetal));
  // Top edge flush with the shutter housing, so the canopy hangs over the opening and never covers the sign board.
  const awnBottom = openTop.add(0.24 - LOOK.awningHeight);
  const awnH = float(LOOK.awningHeight);
  const awnT = clamp(vm.sub(awnBottom).div(awnH), 0, 1);
  const awnHalf = bayW.mul(0.5).sub(0.12);
  let valanceEdge: FloatNode = awnBottom;
  if (full) {
    const sc = fract(du.div(LOOK.awningScallopWidth).add(0.5)).mul(2).sub(1);
    const round = max(float(1).sub(sc.mul(sc)), 0).sqrt();
    const scallop = float(1).sub(round).mul(LOOK.awningScallopDepth).mul(float(1).sub(isMetal));
    valanceEdge = awnBottom.add(mix(float(0), scallop, mid));
  }
  const awnMask = inRange(dx, -1, awnHalf, aa)
    .mul(inRange(vm, valanceEdge, awnBottom.add(awnH), aa))
    .mul(hasAwning);
  const awnFabric = palette(LOOK.awnings, hash2(bayI.add(seedI.mul(79)), float(83)));
  const awnMetal = palette(LOOK.awningMetals, hash2(bayI.add(seedI.mul(79)), float(83)));
  const awnCream = rgb(LOOK.awningCream);
  const awnAverage = mix(mix(awnFabric, awnCream, isStriped.mul(0.4)), awnMetal, isMetal);
  let awnColor: Vec3Node = mix(awnFabric, awnMetal, isMetal);
  const awnRoughness: FloatNode = mix(float(0.82), float(0.45), isMetal);
  if (full) {
    const stripe = mod(floor(du.div(LOOK.awningStripeWidth)), float(2));
    awnColor = mix(awnColor, awnCream, stripe.mul(isStriped).mul(mid));
    const ridge = sin(du.mul((Math.PI * 2) / 0.09))
      .mul(0.5)
      .add(0.5);
    awnColor = awnColor.mul(mix(float(1), ridge.mul(0.16).add(0.88), isMetal.mul(fine)));
  }
  awnColor = awnColor.mul(awnT.mul(0.28).add(0.82));
  awnColor = mix(awnAverage.mul(awnT.mul(0.28).add(0.82)), awnColor, mid);
  const awnShadow = inRange(dx, -1, awnHalf.add(0.04), aa)
    .mul(inRange(vm, awnBottom.sub(LOOK.awningShadowLength), awnBottom, aa))
    .mul(float(1).sub(awnMask))
    .mul(hasAwning)
    .mul(
      float(1)
        .sub(smoothstep(0, LOOK.awningShadowLength, awnBottom.sub(vm)))
        .mul(LOOK.awningShadowStrength),
    );
  const awnUnder = awnShadow.mul(float(1).sub(isOpen.mul(0.35)));
  wallColor = mix(wallColor, wallColor.mul(0.3), awnUnder);
  wallColor = mix(wallColor, awnColor, awnMask);
  wallShare = wallShare.mul(float(1).sub(awnMask));
  emissive = emissive.mul(float(1).sub(awnUnder.mul(0.4)));
  height = height.add(awnMask.mul(float(1).sub(awnT).mul(LOOK.awningOut).add(0.03)));
  roughness = mix(roughness, awnRoughness, awnMask);

  // Street dirt band (splashes and dust) and parapet coping.
  const dirt = float(1)
    .sub(smoothstep(0.3, LOOK.dirtHeight, v))
    .mul(valueNoise(u.mul(1.3), v.mul(3)).mul(0.45).add(0.55));
  wallColor = mix(wallColor, wallColor.mul(vec3(0.72, 0.68, 0.6)), dirt.mul(0.6));
  // Parapet: coping, a projecting cornice band in the surround material and the shadow line it casts below.
  // Top floors may reach up to 0.45 m past the roof line (floorFits), so the cornice is left off a building whose
  // topmost window surround (or shop sign on a one-storey shop row) would run into the band.
  const corniceH = fr((f) => f.cornice.height);
  const corniceBottom = corniceH.add(0.12);
  const fittingFloors = floor(roofY.sub(floorLine).add(0.45).div(floorH));
  const openingTop = holeTop.add(hasSurround.mul(surrReveal.add(mix(surrHead, surrW, arched))));
  const topFeature = mix(openingTop, signHi, shops.mul(step(fittingFloors, 1.5)));
  const corniceRoom = roofY.sub(floorLine).sub(fittingFloors.sub(1).mul(floorH)).sub(topFeature);
  const corniceOn = step(0.001, corniceH).mul(step(corniceBottom.add(0.05), corniceRoom));
  const coping = inRange(fromTop, -1, 0.12, aa);
  const corniceBand = inRange(fromTop, 0.12, corniceBottom, aa).mul(corniceOn);
  wallColor = mix(wallColor, mix(surroundCol, vec3(0.8, 0.78, 0.74), 0.5), coping);
  wallShare = wallShare.mul(float(1).sub(coping));
  wallColor = mix(wallColor, surroundCol, corniceBand);
  wallShare = wallShare.mul(float(1).sub(corniceBand));
  height = height.add(coping.mul(0.03));
  if (full) {
    const corniceShadow = smoothstep(corniceBottom.sub(aa), corniceBottom, fromTop)
      .mul(float(1).sub(smoothstep(corniceBottom, corniceBottom.add(0.22), fromTop)))
      .mul(mid);
    wallColor = mix(wallColor, wallColor.mul(0.6), corniceShadow.mul(corniceOn).mul(fr((f) => f.cornice.shadow)));
    height = mix(
      height,
      fr((f) => f.cornice.relief),
      corniceBand,
    );
  }

  // ── Roofs ───────────────────────────────────────────────────────────────────────────────────────
  const roofTile = hash2(floor(p.x.div(2.5)), floor(p.z.div(2.5)))
    .mul(0.14)
    .add(0.86);
  const roofLine = max(gridLine(p.x.div(2.5), 0.012, aa.div(2.5)), gridLine(p.z.div(2.5), 0.012, aa.div(2.5)));
  const roofStain = valueNoise(p.x.div(3), p.z.div(3)).mul(0.16).add(0.88);
  const membrane = rgb(LOOK.roofs.bitumen).mul(kBitumen).add(rgb(LOOK.roofs.silver).mul(kSilver));
  /** Roof tone without fine detail (also the far roof colour, so distant blocks keep the variety). */
  const roofBase = wall.mul(kTiles.add(kScreed.mul(0.94))).add(membrane);
  // Membrane strips run along the building's main wall direction (seeded tangent of the roof is unknown here,
  // so world x/z by seed parity is used); screed gets patched repair squares.
  const along = mix(p.x, p.z, step(0.5, hb(15)));
  const seamLine = gridLine(along.div(LOOK.roofs.seam), 0.03, aa.div(LOOK.roofs.seam));
  const stripTone = hash2(floor(along.div(LOOK.roofs.seam)), seedI)
    .mul(0.1)
    .add(0.95);
  const patch = step(hash2(floor(p.x.div(1.7)), floor(p.z.div(1.7)).add(seedI)), LOOK.roofs.patchShare);
  const tileLook = roofTile.mul(mix(float(1), float(0.82), roofLine));
  const screedLook = mix(float(1), float(0.9), patch.mul(mid));
  const membraneLook = stripTone.mul(mix(float(1), float(0.75), seamLine.mul(mid)));
  const roofColor = roofBase
    .mul(kTiles.mul(tileLook).add(kScreed.mul(screedLook)).add(kBitumen.add(kSilver).mul(membraneLook)))
    .mul(roofStain);

  // Fade windows and shopfronts to an average tone with distance (no shimmer far away).
  // Far glass keeps the smooth sky reflection (no per-pane detail), so distant towers don't read as navy boxes.
  const farGlass = mix(glass.mul(0.45), reflection.mul(glass.mul(2.2).add(0.35)), fresnel.mul(reflective));
  const average = mix(finishBase, farGlass, winW.mul(winH).mul(float(1).sub(blankBays)).mul(0.7));
  // Rain darkens the walls (glass and lit windows are added on top through the emissive / other layers).
  const facadeColor = mix(average, wallColor, detail).mul(
    mix(float(1), float(WEATHER.wet.darkenWalls), WEATHER_UNIFORMS.wet),
  );

  material.name = 'buildings';
  const notProp = float(1).sub(isProp);
  const roofFinal = mix(roofBase, roofColor, detail);
  const surfaceColor = mix(facadeColor, tex ? roofFinal.mul(tex.color) : roofFinal, roof);
  // Tree canopies: leaf clumps, sun-bleached tips and darker undersides instead of flat green balls.
  const fo = LOOK.foliage;
  const leaf = step(fo.greenOverRed, wall.g.div(wall.r.add(0.01)))
    .mul(step(fo.greenOverBlue, wall.g.div(wall.b.add(0.01))))
    .mul(isProp);
  const clumps = valueNoise(p.x.add(p.y.mul(0.6)).div(fo.clump), p.z.sub(p.y.mul(0.8)).div(fo.clump));
  const grainLeaf = valueNoise(p.x.add(p.z).div(fo.grain), p.y.sub(p.z.mul(0.5)).div(fo.grain));
  const leafLight = mix(float(fo.range[0]), float(fo.range[1]), clumps).mul(
    mix(float(1), grainLeaf.mul(0.2).add(0.9), mid),
  );
  const under = mix(float(fo.underShade), float(1), clamp(n.y.mul(0.5).add(0.5), 0, 1));
  const leafColor = mix(wall, wall.mul(rgb(fo.sunTint)).mul(1.25), clumps.mul(clumps).mul(fo.tintShare))
    .mul(leafLight)
    .mul(under);
  const propColor = mix(wall, mix(wall.mul(under), leafColor, detail), leaf);
  material.colorNode = mix(propColor, surfaceColor, notProp);
  material.roughnessNode = mix(
    float(0.88),
    mix(roughness, mix(float(0.92), float(0.6), kSilver), roof),
    detail.mul(notProp),
  );
  // Night beyond the detail range: whole window cells lit by the same share (city lights), averaged out far away
  // where a cell is smaller than a pixel; lamp heads on the street-lamp props glow.
  const farCellLit = step(float(1).sub(NIGHT.windowShare), hash2(bayI.add(seedI.mul(13)), floorI.add(7.1)));
  // The averaged far glow is half as bright: a uniform warm wash read as fog over the far city, not as lights.
  const farCell = mix(farCellLit, NIGHT.windowShare.mul(0.5), smoothstep(500, 1300, dist));
  const farWindows = vec3(0.95, 0.74, 0.46)
    .mul(
      farCell
        .mul(winW)
        .mul(winH)
        .mul(float(1).sub(blankBays))
        .mul(float(1).sub(isGround.mul(shops)))
        .mul(above),
    )
    .mul(NIGHT.farWindowGlow);
  const lampHead = step(abs(wall.r.sub(STREET_LIGHTS.headVertexColor[0])), STREET_LIGHTS.headColorTolerance)
    .mul(step(abs(wall.g.sub(STREET_LIGHTS.headVertexColor[1])), STREET_LIGHTS.headColorTolerance))
    .mul(step(abs(wall.b.sub(STREET_LIGHTS.headVertexColor[2])), STREET_LIGHTS.headColorTolerance))
    .mul(isProp);
  material.emissiveNode = emissive
    .mul(detail)
    .add(farWindows.mul(float(1).sub(detail)))
    .mul(float(1).sub(roof))
    .mul(notProp)
    .add(rgb(STREET_LIGHTS.headColor).mul(lampHead.mul(NIGHT.lampGlow)));
  const procedural = full
    ? bumpNormal(
        mix(
          height,
          roofLine
            .mul(kTiles)
            .add(seamLine.mul(kBitumen.add(kSilver)))
            .mul(-0.01),
          roof,
        )
          .mul(fine)
          .mul(notProp)
          .add(
            clumps
              .mul(fo.bump)
              .add(grainLeaf.mul(fo.bump * 0.3))
              .mul(leaf)
              .mul(mid),
          ),
        LOOK.bumpMaxSlope,
      )
    : null;
  // The photo's normal offset on plain wall and roof only (glass, frames and signs stay smooth), world to view by
  // the camera.
  material.normalNode = tex
    ? normalize(
        (procedural ?? normalViewGeometry).add(
          cameraViewMatrix.mul(vec4(tex.perturb.mul(mix(wallShare, float(1), roof)), 0)).xyz,
        ),
      )
    : procedural;
  // Lumpy crown silhouettes: canopy vertices move along their normal by a coarse noise (shadow pass included).
  // Procedural trees carry their wind weight in the seed, +2 on double-sided leaf cards (no lumps there, or the two
  // sides would part). Sway phase follows world position, so neighbouring trees move a little out of step.
  const lp = positionLocal;
  const lump = valueNoise(lp.x.add(lp.y.mul(0.5)).div(fo.lumpSize), lp.z.sub(lp.y.mul(0.6)).div(fo.lumpSize)).sub(0.45);
  const card = step(1.5, seed).mul(isProp);
  const swayW = seed.sub(card.mul(2)).mul(leaf);
  const phase = lp.x.mul(0.21).add(lp.z.mul(0.17));
  const gust = time.mul(fo.swaySpeed);
  const sway = vec3(
    sin(gust.add(phase)).mul(fo.sway),
    sin(gust.mul(5).add(lp.x.mul(3)).add(lp.y.mul(2)))
      .mul(fo.flutter)
      .mul(card),
    sin(gust.mul(0.8).add(phase.mul(1.3)).add(1.7)).mul(fo.sway),
  ).mul(swayW);
  material.positionNode = lp.add(normalLocal.mul(lump.mul(fo.lumps).mul(leaf).mul(float(1).sub(card)))).add(sway);
  if (lod) {
    // LOD tiles: collapse the vertices of chunks that are currently drawn at full detail (bit set in the mask).
    material.name = 'buildings_lod';
    const mask = uniform(0).onObjectUpdate(({ object }) => Number(object?.userData['lodMask'] ?? 0));
    const chunk = attribute('_chunk', 'float').mul(16).round();
    const bit = mod(floor(mask.div(pow(float(2), chunk))), float(2));
    material.positionNode = mix(positionLocal, vec3(0, -100000, 0), step(0.5, bit));
  }
}
