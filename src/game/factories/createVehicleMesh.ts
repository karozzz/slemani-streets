import {
  BoxGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Path,
  Shape,
  TorusGeometry,
  Vector2,
  BufferAttribute,
  AdditiveBlending,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type Material,
  type BufferGeometry,
  type Object3D,
} from 'three/webgpu';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, float, mix, smoothstep, uv, vec3 } from 'three/tsl';
import { CAR_LIGHTS } from '../../content/timeOfDay';
import type { VehicleClass } from '../../content/vehicles';
import {
  createTrafficVehicleGeometry,
  TRAFFIC_GLASS_COLOR,
  TRAFFIC_MODEL_DIMENSIONS,
  TRAFFIC_PLATE_COLOR,
  TRAFFIC_WHEEL_COLORS,
  trafficPlateY,
} from './createTrafficVehicleGeometry';
import { Part } from './meshKit';
import { WORLD_SIGNS } from '../../content/worldSigns';
import { STOCK_MODS, type CarMods, type RimFinish, type RimStyle, type Tint } from '../../content/workshop';
import { signAtlas } from '../world/SignAtlas';
import { SIGN_LAYOUT, plateItem, uvRect } from '../world/worldSigns';

type Livery = VehicleClass['liveries'][number];

export interface VehicleLightState {
  brake: boolean;
  reverse: boolean;
  left: boolean;
  right: boolean;
  head: boolean;
}

export interface VehicleVisual {
  readonly root: Group;
  /** Everything except the wheels (a child of `root`), so the body can roll and pitch independently of them. */
  readonly body: Group;
  /** Wheel pivots in FL, FR, RL, RR order (steer about Y, spin about X on the child). */
  readonly wheels: ReadonlyArray<{ readonly pivot: Group; readonly spin: Object3D }>;
  /**
   * Swaps the lamp meshes between shared on/off materials (so no new shader is ever needed).
   * A material is only reassigned when its lamp state changes; calling this every frame is allocation-free.
   */
  setLights(state: VehicleLightState): void;
  /**
   * The driver's steering wheel (inside `body`, left seat). Its column axis is local Z: set `rotation.z` to turn it
   * (positive = anticlockwise as the driver sees it, i.e. a left turn).
   */
  readonly steeringWheel: Object3D;
  readonly wheelCenterY: number;
  dispose(): void;
}

/** Tyre width in metres (visual only; the physics wheels have no width). */
export const TYRE_WIDTH = 0.21;
/** Gap between the tyre's outer face and the body side. */
const TYRE_TUCK = 0.015;
/** Wheel-arch clearance over the tyre radius. */
const ARCH_CLEARANCE = 0.05;
/** Body-side bevel of the extruded shells. */
const SHELL_BEVEL = 0.04;
/** Crease angle (rad) above which shell edges stay hard while curved surfaces are smoothed. */
const CREASE = 0.9;

// Side-profile heights above the ground (m). Together with cls.body they define the three-box sedan silhouette.
const BELT = 0.97;
const HOOD_COWL = 0.95;
const DECK = 0.99;
const TAIL = 1.0;
const SILL = 0.2;
const BUMPER_BOTTOM = 0.28;
const NOSE_INSET = 0.1;
/** Yaw (rad) of the lamp clusters' outer ends towards the body corners. */
const LAMP_SWEEP = 0.05;
/** Thickness of the door slabs and of the cabin side frames. */
const DOOR_T = 0.06;
const FRAME_T = 0.05;

type Point = readonly [number, number];
type Point3 = readonly [number, number, number];

/**
 * Extrudes an outline given in (z, height-above-ground) across `width`, centred on x = 0.
 * `bevelOffset = -bevel` keeps the mid-section exactly on the outline, so bounding boxes stay true to the dimensions.
 */
function shell(shape: Shape, width: number, bevel: number, ground: number, smooth: boolean): BufferGeometry {
  const depth = width - bevel * 2;
  const g = new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 2,
    curveSegments: 6,
  });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2); // shape x -> world +Z (rear), extrusion -> X
  g.translate(0, ground, 0);
  return smooth ? toCreasedNormals(g, CREASE) : g;
}

function polygon(points: ReadonlyArray<Point>): Shape {
  const shape = new Shape();
  points.forEach(([u, v], i) => (i === 0 ? shape.moveTo(u, v) : shape.lineTo(u, v)));
  shape.closePath();
  return shape;
}

interface SharedMaterials {
  readonly glass: Readonly<Record<Tint, MeshStandardMaterial>>;
  readonly rimBlack: MeshStandardMaterial;
  readonly plastic: MeshStandardMaterial;
  readonly fabric: MeshStandardMaterial;
  readonly carpet: MeshStandardMaterial;
  readonly headliner: MeshStandardMaterial;
  readonly trim: MeshStandardMaterial;
  readonly liner: MeshStandardMaterial;
  readonly chrome: MeshStandardMaterial;
  readonly alloy: MeshStandardMaterial;
  readonly disc: MeshStandardMaterial;
  readonly tyre: MeshStandardMaterial;
  readonly plate: MeshStandardMaterial;
  readonly headDay: MeshStandardMaterial;
  readonly headOn: MeshStandardMaterial;
  readonly brakeOff: MeshStandardMaterial;
  readonly brakeOn: MeshStandardMaterial;
  /** Tail lamps lit as position lights while the headlights are on. */
  readonly tailOn: MeshStandardMaterial;
  readonly reverseOff: MeshStandardMaterial;
  readonly reverseOn: MeshStandardMaterial;
  readonly indicatorOff: MeshStandardMaterial;
  readonly indicatorOn: MeshStandardMaterial;
}

let sharedCache: SharedMaterials | null = null;
const paints = new Map<string, MeshStandardMaterial>();
const signs = new Map<string, MeshStandardMaterial>();

function lamp(
  color: readonly [number, number, number],
  emissive: readonly [number, number, number],
  intensity: number,
): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: new Color(...color),
    emissive: new Color(...emissive),
    emissiveIntensity: intensity,
    roughness: 0.25,
  });
}

/** Brake lamps over tail lamps: the brake wins, the headlights light the tails as position lights. */
function tailMaterial(m: SharedMaterials, state: VehicleLightState): MeshStandardMaterial {
  return state.brake ? m.brakeOn : state.head ? m.tailOn : m.brakeOff;
}

/** A random fictional plate of the world-sign atlas (a car without a chosen one). */
export const randomPlate = (): number => Math.floor(Math.random() * WORLD_SIGNS.plates.count);

/** Maps the plate boxes' 0..1 face UVs onto fictional plate `index` of the world-sign atlas. */
function plateUv(g: BufferGeometry, index: number): BufferGeometry {
  const [u0, v0, u1, v1] = uvRect(SIGN_LAYOUT, plateItem(index % WORLD_SIGNS.plates.count));
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  return g;
}

/** How much each workshop tint darkens the glass colour (the sedan's panes and the traffic bodies' baked glass). */
const TINT_SHADE: Readonly<Record<Tint, number>> = { none: 1, light: 0.7, dark: 0.35 };

function glassMaterial(opacity: number, shade: number): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: new Color(0.07 * shade, 0.09 * shade, 0.12 * shade),
    roughness: 0.08,
    metalness: 0.55,
    transparent: true,
    opacity,
    depthWrite: false,
    side: DoubleSide,
  });
}

/** The rim face's material for a workshop finish (`body` wears the car's paint). */
function rimMaterial(m: SharedMaterials, finish: RimFinish, paint: MeshStandardMaterial): MeshStandardMaterial {
  return finish === 'chrome' ? m.chrome : finish === 'black' ? m.rimBlack : finish === 'body' ? paint : m.alloy;
}

/** Spokes per rim style: count and width (m); the steel wheel is a closed face with no spokes. */
const SPOKES: Readonly<Record<RimStyle, readonly [number, number]>> = {
  five: [5, 0.045],
  mesh: [12, 0.016],
  three: [3, 0.1],
  steel: [0, 0],
};

function sharedMaterials(): SharedMaterials {
  sharedCache ??= {
    // Tinted but see-through so the cabin shows; transparent surfaces never write depth, so they cannot hide the seats.
    // Workshop tint only darkens and closes the pane: the factory glass is `none`.
    glass: {
      none: glassMaterial(0.45, TINT_SHADE.none),
      light: glassMaterial(0.68, TINT_SHADE.light),
      dark: glassMaterial(0.88, TINT_SHADE.dark),
    },
    rimBlack: new MeshStandardMaterial({ color: new Color(0.03, 0.03, 0.035), roughness: 0.35, metalness: 0.6 }),
    plastic: interiorMaterial(new Color(0.11, 0.112, 0.118), 0.78),
    fabric: interiorMaterial(new Color(0.42, 0.37, 0.3), 0.95),
    carpet: interiorMaterial(new Color(0.05, 0.05, 0.055), 1),
    headliner: interiorMaterial(new Color(0.55, 0.52, 0.47), 0.95),
    trim: new MeshStandardMaterial({ color: new Color(0.04, 0.04, 0.045), roughness: 0.7, metalness: 0.1 }),
    liner: new MeshStandardMaterial({
      color: new Color(0.02, 0.02, 0.022),
      roughness: 0.95,
      metalness: 0,
      side: DoubleSide,
    }),
    chrome: new MeshStandardMaterial({ color: new Color(0.8, 0.8, 0.82), roughness: 0.2, metalness: 1 }),
    // Half-metallic so the spokes stay light in shade (a full metal only shows the dim environment map).
    alloy: new MeshStandardMaterial({ color: new Color(0.74, 0.75, 0.77), roughness: 0.38, metalness: 0.45 }),
    disc: new MeshStandardMaterial({ color: new Color(0.1, 0.1, 0.11), roughness: 0.6, metalness: 0.6 }),
    tyre: new MeshStandardMaterial({ color: new Color(0.03, 0.03, 0.03), roughness: 0.92, metalness: 0 }),
    plate: signAtlas().plateMaterial,
    headDay: lamp([0.95, 0.95, 0.9], [0.9, 0.9, 0.8], 0.45),
    headOn: lamp([0.95, 0.95, 0.9], [0.95, 0.93, 0.8], 2.6),
    brakeOff: lamp([0.5, 0.02, 0.02], [0.9, 0.02, 0.02], 0.2),
    brakeOn: lamp([0.5, 0.02, 0.02], [0.9, 0.02, 0.02], 2.4),
    tailOn: lamp([0.5, 0.02, 0.02], [0.9, 0.02, 0.02], CAR_LIGHTS.tailOn),
    reverseOff: lamp([0.8, 0.8, 0.78], [0.8, 0.8, 0.78], 0.05),
    reverseOn: lamp([0.9, 0.9, 0.9], [0.9, 0.92, 1], 2.4),
    indicatorOff: lamp([0.6, 0.32, 0.02], [0.9, 0.5, 0.02], 0.1),
    indicatorOn: lamp([0.7, 0.4, 0.02], [1, 0.55, 0.02], 3),
  };
  return sharedCache;
}

/** Share of its own colour an interior surface emits: a cheap cabin fill light, so seats read through the glass. */
const INTERIOR_FILL = 0.35;

/** Matte interior material with a little self-light (the cabin only gets ambient light through the roof). */
function interiorMaterial(color: Color, roughness: number): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color,
    roughness,
    metalness: 0,
    emissive: color,
    emissiveIntensity: INTERIOR_FILL,
  });
}

/** Colour key at 1/64 steps (invisible difference), so taken traffic cars of one colour share a material. */
function colorKey(c: readonly [number, number, number], extra: string): string {
  return `${c.map((v) => Math.round(v * 64)).join(',')}|${extra}`;
}

function paintMaterial(
  c: readonly [number, number, number],
  roughness: number,
  metalness: number,
): MeshStandardMaterial {
  const key = colorKey(c, `${roughness},${metalness}`);
  let m = paints.get(key);
  if (!m) {
    m = new MeshStandardMaterial({ color: new Color(...c), roughness, metalness });
    paints.set(key, m);
  }
  return m;
}

function signMaterial(c: readonly [number, number, number]): MeshStandardMaterial {
  const key = colorKey(c, 'sign');
  let m = signs.get(key);
  if (!m) {
    m = new MeshStandardMaterial({
      color: new Color(...c),
      roughness: 0.5,
      emissive: new Color(...c),
      emissiveIntensity: 0.15,
    });
    signs.set(key, m);
  }
  return m;
}

/** A tyre with a rounded shoulder, axis along X; bead radius `bead` leaves room for the rim. */
function tyreGeometry(radius: number, bead: number): BufferGeometry {
  const hw = TYRE_WIDTH / 2;
  const profile = [
    [bead, -hw],
    [radius - 0.03, -hw],
    [radius - 0.01, -hw + 0.012],
    [radius, -hw + 0.04],
    [radius, hw - 0.04],
    [radius - 0.01, hw - 0.012],
    [radius - 0.03, hw],
    [bead, hw],
    [bead, -hw],
  ].map(([r, a]) => new Vector2(r, a));
  const g = new LatheGeometry(profile, 24);
  g.rotateZ(Math.PI / 2);
  return g;
}

interface RimGeometries {
  readonly disc: BufferGeometry;
  readonly alloy: BufferGeometry;
}

/** Recessed brake-disc backing plus a spoked (or closed steel) face with lip and hub cap, on the +X (outer) side. */
function rimGeometries(radius: number, style: RimStyle): RimGeometries {
  const bead = radius * 0.62;
  const hw = TYRE_WIDTH / 2;
  const disc = new CylinderGeometry(bead, bead, 0.02, 20);
  disc.rotateZ(Math.PI / 2);
  disc.translate(hw - 0.045, 0, 0);

  const parts: BufferGeometry[] = [];
  const faceX = hw - 0.03;
  const [count, width] = SPOKES[style];
  for (let i = 0; i < count; i++) {
    const spoke = new BoxGeometry(0.014, width, bead * 0.8);
    spoke.translate(faceX, 0, bead * 0.4 + 0.02);
    spoke.rotateX((i * Math.PI * 2) / count);
    parts.push(spoke);
  }
  if (count === 0) {
    const face = new CylinderGeometry(bead * 0.95, bead * 0.95, 0.012, 20);
    face.rotateZ(Math.PI / 2);
    face.translate(faceX - 0.004, 0, 0);
    parts.push(face);
  }
  const lip = new CylinderGeometry(bead, bead, 0.05, 20, 1, true);
  lip.rotateZ(Math.PI / 2);
  lip.translate(hw - 0.055, 0, 0);
  const hub = new CylinderGeometry(0.05, 0.05, 0.03, 12);
  hub.rotateZ(Math.PI / 2);
  hub.translate(faceX + 0.008, 0, 0);
  parts.push(lip, hub);
  const alloy = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return { disc, alloy };
}

/**
 * Builds a stylised but correctly proportioned sedan from the class dimensions (no external models).
 * Body origin = physics body origin; the mesh is placed so wheels touch the ground at rest. Faces −Z.
 */
export function createVehicleMesh(cls: VehicleClass, livery: Livery, mods: CarMods = STOCK_MODS): VehicleVisual {
  const visual = cls.model === 'sedan' ? createSedanMesh(cls, livery, mods) : createTrafficBodyMesh(cls, livery, mods);
  return withHeadlightPool(visual, cls);
}

let poolMaterial: MeshBasicNodeMaterial | null = null;

/**
 * A cheap headlight cone on the road: one additive quad on the car root (no real light, no recompile), shown only
 * while the dipped headlights are on. It skips the scene fog like the lamp pools (fog would tint the whole quad).
 */
function withHeadlightPool(visual: VehicleVisual, cls: VehicleClass): VehicleVisual {
  const p = CAR_LIGHTS.pool;
  if (!poolMaterial) {
    poolMaterial = new MeshBasicNodeMaterial({
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    // uv.y runs from the nose (0) to the far end (1); the cone opens from nearWidth to the full width.
    const t = uv().y;
    const across = uv()
      .x.sub(0.5)
      .mul(2)
      .div(mix(float(p.nearWidth), float(1), t));
    const side = clamp(float(1).sub(across.mul(across)), 0, 1);
    const along = smoothstep(0, 0.08, t).mul(float(1).sub(t).mul(float(1).sub(t)));
    poolMaterial.colorNode = vec3(...p.color)
      .mul(p.strength)
      .mul(side)
      .mul(along);
    poolMaterial.fog = false;
  }
  const geometry = new PlaneGeometry(p.width, p.length).rotateX(-Math.PI / 2);
  const pool = new Mesh(geometry, poolMaterial);
  pool.name = 'headlightPool';
  pool.position.set(0, visual.wheelCenterY - cls.spec.wheelRadius + p.lift, -(cls.body.length / 2 + p.length / 2));
  pool.renderOrder = 2;
  pool.castShadow = false;
  pool.receiveShadow = false;
  pool.visible = false;
  visual.root.add(pool);
  return {
    ...visual,
    setLights(state) {
      pool.visible = state.head;
      visual.setLights(state);
    },
    dispose() {
      geometry.dispose();
      visual.dispose();
    },
  };
}

function createSedanMesh(cls: VehicleClass, livery: Livery, mods: CarMods): VehicleVisual {
  const { length, width, height, cabinStart, cabinEnd } = cls.body;
  const s = cls.spec;
  const ground = s.wheelMountY - s.suspensionRestLength * 0.78 - s.wheelRadius;
  const wheelCenterY = s.wheelMountY - s.suspensionRestLength * 0.78;
  const wheelH = wheelCenterY - ground; // axle height above the ground
  const half = length / 2;
  const hw = width / 2;
  const noseZ = -half + NOSE_INSET;
  const tailZ = half - NOSE_INSET;

  const root = new Group();
  root.name = `vehicle_${cls.id}`;
  const body = new Group();
  body.name = 'body';
  root.add(body);

  // Shared materials: a new car (a carjack, a respawn) reuses compiled shaders instead of building new ones mid-game.
  const m = sharedMaterials();
  const paint = paintMaterial(livery.color, livery.roughness ?? 0.32, livery.metalness ?? 0.45);
  const glass = m.glass[mods.tint];
  const geometries: BufferGeometry[] = [];
  const own = <G extends BufferGeometry>(g: G): G => {
    geometries.push(g);
    return g;
  };
  const mesh = (name: string, g: BufferGeometry, material: MeshStandardMaterial, shadow = false): Mesh => {
    const out = new Mesh(own(g), material);
    out.name = name;
    out.castShadow = shadow;
    body.add(out);
    return out;
  };
  /** A box at (cx, ground + cy, cz) whose own offset (lx, ly, lz) is rotated by `ry` about Y first (a rotated cluster). */
  const box = (
    w: number,
    h: number,
    d: number,
    cx: number,
    cy: number,
    cz: number,
    ry = 0,
    local: Point3 = [0, 0, 0],
  ): BufferGeometry => {
    const g = new BoxGeometry(w, h, d);
    g.translate(local[0], local[1], local[2]);
    g.rotateY(ry);
    g.translate(cx, ground + cy, cz);
    return g;
  };
  const merged = (parts: BufferGeometry[]): BufferGeometry => {
    const g = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    return g;
  };

  const roofH = height;
  const wsBase = cabinStart - 0.35;
  const wsTop = cabinStart + 0.45;
  const rwTop = cabinEnd - 0.45;
  const rwBase = cabinEnd + 0.35;
  const roofEdge = roofH - 0.02;
  const archR = s.wheelRadius + ARCH_CLEARANCE;
  const axleZ = s.wheelBase / 2;

  // Lower body. The cabin zone is hollow so there is room for an interior: a front block (nose, hood, firewall), a rear
  // block (trunk) and thin door slabs that follow the full side outline (rear arch included).
  const archDy = SILL - wheelH;
  const archHalfChord = Math.sqrt(archR * archR - archDy * archDy);
  const archIn = Math.PI + Math.asin(-archDy / archR);
  const archOut = Math.PI * 2 - Math.asin(-archDy / archR);
  const cabinRear = axleZ + archHalfChord + 0.04;
  const frontShape = new Shape();
  frontShape.moveTo(-half + 0.14, SILL);
  frontShape.lineTo(-axleZ - archHalfChord, SILL);
  frontShape.absarc(-axleZ, wheelH, archR, archIn, archOut - Math.PI * 2, true);
  for (const [u, v] of [
    [wsBase, SILL],
    [wsBase, HOOD_COWL],
    [-1.5, 0.88],
    [-half + 0.2, 0.8],
    [noseZ, 0.76],
    [noseZ, 0.4],
  ] as const)
    frontShape.lineTo(u, v);
  frontShape.closePath();
  const rearShape = polygon([
    [cabinRear, SILL],
    [half - 0.14, SILL],
    [tailZ + 0.04, 0.4],
    [tailZ, TAIL],
    [cabinRear, DECK],
  ]);
  const doorShape = new Shape();
  doorShape.moveTo(wsBase, SILL);
  doorShape.lineTo(axleZ - archHalfChord, SILL);
  doorShape.absarc(axleZ, wheelH, archR, archIn, archOut - Math.PI * 2, true);
  for (const [u, v] of [
    [cabinRear, SILL],
    [cabinRear, DECK],
    [rwBase, DECK],
    [wsBase + 0.3, BELT],
    [wsBase, HOOD_COWL],
  ] as const)
    doorShape.lineTo(u, v);
  doorShape.closePath();
  const doorLeft = shell(doorShape, DOOR_T, 0.012, ground, true);
  doorLeft.translate(-(hw - DOOR_T / 2), 0, 0);
  const doorRight = doorLeft.clone();
  doorRight.translate(hw * 2 - DOOR_T, 0, 0);
  mesh(
    'lowerBody',
    merged([
      shell(frontShape, width, SHELL_BEVEL, ground, true),
      shell(rearShape, width, SHELL_BEVEL, ground, true),
      doorLeft,
      doorRight,
    ]),
    paint,
    true,
  );

  // Bumpers: bevelled covers slightly proud of the nose and tail, with a dark lower lip.
  const frontBumper: ReadonlyArray<Point> = [
    [-half + 0.04, BUMPER_BOTTOM],
    [-half, 0.34],
    [-half, 0.5],
    [-half + 0.06, 0.57],
    [-half + 0.45, 0.57],
    [-half + 0.45, BUMPER_BOTTOM],
  ];
  const rearBumper: ReadonlyArray<Point> = [
    [half - 0.45, BUMPER_BOTTOM],
    [half - 0.45, 0.6],
    [half - 0.06, 0.6],
    [half, 0.52],
    [half, 0.34],
    [half - 0.04, BUMPER_BOTTOM],
  ];
  mesh('bumperFront', shell(polygon(frontBumper), width - 0.04, 0.05, ground, true), paint, true);
  mesh('bumperRear', shell(polygon(rearBumper), width - 0.04, 0.05, ground, true), paint, true);

  const cabinW = width - 0.05;

  // Glass: windscreen and rear window as raked panes, side windows split by the B pillar.
  const glassH = 0.012;
  const glassW = cabinW - 0.14;
  const slopeFront = Math.atan2(roofEdge - HOOD_COWL, wsTop - wsBase);
  const slopeRear = Math.atan2(roofEdge - (DECK - 0.01), rwBase - rwTop);
  const pane = (len: number, midZ: number, midH: number, tilt: number, nz: number, nh: number): BufferGeometry => {
    const g = new BoxGeometry(glassW, glassH, len);
    g.rotateX(tilt);
    g.translate(0, ground + midH + nh * 0.004, midZ + nz * 0.004);
    return g;
  };
  const wsLen = Math.hypot(wsTop - wsBase, roofEdge - HOOD_COWL);
  const rwLen = Math.hypot(rwBase - rwTop, roofEdge - (DECK - 0.01));
  const wsMidZ = (wsBase + wsTop) / 2;
  const wsMidH = (HOOD_COWL + roofEdge) / 2;
  const rwMidZ = (rwTop + rwBase) / 2;
  const rwMidH = (roofEdge + DECK - 0.01) / 2;
  mesh(
    'windscreen',
    pane(wsLen - 0.08, wsMidZ, wsMidH, -slopeFront, -Math.sin(slopeFront), Math.cos(slopeFront)),
    glass,
  );
  mesh('rearWindow', pane(rwLen - 0.1, rwMidZ, rwMidH, slopeRear, Math.sin(slopeRear), Math.cos(slopeRear)), glass);

  const winBottom = BELT + 0.03;
  const winTop = roofH - 0.06;
  const frontLineZ = (h: number): number => wsBase + ((h - HOOD_COWL) * (wsTop - wsBase)) / (roofEdge - HOOD_COWL);
  const rearLineZ = (h: number): number => rwTop + ((roofEdge - h) * (rwBase - rwTop)) / (roofEdge - (DECK - 0.01));
  const bPillarZ = (wsTop + rwTop) / 2 - 0.02;
  const frontWindow: ReadonlyArray<Point> = [
    [frontLineZ(winBottom) + 0.07, winBottom],
    [bPillarZ - 0.035, winBottom],
    [bPillarZ - 0.035, winTop],
    [frontLineZ(winTop) + 0.07, winTop],
  ];
  const rearWindow: ReadonlyArray<Point> = [
    [bPillarZ + 0.035, winBottom],
    [rearLineZ(winBottom) - 0.1, winBottom],
    [rearLineZ(winTop) - 0.1, winTop],
    [bPillarZ + 0.035, winTop],
  ];
  const sideGlass = (pts: ReadonlyArray<Point>, side: number): BufferGeometry => {
    const g = shell(polygon(pts), 0.012, 0, ground, false);
    g.translate(side * (cabinW / 2 + 0.002), 0, 0);
    return g;
  };
  const sideGlassParts: BufferGeometry[] = [];
  for (const side of [-1, 1]) sideGlassParts.push(sideGlass(frontWindow, side), sideGlass(rearWindow, side));
  mesh('sideWindows', merged(sideGlassParts), glass);

  // Cabin: a roof slab, side frames with the window openings cut out, A/C pillar strips along the glass edges and
  // headers above the panes. Nothing closes the cabin, so the interior shows through the glass.
  const inset = (pts: ReadonlyArray<Point>, d: number): Path => {
    const cu = pts.reduce((sum, p) => sum + p[0], 0) / pts.length;
    const cv = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
    const hole = new Path();
    pts.forEach(([u, v], i) => {
      const k = d / Math.hypot(cu - u, cv - v);
      const x = u + (cu - u) * k;
      const y = v + (cv - v) * k;
      if (i === 0) hole.moveTo(x, y);
      else hole.lineTo(x, y);
    });
    hole.closePath();
    return hole;
  };
  const frameOutline = (): Shape => {
    const shape = new Shape();
    shape.moveTo(wsBase, 0.9);
    shape.lineTo(wsBase, HOOD_COWL);
    shape.lineTo(wsTop, roofEdge - 0.012);
    shape.quadraticCurveTo((wsTop + rwTop) / 2, roofH + 0.008, rwTop, roofEdge - 0.012);
    shape.lineTo(rwBase, DECK - 0.01);
    shape.lineTo(rwBase, 0.9);
    shape.closePath();
    shape.holes.push(inset(frontWindow, 0.02), inset(rearWindow, 0.02));
    return shape;
  };
  const frameLeft = shell(frameOutline(), FRAME_T, 0.01, ground, true);
  frameLeft.translate(-(cabinW / 2 - FRAME_T / 2), 0, 0);
  const frameRight = frameLeft.clone();
  frameRight.translate(cabinW - FRAME_T, 0, 0);

  const roofShape = new Shape();
  const roofMid = (wsTop + rwTop) / 2;
  roofShape.moveTo(wsTop, roofEdge);
  roofShape.quadraticCurveTo(roofMid, roofH + 0.02, rwTop, roofEdge);
  roofShape.lineTo(rwTop, roofEdge - 0.045);
  roofShape.quadraticCurveTo(roofMid, roofH + 0.02 - 0.045, wsTop, roofEdge - 0.045);
  roofShape.closePath();

  /** A flat strip lying on a glass pane's plane, `along` metres up the pane from its centre. */
  const strip = (
    w: number,
    len: number,
    midZ: number,
    midH: number,
    tilt: number,
    along: number,
    x: number,
    lift: number,
  ): BufferGeometry => {
    const g = new BoxGeometry(w, 0.03, len);
    g.rotateX(tilt);
    g.translate(
      x,
      ground + midH + -Math.sin(tilt) * along + Math.cos(tilt) * lift,
      midZ + Math.cos(tilt) * along + Math.sin(tilt) * lift,
    );
    return g.toNonIndexed();
  };
  const pillarW = cabinW / 2 - glassW / 2;
  const pillarX = glassW / 2 + pillarW / 2;
  const cabinParts: BufferGeometry[] = [
    frameLeft,
    frameRight,
    shell(roofShape, cabinW, 0.015, ground, true),
    strip(cabinW - 0.1, 0.07, wsMidZ, wsMidH, -slopeFront, wsLen / 2 - 0.02, 0, 0.006),
    strip(cabinW - 0.1, 0.07, rwMidZ, rwMidH, slopeRear, -(rwLen / 2 - 0.025), 0, 0.006),
  ];
  for (const side of [-1, 1]) {
    cabinParts.push(
      strip(pillarW, wsLen, wsMidZ, wsMidH, -slopeFront, 0, side * pillarX, 0),
      strip(pillarW, rwLen, rwMidZ, rwMidH, slopeRear, 0, side * pillarX, 0),
    );
  }
  mesh('cabin', merged(cabinParts), paint, true);

  // Interior (inside `body`, so it leans with the car). The driver sits on the left (x < 0): Slemani drives on the right.
  /** A box at x, height-above-ground `hy`, z, pitched `rx` about X (a reclined seat back). Non-indexed so it merges. */
  const ib = (w: number, h: number, d: number, x: number, hy: number, z: number, rx = 0): BufferGeometry => {
    const g = new BoxGeometry(w, h, d).toNonIndexed();
    g.rotateX(rx);
    g.translate(x, ground + hy, z);
    return g;
  };
  const SEAT_X = 0.4;
  const STEER_HUB_H = 0.95;
  const STEER_HUB_Z = -0.55;
  const STEER_TILT = (25 * Math.PI) / 180;
  const dashParts: BufferGeometry[] = [];
  const plasticParts: BufferGeometry[] = [];
  const seatParts: BufferGeometry[] = [];
  const dashProfile: ReadonlyArray<Point> = [
    [-0.89, 0.5],
    [-0.89, 0.99],
    [-0.8, 1.0],
    [-0.7, 1.045],
    [-0.66, 1.04],
    [-0.64, 0.9],
    [-0.7, 0.6],
    [-0.8, 0.5],
  ];
  dashParts.push(shell(polygon(dashProfile), 1.62, 0.01, ground, false));
  const clusterHood = shell(
    polygon([
      [-0.71, 1.03],
      [-0.7, 1.05],
      [-0.675, 1.068],
      [-0.64, 1.05],
      [-0.64, 1.0],
    ]),
    0.46,
    0,
    ground,
    false,
  );
  clusterHood.translate(-SEAT_X, 0, 0);
  dashParts.push(clusterHood);
  const column = new CylinderGeometry(0.022, 0.026, 0.18, 8).toNonIndexed();
  column.rotateX(Math.PI / 2 - STEER_TILT);
  column.translate(
    -SEAT_X,
    ground + STEER_HUB_H - Math.sin(STEER_TILT) * 0.09,
    STEER_HUB_Z - Math.cos(STEER_TILT) * 0.09,
  );
  dashParts.push(
    column,
    ib(0.22, 0.13, 0.05, 0, 1.0, -0.72, 0.5),
    ib(0.2, 0.3, 0.95, 0, 0.5, -0.2),
    ib(0.04, 0.05, 0.22, 0, 0.68, 0.1, -0.15),
  );
  plasticParts.push(ib(1.62, 0.04, 0.5, 0, 0.96, 1.45));
  for (const side of [-1, 1]) {
    plasticParts.push(
      ib(0.04, 0.46, 1.05, side * 0.81, 0.7, -0.28),
      ib(0.04, 0.46, 0.8, side * 0.81, 0.7, 0.67),
      ib(0.08, 0.05, 0.4, side * 0.77, 0.9, -0.1),
      ib(0.08, 0.05, 0.3, side * 0.77, 0.9, 0.7),
    );
    const trim = shell(frameOutline(), 0.012, 0, ground, false);
    trim.translate(side * (cabinW / 2 - FRAME_T - 0.006), 0, 0);
    plasticParts.push(trim);
    seatParts.push(
      ib(0.52, 0.12, 0.5, side * SEAT_X, 0.52, -0.05),
      ib(0.52, 0.52, 0.1, side * SEAT_X, 0.86, 0.2, 0.2),
      ib(0.26, 0.15, 0.08, side * SEAT_X, 1.2, 0.285, 0.2),
      ib(0.24, 0.13, 0.07, side * SEAT_X, 1.1, 1.18, 0.2),
    );
  }
  seatParts.push(ib(1.42, 0.12, 0.45, 0, 0.66, 0.93), ib(1.42, 0.4, 0.1, 0, 0.88, 1.14, 0.2));
  mesh('interior_dash', merged(dashParts), m.plastic);
  mesh('interior_trim', merged(plasticParts), m.plastic);
  mesh('interior_seats', merged(seatParts), m.fabric);
  mesh('interior_floor', ib(1.62, 0.03, 2.6, 0, 0.33, 0.4), m.carpet);

  const linerShape = new Shape();
  linerShape.moveTo(wsTop, roofEdge - 0.045);
  linerShape.quadraticCurveTo(roofMid, roofH + 0.02 - 0.045, rwTop, roofEdge - 0.045);
  linerShape.lineTo(rwTop, roofEdge - 0.057);
  linerShape.quadraticCurveTo(roofMid, roofH + 0.02 - 0.057, wsTop, roofEdge - 0.057);
  linerShape.closePath();
  mesh('interior_headliner', shell(linerShape, cabinW - 0.1, 0, ground, false), m.headliner);

  // Steering wheel: rim, three spokes and hub, turning about its local Z (the column axis).
  const wheelParts: BufferGeometry[] = [
    new TorusGeometry(0.18, 0.014, 8, 28).toNonIndexed(),
    new BoxGeometry(0.17, 0.025, 0.02).toNonIndexed().translate(-0.09, 0, 0),
    new BoxGeometry(0.17, 0.025, 0.02).toNonIndexed().translate(0.09, 0, 0),
    new BoxGeometry(0.025, 0.17, 0.02).toNonIndexed().translate(0, -0.09, 0),
    new CylinderGeometry(0.04, 0.046, 0.05, 12).toNonIndexed().rotateX(Math.PI / 2),
  ];
  const steeringWheel = new Group();
  steeringWheel.name = 'steeringWheel';
  steeringWheel.position.set(-SEAT_X, ground + STEER_HUB_H, STEER_HUB_Z);
  steeringWheel.rotation.x = -STEER_TILT;
  const wheelMesh = new Mesh(own(merged(wheelParts)), m.plastic);
  wheelMesh.name = 'interior_wheel';
  steeringWheel.add(wheelMesh);
  body.add(steeringWheel);

  // Trim: B pillars, door seams, grille, intakes, lamp housings, lip, mirror stalks.
  const trimParts: BufferGeometry[] = [];
  const chromeParts: BufferGeometry[] = [];
  const paintParts: BufferGeometry[] = [];
  const plateParts: BufferGeometry[] = [];
  const headLens: BufferGeometry[] = [];
  const brakeLens: BufferGeometry[] = [];
  const reverseLens: BufferGeometry[] = [];
  const indicators: Record<'left' | 'right', BufferGeometry[]> = { left: [], right: [] };

  const sideX = hw + 0.002;
  const seamH = 0.93 - 0.28;
  for (const side of [-1, 1]) {
    trimParts.push(
      box(0.014, winTop - winBottom, 0.07, side * (cabinW / 2 + 0.003), (winTop + winBottom) / 2, bPillarZ),
      box(0.012, seamH, 0.008, side * sideX, 0.28 + seamH / 2, wsBase + 0.12),
      box(0.012, seamH, 0.008, side * sideX, 0.28 + seamH / 2, bPillarZ),
      box(0.012, 0.93 - 0.7, 0.008, side * sideX, 0.7 + (0.93 - 0.7) / 2, 1.12),
      box(0.1, 0.02, 0.05, side * (hw + 0.012), 1.0, wsBase + 0.2),
    );
    chromeParts.push(
      box(0.016, 0.025, 0.15, side * (hw + 0.004), 0.88, bPillarZ - 0.15),
      box(0.016, 0.025, 0.15, side * (hw + 0.004), 0.88, 1.0),
    );
    paintParts.push(box(0.05, 0.09, 0.14, side * (hw + 0.085), 1.03, wsBase + 0.2));
    const indicator = side < 0 ? indicators.left : indicators.right;
    indicator.push(box(0.012, 0.03, 0.07, side * (hw + 0.002), 0.76, -1.55));
    brakeLens.push(box(0.02, 0.12, 0.1, side * (hw - 0.004), 0.8, tailZ - 0.06));
  }

  // Front end: grille, intakes, plate, headlight clusters (angled housing + lens + indicator).
  trimParts.push(
    box(0.62, 0.13, 0.05, 0, 0.66, noseZ - 0.005),
    box(0.34, 0.09, 0.05, -0.55, 0.4, -half + 0.01),
    box(0.34, 0.09, 0.05, 0.55, 0.4, -half + 0.01),
    box(width - 0.12, 0.05, 0.3, 0, 0.27, -half + 0.15),
    box(width - 0.12, 0.05, 0.27, 0, 0.27, half - 0.165),
  );
  chromeParts.push(box(0.64, 0.025, 0.06, 0, 0.67, noseZ - 0.01));
  plateParts.push(box(0.52, 0.11, 0.012, 0, 0.42, -half + 0.003), box(0.52, 0.11, 0.012, 0, 0.44, half - 0.003));
  for (const side of [-1, 1]) {
    // The outer end of each cluster sweeps back slightly (ry<0 on the right, >0 on the left). The nose is flat across
    // its width, so a larger sweep buries the outer lens (the indicator) in the body.
    const ry = -side * LAMP_SWEEP;
    const cx = side * 0.62;
    const cy = 0.665;
    trimParts.push(box(0.52, 0.17, 0.07, cx, cy, noseZ, ry, [0, 0, 0.025]));
    headLens.push(box(0.3, 0.12, 0.03, cx, cy, noseZ, ry, [side * -0.07, 0, -0.005]));
    (side < 0 ? indicators.left : indicators.right).push(
      box(0.13, 0.1, 0.03, cx, cy, noseZ, ry, [side * 0.155, 0, -0.005]),
    );

    // Rear cluster: angled like the front one; brake and indicator share the outer part, reverse the inner. It stands
    // a little proud of the (slightly raked) tail so the outer lens ends stay in front of it.
    const rry = side * LAMP_SWEEP;
    const rcx = side * 0.6;
    const rcy = 0.8;
    trimParts.push(box(0.52, 0.18, 0.06, rcx, rcy, tailZ, rry, [0, 0, -0.002]));
    brakeLens.push(box(0.36, 0.08, 0.024, rcx, rcy, tailZ, rry, [side * 0.06, 0.045, 0.02]));
    (side < 0 ? indicators.left : indicators.right).push(
      box(0.36, 0.06, 0.024, rcx, rcy, tailZ, rry, [side * 0.06, -0.045, 0.02]),
    );
    reverseLens.push(box(0.1, 0.14, 0.024, rcx, rcy, tailZ, rry, [side * -0.18, 0, 0.02]));
  }
  // High-mount third brake light at the top of the rear window.
  const thirdOffset = rwLen / 2 - 0.08;
  brakeLens.push(
    (() => {
      const g = new BoxGeometry(0.4, 0.014, 0.03);
      g.rotateX(slopeRear);
      g.translate(
        0,
        ground + rwMidH + Math.sin(slopeRear) * thirdOffset + Math.cos(slopeRear) * 0.012,
        rwMidZ - Math.cos(slopeRear) * thirdOffset + Math.sin(slopeRear) * 0.012,
      );
      return g;
    })(),
  );
  const exhaust = new CylinderGeometry(0.032, 0.032, 0.3, 10);
  exhaust.rotateX(Math.PI / 2);
  exhaust.translate(0.56, ground + 0.25, half - 0.15);
  chromeParts.push(exhaust);

  mesh('trim', merged(trimParts), m.trim);
  mesh('chrome', merged(chromeParts), m.chrome);
  mesh('mirrors', merged(paintParts), paint);
  mesh('plates', plateUv(merged(plateParts), mods.plate ?? randomPlate()), m.plate);
  const headLights = mesh('headLights', merged(headLens), m.headDay);
  const brakeLights = mesh('brakeLights', merged(brakeLens), m.brakeOff);
  const reverseLights = mesh('reverseLights', merged(reverseLens), m.reverseOff);
  const indicatorLeft = mesh('indicatorLeft', merged(indicators.left), m.indicatorOff);
  const indicatorRight = mesh('indicatorRight', merged(indicators.right), m.indicatorOff);

  if (livery.stripe) {
    // Along the doors, just under the beltline (the flat part of the body side).
    const stripeParts: BufferGeometry[] = [];
    for (const side of [-1, 1]) stripeParts.push(box(0.006, 0.07, 2.3, side * (hw + 0.001), 0.84, 0.3));
    mesh('stripe', merged(stripeParts), paintMaterial(livery.stripe, 0.4, 0.2));
  }
  if (livery.roof) {
    mesh('roofSign', box(0.55, 0.16, 0.25, 0, roofH + 0.075, (cabinStart + cabinEnd) / 2), signMaterial(livery.roof));
  }

  // Wheel wells: a dark half-tube liner inside every arch and a wall that closes the tunnel the arch cut-out leaves
  // across the body, so the car cannot be seen through.
  const wallX = 0.56;
  const linerR = archR - 0.008;
  const linerParts: BufferGeometry[] = [];
  const wallParts: BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    for (const cz of [-axleZ, axleZ]) {
      const tube = new CylinderGeometry(linerR, linerR, hw - wallX, 16, 1, true, 0, Math.PI);
      tube.rotateZ(Math.PI / 2);
      tube.translate(side * (wallX + hw) * 0.5, ground + wheelH, cz);
      linerParts.push(tube);
      const reach = Math.asin(-archDy / linerR);
      const wall = new CircleGeometry(linerR, 16, -reach, Math.PI + reach * 2);
      wall.rotateY(Math.PI / 2);
      wall.translate(side * wallX, ground + wheelH, cz);
      wallParts.push(wall);
    }
  }
  mesh('wheelLiners', merged([...linerParts, ...wallParts]), m.liner);

  // Wheels. The visual wheel sits at width/2 − tyre/2 − tuck so the tyre fills the arch and ends just inside the body
  // side; the physics wheel track (trackWidth) is unchanged and only decides contact, not looks.
  const visualX = hw - TYRE_WIDTH / 2 - TYRE_TUCK;
  const tyreGeo = own(tyreGeometry(s.wheelRadius, s.wheelRadius * 0.62));
  const rimRight = rimGeometries(s.wheelRadius, mods.rim);
  const rimLeftDisc = rimRight.disc.clone().rotateY(Math.PI);
  const rimLeftAlloy = rimRight.alloy.clone().rotateY(Math.PI);
  own(rimRight.disc);
  own(rimRight.alloy);
  own(rimLeftDisc);
  own(rimLeftAlloy);
  const wheels: Array<{ pivot: Group; spin: Object3D }> = [];
  for (const [x, z] of [
    [-visualX, -axleZ],
    [visualX, -axleZ],
    [-visualX, axleZ],
    [visualX, axleZ],
  ] as const) {
    const pivot = new Group();
    pivot.position.set(x, wheelCenterY, z);
    const spin = new Group();
    const tyreMesh = new Mesh(tyreGeo, m.tyre);
    tyreMesh.castShadow = true;
    const right = x > 0;
    spin.add(
      tyreMesh,
      new Mesh(right ? rimRight.disc : rimLeftDisc, m.disc),
      new Mesh(right ? rimRight.alloy : rimLeftAlloy, rimMaterial(m, mods.finish, paint)),
    );
    pivot.add(spin);
    root.add(pivot);
    wheels.push({ pivot, spin });
  }

  const last: VehicleLightState = { brake: false, reverse: false, left: false, right: false, head: false };
  return {
    root,
    body,
    wheels,
    steeringWheel,
    setLights(state) {
      if (state.brake !== last.brake || state.head !== last.head) {
        last.brake = state.brake;
        brakeLights.material = tailMaterial(m, state);
      }
      if (state.head !== last.head) {
        last.head = state.head;
        headLights.material = state.head ? m.headOn : m.headDay;
      }
      if (state.reverse !== last.reverse) {
        last.reverse = state.reverse;
        reverseLights.material = state.reverse ? m.reverseOn : m.reverseOff;
      }
      if (state.left !== last.left) {
        last.left = state.left;
        indicatorLeft.material = state.left ? m.indicatorOn : m.indicatorOff;
      }
      if (state.right !== last.right) {
        last.right = state.right;
        indicatorRight.material = state.right ? m.indicatorOn : m.indicatorOff;
      }
    },
    wheelCenterY,
    dispose() {
      // Only the car's own geometry: materials are shared by every car.
      for (const g of geometries) g.dispose();
    },
  };
}

/** Lamp colours of the traffic bodies (`createTrafficVehicleGeometry`): its lamp faces become switchable lamps here. */
export const TRAFFIC_LAMP_COLORS = {
  head: [1, 0.96, 0.8],
  tail: [0.85, 0.04, 0.04],
  amber: [1, 0.58, 0.06],
} as const;

/** Material slots of a traffic-body player car, in `geometry.groups` order. */
const enum Slot {
  body,
  head,
  brake,
  indicatorLeft,
  indicatorRight,
}

const bodyPaint = new Map<string, MeshStandardMaterial>();

function near(c: BufferAttribute, i: number, rgb: readonly number[]): boolean {
  return (
    Math.abs(c.getX(i) - (rgb[0] ?? 0)) + Math.abs(c.getY(i) - (rgb[1] ?? 0)) + Math.abs(c.getZ(i) - (rgb[2] ?? 0)) <
    1e-3
  );
}

/**
 * A player car on a traffic body (SUV, pickup, minibus; backlog G25): the same shell traffic draws, so a taken car is
 * what it looked like, with its baked wheels swapped for the player car's turning wheels and its lamp faces split out
 * so brake, indicator, hazard and head lamps switch like the sedan's. Painted parts take the livery. Faces −Z; the
 * shell is lowered so its wheels meet the physics wheels at rest.
 */
/** Traffic bodies bake their glass into the shell (the tint darkens its colour) and get a real plate in place of the blank one. */
function createTrafficBodyMesh(cls: VehicleClass, livery: Livery, mods: CarMods): VehicleVisual {
  const s = cls.spec;
  const wheelCenterY = s.wheelMountY - s.suspensionRestLength * 0.78;
  const ground = wheelCenterY - s.wheelRadius;
  const m = sharedMaterials();
  const g = createTrafficVehicleGeometry(cls.model);
  const pos = g.getAttribute('position') as BufferAttribute;
  const col = g.getAttribute('color') as BufferAttribute;
  const part = g.getAttribute('part') as BufferAttribute;
  const index = g.getIndex();
  if (!index) throw new Error(`traffic body ${cls.model} has no index`);
  const bySlot: number[][] = [[], [], [], [], []];
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t);
    let slot: Slot = Slot.body;
    if (part.getX(a) === Part.fixed) {
      if (TRAFFIC_WHEEL_COLORS.some((w) => near(col, a, w)) || near(col, a, TRAFFIC_PLATE_COLOR)) continue;
      if (near(col, a, TRAFFIC_LAMP_COLORS.head)) slot = Slot.head;
      else if (near(col, a, TRAFFIC_LAMP_COLORS.tail)) slot = Slot.brake;
      else if (near(col, a, TRAFFIC_LAMP_COLORS.amber))
        slot = pos.getX(a) < 0 ? Slot.indicatorLeft : Slot.indicatorRight;
    }
    bySlot[slot]?.push(a, index.getX(t + 1), index.getX(t + 2));
  }
  const order: number[] = [];
  g.clearGroups();
  bySlot.forEach((tris, slot) => {
    g.addGroup(order.length, tris.length, slot);
    for (const v of tris) order.push(v);
  });
  g.setIndex(order);
  // Paint: the body-colour parts take the livery (the accent too: these bodies carry no taxi sign).
  for (let i = 0; i < col.count; i++) {
    const p = part.getX(i);
    if (p === Part.top || p === Part.accent) col.setXYZ(i, livery.color[0], livery.color[1], livery.color[2]);
    else if (p === Part.fixed && near(col, i, TRAFFIC_GLASS_COLOR)) {
      const k = TINT_SHADE[mods.tint];
      col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
    }
  }
  g.deleteAttribute('part');
  g.deleteAttribute('rig');
  g.translate(0, ground, 0);
  g.computeBoundingSphere();

  const key = `${livery.roughness ?? 0.4},${livery.metalness ?? 0.3}`;
  let paint = bodyPaint.get(key);
  if (!paint) {
    paint = new MeshStandardMaterial({
      vertexColors: true,
      roughness: livery.roughness ?? 0.4,
      metalness: livery.metalness ?? 0.3,
    });
    bodyPaint.set(key, paint);
  }
  const materials: Material[] = [paint, m.headDay, m.brakeOff, m.indicatorOff, m.indicatorOff];
  const shell = new Mesh(g, materials);
  shell.name = 'shell';
  shell.castShadow = true;

  const root = new Group();
  root.name = `vehicle_${cls.id}`;
  const body = new Group();
  body.name = 'body';
  root.add(body);
  body.add(shell);
  const steeringWheel = new Group();
  steeringWheel.name = 'steeringWheel';
  body.add(steeringWheel);

  // The same boxes the shell drew blank (createTrafficVehicleGeometry), a touch proud, with an atlas plate on them.
  const plateZ = TRAFFIC_MODEL_DIMENSIONS[cls.model].length / 2 - 0.01;
  const plateY = ground + trafficPlateY(cls.model);
  const plateBoxes = [-plateZ, plateZ].map((z) => new BoxGeometry(0.4, 0.11, 0.024).translate(0, plateY, z));
  const plateGeo = plateUv(mergeGeometries(plateBoxes), mods.plate ?? randomPlate());
  for (const box of plateBoxes) box.dispose();
  const plates = new Mesh(plateGeo, m.plate);
  plates.name = 'plates';
  body.add(plates);

  const geometries: BufferGeometry[] = [g, plateGeo];
  const hw = cls.body.width / 2;
  const visualX = hw - TYRE_WIDTH / 2 - TYRE_TUCK - 0.02;
  const axleZ = s.wheelBase / 2;
  const tyreGeo = tyreGeometry(s.wheelRadius, s.wheelRadius * 0.62);
  const rimRight = rimGeometries(s.wheelRadius, mods.rim);
  const rimLeftDisc = rimRight.disc.clone().rotateY(Math.PI);
  const rimLeftAlloy = rimRight.alloy.clone().rotateY(Math.PI);
  geometries.push(tyreGeo, rimRight.disc, rimRight.alloy, rimLeftDisc, rimLeftAlloy);
  const rimFace = rimMaterial(
    m,
    mods.finish,
    paintMaterial(livery.color, livery.roughness ?? 0.4, livery.metalness ?? 0.3),
  );
  const wheels: Array<{ pivot: Group; spin: Object3D }> = [];
  for (const [x, z] of [
    [-visualX, -axleZ],
    [visualX, -axleZ],
    [-visualX, axleZ],
    [visualX, axleZ],
  ] as const) {
    const pivot = new Group();
    pivot.position.set(x, wheelCenterY, z);
    const spin = new Group();
    const tyreMesh = new Mesh(tyreGeo, m.tyre);
    tyreMesh.castShadow = true;
    const right = x > 0;
    spin.add(
      tyreMesh,
      new Mesh(right ? rimRight.disc : rimLeftDisc, m.disc),
      new Mesh(right ? rimRight.alloy : rimLeftAlloy, rimFace),
    );
    pivot.add(spin);
    root.add(pivot);
    wheels.push({ pivot, spin });
  }

  const last: VehicleLightState = { brake: false, reverse: false, left: false, right: false, head: false };
  return {
    root,
    body,
    wheels,
    steeringWheel,
    setLights(state) {
      // These bodies have no reverse lamps; the others swap their slot's material as the sedan's meshes do.
      if (state.brake !== last.brake || state.head !== last.head) {
        last.brake = state.brake;
        materials[Slot.brake] = tailMaterial(m, state);
      }
      if (state.head !== last.head) {
        last.head = state.head;
        materials[Slot.head] = state.head ? m.headOn : m.headDay;
      }
      if (state.left !== last.left) {
        last.left = state.left;
        materials[Slot.indicatorLeft] = state.left ? m.indicatorOn : m.indicatorOff;
      }
      if (state.right !== last.right) {
        last.right = state.right;
        materials[Slot.indicatorRight] = state.right ? m.indicatorOn : m.indicatorOff;
      }
    },
    wheelCenterY,
    dispose() {
      for (const geo of geometries) geo.dispose();
    },
  };
}
