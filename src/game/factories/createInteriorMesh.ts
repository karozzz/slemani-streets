import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
} from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { INTERIOR_TUNING, type Interior } from '../../content/interiors';
import { disposeObject } from '../../engine/render/disposeObject';

/**
 * Procedural interior rooms.
 *
 * Room-local frame: origin at the centre of the floor's top surface, +X to the right, +Y up, +Z towards the door.
 * The room spans x in [-w/2, w/2], z in [-d/2, d/2], y in [0, h]. The door is a gap in the FRONT wall, whose inner
 * face is the plane z = +d/2; the gap is centred on x = 0 and faces +Z (outward, towards the street). Walls, floor and
 * ceiling are slabs OUTSIDE that box, so the interior volume is exactly w x d x h.
 *
 * No Light objects are created (they would change every shader in the city). The solid mesh uses vertex colours with
 * a small flat emissive so rooms never go black underground, and the lamp panels are emissive.
 * Furniture layouts are written relative to the walls for the sizes shipped in `content/interiors.ts`.
 */

export interface InteriorCollider {
  hx: number;
  hy: number;
  hz: number;
  x: number;
  y: number;
  z: number;
}

export interface InteriorMesh {
  group: Group;
  colliders: InteriorCollider[];
}

interface SharedMaterials {
  base: MeshStandardMaterial;
  lamp: MeshStandardMaterial;
}

let shared: SharedMaterials | null = null;

function materials(): SharedMaterials {
  if (!shared) {
    shared = {
      base: new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, emissive: 0x2a2520 }),
      lamp: new MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffe2a8, emissiveIntensity: 1.6, roughness: 0.6 }),
    };
  }
  return shared;
}

const C = {
  wall: 0xe4dac6,
  wallDark: 0xb9a98c,
  floorWood: 0x8a6240,
  floorStone: 0x9a968c,
  floorConcrete: 0x7c7b77,
  ceiling: 0xeeeae0,
  wood: 0x7a5232,
  woodLight: 0xb08a5a,
  woodDark: 0x4e3320,
  metal: 0x8d949a,
  metalDark: 0x4b5156,
  carpetRed: 0x8e2f2a,
  carpetBlue: 0x2f4e78,
  carpetGreen: 0x3d6b4a,
  cloth: 0xc9b37a,
  sofa: 0x4b6b86,
  white: 0xf1efe8,
  black: 0x1d1d20,
  tv: 0x101216,
  frame: 0x3a2a1c,
  art: [0xc4533a, 0x3f7c8a, 0xd9a93d, 0x5d8a4a] as const,
  crate: 0xa9824e,
  crateAlt: 0x6f8a9e,
  brass: 0xc9a23c,
  plant: 0x3f7a3a,
  pot: 0x8a4a32,
  goods: [0xc0392b, 0x2e86c1, 0xf1c40f, 0x27ae60, 0xe67e22, 0x8e44ad, 0xecf0f1] as const,
} as const;

/** Collects boxes and cylinders into two merged meshes (vertex-coloured solids, emissive lamps) plus colliders. */
class RoomBuilder {
  readonly colliders: InteriorCollider[] = [];
  private readonly solids: BufferGeometry[] = [];
  private readonly lamps: BufferGeometry[] = [];

  private push(list: BufferGeometry[], geo: BufferGeometry, color: number): void {
    geo.deleteAttribute('uv');
    const c = new Color(color);
    const n = geo.getAttribute('position').count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new BufferAttribute(colors, 3));
    list.push(geo);
  }

  /** Visual box from centre and half extents, optionally yawed about its own centre. */
  box(color: number, x: number, y: number, z: number, hx: number, hy: number, hz: number, rotY = 0): void {
    const geo = new BoxGeometry(hx * 2, hy * 2, hz * 2);
    if (rotY !== 0) geo.rotateY(rotY);
    geo.translate(x, y, z);
    this.push(this.solids, geo, color);
  }

  cylinder(color: number, x: number, y0: number, z: number, r: number, height: number, segments = 12): void {
    const geo = new CylinderGeometry(r, r, height, segments);
    geo.translate(x, y0 + height / 2, z);
    this.push(this.solids, geo, color);
  }

  lamp(x: number, y: number, z: number, hx: number, hz: number): void {
    const geo = new BoxGeometry(hx * 2, 0.06, hz * 2);
    geo.translate(x, y, z);
    this.push(this.lamps, geo, 0xffffff);
  }

  collider(x: number, y: number, z: number, hx: number, hy: number, hz: number): void {
    this.colliders.push({ hx, hy, hz, x, y, z });
  }

  /** Visual + collider box standing on the floor (or on y0), centred at (x, z). */
  block(color: number, x: number, z: number, hx: number, hz: number, height: number, y0 = 0): void {
    const hy = height / 2;
    this.box(color, x, y0 + hy, z, hx, hy, hz);
    this.collider(x, y0 + hy, z, hx, hy, hz);
  }

  /** Flat rug / carpet lying on the floor. */
  rug(color: number, x: number, z: number, hx: number, hz: number): void {
    this.box(color, x, 0.012, z, hx, 0.012, hz);
  }

  /** Stool or chair without a collider (small enough to walk around). */
  stool(color: number, x: number, z: number, r = 0.2, height = 0.42): void {
    this.cylinder(color, x, 0, z, r, height, 10);
  }

  /** Framed picture hung on a wall: a flat box. `axis` is the wall the picture hangs on. */
  picture(
    wall: 'west' | 'east' | 'back',
    pos: number,
    y: number,
    w: number,
    hgt: number,
    tint: number,
    hw: number,
    hd: number,
  ): void {
    const depth = 0.04;
    if (wall === 'back') {
      this.box(C.frame, pos, y, -hd + depth, w / 2 + 0.04, hgt / 2 + 0.04, depth);
      this.box(tint, pos, y, -hd + depth * 2 + 0.005, w / 2, hgt / 2, 0.01);
    } else {
      const sx = wall === 'west' ? -1 : 1;
      this.box(C.frame, sx * (hw - depth), y, pos, depth, hgt / 2 + 0.04, w / 2 + 0.04);
      this.box(tint, sx * (hw - depth * 2 - 0.005), y, pos, 0.01, hgt / 2, w / 2);
    }
  }

  build(group: Group): void {
    const m = materials();
    if (this.solids.length > 0) {
      const mesh = new Mesh(mergeGeometries(this.solids, false), m.base);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.name = 'interior-solid';
      group.add(mesh);
    }
    if (this.lamps.length > 0) {
      const mesh = new Mesh(mergeGeometries(this.lamps, false), m.lamp);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.name = 'interior-lamps';
      group.add(mesh);
    }
    for (const g of [...this.solids, ...this.lamps]) g.dispose();
  }
}

function floorColor(kind: Interior['kind']): number {
  switch (kind) {
    case 'teahouse':
    case 'museum':
      return C.floorStone;
    case 'warehouse':
      return C.floorConcrete;
    default:
      return C.floorWood;
  }
}

/** Floor, ceiling, four walls (front one with the door gap) and ceiling lamps. */
function shell(b: RoomBuilder, def: Interior): void {
  const { w, d, h } = def.size;
  const hw = w / 2;
  const hd = d / 2;
  const t = INTERIOR_TUNING.wallThickness;
  const gapHalf = INTERIOR_TUNING.gapWidth / 2;
  const gapH = Math.min(INTERIOR_TUNING.gapHeight, h - 0.3);
  const slab = 0.25;

  b.box(floorColor(def.kind), 0, -slab / 2, 0, hw + t, slab / 2, hd + t);
  b.collider(0, -slab / 2, 0, hw + t, slab / 2, hd + t);
  b.box(C.ceiling, 0, h + slab / 2, 0, hw + t, slab / 2, hd + t);
  b.collider(0, h + slab / 2, 0, hw + t, slab / 2, hd + t);

  const wallColor = def.kind === 'warehouse' ? C.wallDark : C.wall;
  const wall = (x: number, z: number, hx: number, hz: number): void => {
    b.box(wallColor, x, h / 2, z, hx, h / 2, hz);
    b.collider(x, h / 2, z, hx, h / 2, hz);
  };
  wall(0, -hd - t / 2, hw + t, t / 2);
  wall(-hw - t / 2, 0, t / 2, hd);
  wall(hw + t / 2, 0, t / 2, hd);

  // Front wall: two pieces beside the gap and a lintel above it.
  const sideHalf = (hw + t - gapHalf) / 2;
  const sideCentre = gapHalf + sideHalf;
  wall(-sideCentre, hd + t / 2, sideHalf, t / 2);
  wall(sideCentre, hd + t / 2, sideHalf, t / 2);
  const lintelH = h - gapH;
  b.box(wallColor, 0, gapH + lintelH / 2, hd + t / 2, gapHalf, lintelH / 2, t / 2);
  b.collider(0, gapH + lintelH / 2, hd + t / 2, gapHalf, lintelH / 2, t / 2);

  // Skirting strip along the base of the back wall to break up the flat colour.
  b.box(C.woodDark, 0, 0.06, -hd + 0.02, hw, 0.06, 0.02);

  const cols = Math.max(1, Math.round(w / 4));
  const rows = Math.max(1, Math.round(d / 4));
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const x = -hw + ((i + 0.5) * w) / cols;
      const z = -hd + ((j + 0.5) * d) / rows;
      b.lamp(x, h - 0.03, z, 0.6, 0.3);
    }
  }
}

function teahouse(b: RoomBuilder, hw: number, hd: number): void {
  b.rug(C.carpetRed, -1.8, 0.7, 1.6, 2.2);
  b.rug(C.carpetBlue, 1.6, 1.5, 1.1, 1.1);
  const counterX = hw - 2;
  const counterZ = -hd + 1.5;
  b.block(C.woodLight, counterX, counterZ, 1.5, 0.3, 1);
  b.cylinder(C.brass, counterX + 0.8, 1, counterZ, 0.22, 0.55, 16);
  b.cylinder(C.brass, counterX + 0.8, 1.55, counterZ, 0.1, 0.12, 12);
  for (let i = 0; i < 4; i++) b.cylinder(C.white, counterX - 1 + i * 0.25, 1, counterZ + 0.05, 0.035, 0.07, 8);
  const tables: ReadonlyArray<readonly [number, number]> = [
    [-1.8, -0.5],
    [-1.8, 2],
    [1.6, 1.5],
  ];
  for (const [x, z] of tables) {
    b.block(C.wood, x, z, 0.5, 0.5, 0.45);
    b.stool(C.cloth, x - 0.9, z);
    b.stool(C.cloth, x + 0.9, z);
  }
  // A dominoes game laid out on the middle table (the table B opens), plain ivory tiles.
  for (let i = 0; i < 5; i++) b.box(C.white, -2 + i * 0.1, 0.465, 2 + (i % 2) * 0.06, 0.04, 0.015, 0.02);
  b.picture('west', -1, 1.8, 0.8, 0.6, C.art[0], hw, hd);
  b.picture('west', 1.8, 1.8, 0.6, 0.8, C.art[1], hw, hd);
  b.picture('back', -1.5, 1.9, 0.9, 0.6, C.art[2], hw, hd);
  b.picture('east', 0, 1.8, 0.7, 0.5, C.art[3], hw, hd);
}

function shelfUnit(
  b: RoomBuilder,
  side: 1 | -1,
  x: number,
  z: number,
  hz: number,
  height: number,
  tiers: number,
): void {
  const hx = 0.25;
  b.block(C.woodDark, x, z, hx, hz, height);
  const face = x - side * hx;
  for (let tier = 0; tier < tiers; tier++) {
    const y = 0.45 + tier * ((height - 0.6) / tiers);
    b.box(C.woodLight, face - side * 0.07, y, z, 0.07, 0.02, hz);
    for (let k = 0; k * 0.5 < hz * 2 - 0.4; k++) {
      const color = C.goods[(k + tier * 3) % C.goods.length] ?? C.goods[0];
      b.box(color, face - side * 0.1, y + 0.13, z - hz + 0.3 + k * 0.5, 0.09, 0.11, 0.15);
    }
  }
}

function shop(b: RoomBuilder, hw: number, hd: number): void {
  b.rug(C.carpetGreen, 0.2, 0.8, 1.6, 1.4);
  b.block(C.woodLight, -0.5, -1.5, 1.5, 0.35, 1);
  b.box(C.black, 0.2, 1.1, -1.5, 0.2, 0.1, 0.15);
  b.box(C.metal, -1.2, 1.08, -1.5, 0.15, 0.08, 0.12);
  shelfUnit(b, -1, -(hw - 0.4), -0.4, 2.4, 2, 3);
  shelfUnit(b, 1, hw - 0.4, -0.4, 2.4, 2, 3);
  b.block(C.woodDark, 0, -hd + 0.4, 1.8, 0.3, 2);
  for (let tier = 0; tier < 3; tier++) {
    for (let k = 0; k < 6; k++) {
      const color = C.goods[(k + tier) % C.goods.length] ?? C.goods[0];
      b.box(color, -1.5 + k * 0.6, 0.6 + tier * 0.5, -hd + 0.7, 0.14, 0.11, 0.09);
    }
  }
  // Open spice sacks off the walkway (burlap with turmeric, sumac, chilli tops), clear of the 'package' spot.
  const spice = [0xd9a12b, 0x7a1f2b, 0xb8361e];
  spice.forEach((top, i) => {
    b.cylinder(0xa08060, 1.6, 0, 0.6 + i * 0.7, 0.28, 0.55, 10);
    b.cylinder(top, 1.6, 0.55, 0.6 + i * 0.7, 0.24, 0.05, 10);
  });
  b.collider(1.6, 0.3, 1.3, 0.3, 0.3, 1.0);
  // Honey jars and a tray of sweets on the counter.
  for (let k = 0; k < 3; k++) b.cylinder(0xd99a2b, -1.85 + k * 0.2, 1, -1.5, 0.07, 0.2, 10);
  b.box(0x9a8a70, 0.7, 1.02, -1.5, 0.25, 0.02, 0.18);
  for (let k = 0; k < 4; k++) b.box(0xe8c890, 0.55 + k * 0.1, 1.06, -1.5, 0.04, 0.02, 0.12);
}

function apartment(b: RoomBuilder, hw: number, hd: number): void {
  b.rug(C.carpetRed, 0.9, -0.5, 1.5, 1.2);
  b.block(C.woodLight, -3, -hd + 1.2, 0.9, 1.1, 0.5);
  b.box(C.white, -3, 0.6, -hd + 0.55, 0.8, 0.1, 0.2);
  b.box(C.carpetBlue, -3, 0.55, -hd + 1.9, 0.88, 0.06, 0.7);
  b.block(C.sofa, hw - 0.55, -0.5, 0.45, 1.1, 0.8);
  b.box(C.sofa, hw - 0.18, 0.9, -0.5, 0.12, 0.3, 1.1);
  b.block(C.wood, 0.9, -0.5, 0.5, 0.4, 0.4);
  b.block(C.woodDark, -hw + 0.3, -0.1, 0.25, 0.6, 0.5);
  b.box(C.tv, -hw + 0.18, 1.0, -0.1, 0.04, 0.35, 0.55);
  b.block(C.woodLight, 2.5, -hd + 0.35, 0.8, 0.35, 2);
  b.picture('west', 2, 1.7, 0.9, 0.6, C.art[1], hw, hd);
  b.picture('back', 0.2, 1.7, 0.8, 0.6, C.art[0], hw, hd);
  b.picture('east', -2.2, 1.7, 0.6, 0.8, C.art[3], hw, hd);
}

function warehouse(b: RoomBuilder, hw: number, hd: number): void {
  const crate = (x: number, z: number, stack: number): void => {
    b.box(C.woodDark, x, 0.075, z, 0.6, 0.075, 0.6);
    for (let i = 0; i < stack; i++) {
      b.box(i % 2 === 0 ? C.crate : C.crateAlt, x, 0.15 + 0.5 + i * 1.0, z, 0.55, 0.5, 0.55);
    }
    const top = 0.15 + stack;
    b.collider(x, top / 2, z, 0.6, top / 2, 0.6);
  };
  crate(-3, -3.5, 2);
  crate(-1.8, -3.5, 1);
  crate(3.2, -2, 2);
  crate(3.2, 1.2, 1);
  crate(-3.5, 2.5, 2);
  crate(-4, -hd + 0.9, 3);
  crate(4, -hd + 0.9, 2);
  for (const side of [-1, 1] as const) {
    const x = side * (hw - 0.5);
    b.block(C.metalDark, x, -1.5, 0.4, 5.5, 3.5);
    for (let tier = 0; tier < 3; tier++) {
      for (let k = 0; k < 8; k++) {
        const color = (k + tier) % 2 === 0 ? C.crate : C.crateAlt;
        b.box(color, x - side * 0.55, 0.6 + tier * 1.1, -6.2 + k * 1.3, 0.3, 0.4, 0.5);
      }
    }
  }
}

function office(b: RoomBuilder, hw: number, hd: number): void {
  b.rug(C.carpetBlue, 0, -0.2, 3, 3.6);
  const desks: ReadonlyArray<readonly [number, number]> = [
    [-2, -1],
    [2, -1],
    [-2, 1.8],
    [2, 1.8],
  ];
  for (const [x, z] of desks) {
    b.block(C.woodLight, x, z, 0.8, 0.4, 0.75);
    b.box(C.tv, x, 0.95, z - 0.1, 0.25, 0.2, 0.03);
    b.box(C.metalDark, x, 0.46, z + 0.75, 0.24, 0.04, 0.24);
    b.box(C.metalDark, x, 0.8, z + 0.97, 0.24, 0.3, 0.03);
  }
  b.block(C.woodDark, 0, -4, 1, 0.4, 0.78);
  b.box(C.tv, 0, 1.0, -4.1, 0.3, 0.22, 0.03);
  b.box(C.black, 0, 0.48, -4.7, 0.27, 0.05, 0.27);
  b.box(C.black, 0, 0.9, -4.9, 0.27, 0.35, 0.04);
  b.block(C.metal, hw - 0.4, -2.8, 0.35, 2, 1.7);
  b.block(C.metal, -hw + 0.4, -2.8, 0.35, 2, 1.7);
  b.cylinder(C.pot, hw - 0.6, 0, hd - 0.6, 0.22, 0.4, 12);
  b.cylinder(C.plant, hw - 0.6, 0.4, hd - 0.6, 0.3, 0.7, 10);
  b.picture('back', -2.2, 1.9, 1, 0.7, C.art[1], hw, hd);
  b.picture('back', 2.2, 1.9, 1, 0.7, C.art[2], hw, hd);
}

/** Wool dyes of the kilims: madder red, indigo, saffron, undyed ivory, walnut brown, green. */
const DYES = [0x8e2f2a, 0x2f4e78, 0xd9a93d, 0xe9dfc8, 0x3a2a1c, 0x3d6b4a] as const;

/**
 * Palette index (into a 4-dye palette) of woven cell (i, j) of an nx x ny kilim: a two-colour stepped border and a row
 * of stepped lozenges (concentric diamonds) on the field. Abstract geometry only, no figures or lettering.
 */
export function kilimCell(i: number, j: number, nx: number, ny: number): 0 | 1 | 2 | 3 {
  const edge = Math.min(i, j, nx - 1 - i, ny - 1 - j);
  if (edge === 0) return 0;
  if (edge === 1) return (i + j) % 2 === 0 ? 1 : 2;
  const period = ny - 4;
  const cx = 2 + period / 2 + Math.round((i - 2 - period / 2) / period) * period;
  const ring = Math.floor((Math.abs(i - cx) + Math.abs(j - ny / 2 + 0.5)) / 1.5);
  return ring % 3 === 0 ? 3 : ring % 3 === 1 ? 0 : 1;
}

/** A flat-woven kilim on a wall (cells of vertex colour) under a timber hanging rod. */
function kilim(
  b: RoomBuilder,
  wall: 'west' | 'east' | 'back',
  pos: number,
  y: number,
  w: number,
  hgt: number,
  palette: readonly [number, number, number, number],
  hw: number,
  hd: number,
): void {
  const cell = 0.12;
  const nx = Math.round(w / cell);
  const ny = Math.round(hgt / cell);
  const half = cell / 2;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const color = palette[kilimCell(i, j, nx, ny)];
      const u = pos - w / 2 + (i + 0.5) * cell;
      const v = y - hgt / 2 + (j + 0.5) * cell;
      if (wall === 'back') b.box(color, u, v, -hd + 0.03, half, half, 0.01);
      else b.box(color, (wall === 'west' ? -1 : 1) * (hw - 0.03), v, u, 0.01, half, half);
    }
  }
  const rodY = y + hgt / 2 + 0.05;
  if (wall === 'back') b.box(C.woodDark, pos, rodY, -hd + 0.05, w / 2 + 0.1, 0.03, 0.03);
  else b.box(C.woodDark, (wall === 'west' ? -1 : 1) * (hw - 0.05), rodY, pos, 0.03, 0.03, w / 2 + 0.1);
}

/** A glass case on a plinth: brass-edged frame (the glass itself is left open) round folded textiles. */
function glassCase(b: RoomBuilder, x: number, z: number, folds: readonly number[]): void {
  const hx = 0.55;
  const hz = 0.4;
  b.box(C.woodDark, x, 0.4, z, hx, 0.4, hz);
  folds.forEach((color, k) => b.box(color, x, 0.84 + k * 0.06, z, hx - 0.15 - k * 0.04, 0.03, hz - 0.12));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.box(C.brass, x + sx * hx, 1.1, z + sz * hz, 0.015, 0.3, 0.015);
  }
  b.box(C.brass, x, 1.4, z, hx + 0.015, 0.015, hz + 0.015);
  b.box(0xd8e4e8, x, 1.415, z, hx, 0.004, hz);
  b.collider(x, 0.72, z, hx, 0.72, hz);
}

/** A small slanted info plaque on a post (no collider: the visitor stands right at it). */
function plaque(b: RoomBuilder, x: number, z: number): void {
  b.cylinder(C.metalDark, x, 0, z, 0.03, 1, 8);
  b.box(C.frame, x, 1.05, z, 0.22, 0.02, 0.15);
  b.box(C.white, x, 1.071, z, 0.19, 0.002, 0.12);
}

/** Museum room (9 x 10 m): kilims on the three walls, two glass cases with plaques, a runner down the middle. */
function museum(b: RoomBuilder, hw: number, hd: number): void {
  b.rug(DYES[0], 0, 1.2, 0.7, 2.6);
  kilim(b, 'back', 0, 1.75, 3.0, 1.8, [DYES[0], DYES[1], DYES[2], DYES[3]], hw, hd);
  kilim(b, 'west', -1.8, 1.7, 2.2, 1.5, [DYES[1], DYES[3], DYES[0], DYES[2]], hw, hd);
  kilim(b, 'west', 1.8, 1.7, 1.8, 1.2, [DYES[4], DYES[2], DYES[3], DYES[0]], hw, hd);
  kilim(b, 'east', 1.6, 1.7, 2.2, 1.5, [DYES[5], DYES[3], DYES[2], DYES[0]], hw, hd);
  kilim(b, 'east', -2, 1.7, 1.8, 1.2, [DYES[0], DYES[4], DYES[3], DYES[1]], hw, hd);
  glassCase(b, -1.6, -0.5, [DYES[0], DYES[1], DYES[2]]);
  glassCase(b, 1.6, -0.5, [DYES[3], DYES[5], DYES[0]]);
  plaque(b, 0, -4.3);
  plaque(b, -1.6, 0.3);
  plaque(b, 1.6, 0.3);
}

/** Builds the room for `def` in room-local space (see the frame description at the top of this file). */
export function createInteriorMesh(def: Interior): InteriorMesh {
  const b = new RoomBuilder();
  const hw = def.size.w / 2;
  const hd = def.size.d / 2;
  shell(b, def);
  switch (def.kind) {
    case 'teahouse':
      teahouse(b, hw, hd);
      break;
    case 'shop':
      shop(b, hw, hd);
      break;
    case 'apartment':
      apartment(b, hw, hd);
      break;
    case 'warehouse':
      warehouse(b, hw, hd);
      break;
    case 'office':
      office(b, hw, hd);
      break;
    case 'museum':
      museum(b, hw, hd);
      break;
  }
  const group = new Group();
  group.name = `interior:${def.id}`;
  b.build(group);
  return { group, colliders: b.colliders };
}

/** Frees the room's merged geometries (the two materials are shared module-wide and stay alive). */
export function disposeInteriorMesh(group: Group): void {
  disposeObject(group, { materials: false });
}
