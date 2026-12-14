import { describe, expect, it } from 'vitest';
import { BoxGeometry, BufferAttribute, BufferGeometry, Box3, Group, Mesh, MeshBasicMaterial } from 'three/webgpu';
import {
  ALEM,
  alemCrescentRings,
  alemLayout,
  alemRodLength,
  alemYaw,
  AlemSpecSchema,
} from '../../src/content/landmarkModels';
import { FACADE_STYLE_SCALE, FacadeStyleId } from '../../src/content/facades';
import { buildAlemMesh, mergeAlems } from '../../src/game/world/alemGeometry';
import { detectFinials, MosqueFinials } from '../../src/game/world/MosqueFinials';

const GOLD = ALEM.colour;
const WALL: readonly [number, number, number] = [0.88, 0.83, 0.72];

interface Synthetic {
  readonly positions: number[];
  readonly colours: number[];
  readonly styles: number[];
  readonly index: number[];
}

function empty(): Synthetic {
  return { positions: [], colours: [], styles: [], index: [] };
}

/** A prism of `sides` between y0 and y1 around (x, z): the old baked rod / ball stand-in. */
function prism(
  s: Synthetic,
  x: number,
  z: number,
  y0: number,
  y1: number,
  r: number,
  colour: readonly number[],
  style: number,
): void {
  const base = s.positions.length / 3;
  const sides = 6;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    for (const y of [y0, y1]) {
      s.positions.push(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
      s.colours.push(...colour);
      s.styles.push(style);
    }
  }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const a0 = base + i * 2;
    const b0 = base + j * 2;
    s.index.push(a0, b0, b0 + 1, a0, b0 + 1, a0 + 1);
  }
}

function prop(): number {
  return FacadeStyleId.plainProp;
}

function scene(): Synthetic {
  const s = empty();
  // Old minaret finial: gold rod + flattened dome (1.4 m tall) at (10, 5).
  prism(s, 10, 5, 20, 21.4, 0.06, GOLD, prop());
  prism(s, 10, 5, 20.5, 20.72, 0.22, GOLD, prop());
  // Flag-mast ball: gold, 0.3 m, no rod.
  prism(s, 50, 50, 8, 8.3, 0.3, GOLD, prop());
  // Non-gold prop and a gold-coloured wall of another style.
  prism(s, 10, 5, 10, 20, 0.5, WALL, prop());
  prism(s, 80, 80, 0, 3, 0.5, GOLD, FacadeStyleId.sarayArcade);
  return s;
}

describe('alemLayout', () => {
  const l = alemLayout(1);

  it('puts the horn tips above the crescent centre and spreads them apart', () => {
    expect(l.crescent.tipY).toBeGreaterThan(0.1 * l.crescent.outerRadius);
    expect(l.crescent.tipX).toBeGreaterThan(0.5 * l.crescent.outerRadius);
    expect(l.height).toBeCloseTo(l.crescent.cy + l.crescent.tipY, 9);
  });

  it('opens the crescent upward: the outline bottom is lowest at the middle', () => {
    const { outer, inner } = alemCrescentRings(l);
    const mid = Math.floor(outer.length / 2);
    const ys = outer.map((p) => p[1]);
    expect(Math.min(...ys)).toBeCloseTo((outer[mid] as [number, number])[1], 6);
    expect((outer[0] as [number, number])[1]).toBeGreaterThan((outer[mid] as [number, number])[1]);
    expect((inner[0] as [number, number])[0]).toBeCloseTo((outer[0] as [number, number])[0], 6);
    expect((inner[0] as [number, number])[1]).toBeCloseTo((outer[0] as [number, number])[1], 6);
    const last = outer.length - 1;
    expect((outer[last] as [number, number])[0]).toBeCloseTo(-(outer[0] as [number, number])[0], 6);
  });

  it('stacks decreasing spheres on the rod, below the crescent', () => {
    const [low, high] = l.spheres;
    expect(low && high).toBeTruthy();
    if (!low || !high) return;
    expect(high.y).toBeGreaterThan(low.y);
    expect(high.radius).toBeLessThan(low.radius);
    expect(high.y + high.radius).toBeLessThan(l.crescent.cy - l.crescent.outerRadius);
    expect(low.y - low.radius).toBeGreaterThan(0);
    expect(l.rod.length).toBeGreaterThan(l.crescent.cy - l.crescent.outerRadius);
  });

  it('keeps the brief proportions and scales linearly', () => {
    expect(l.crescent.outerRadius).toBeGreaterThanOrEqual(0.35);
    expect(l.crescent.outerRadius).toBeLessThanOrEqual(0.45);
    const big = alemLayout(3);
    expect(big.height).toBeCloseTo(l.height * 3, 9);
  });

  it('is heightScale times as tall as the finial it replaces', () => {
    expect(alemLayout(alemRodLength(1.4)).height).toBeCloseTo(1.4 * ALEM.heightScale, 9);
  });

  it('faces the qibla (205 degrees: south-south-west)', () => {
    const yaw = alemYaw();
    const nx = Math.sin(yaw);
    const nz = Math.cos(yaw);
    expect(nx).toBeCloseTo(Math.sin((205 * Math.PI) / 180), 9);
    expect(nz).toBeGreaterThan(0);
    expect(nx).toBeLessThan(0);
  });

  it('rejects a spec with one sphere', () => {
    expect(() => AlemSpecSchema.parse({ ...ALEM, spheres: [{ at: 0.5, radius: 0.1 }] })).toThrow();
  });
});

describe('buildAlemMesh', () => {
  it('fits the layout bounding box and has valid indices and unit normals', () => {
    const l = alemLayout(1);
    const mesh = buildAlemMesh(l, 0, ALEM.rod.sides);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(mesh.position, 3));
    g.computeBoundingBox();
    const box = g.boundingBox as Box3;
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.max.y).toBeCloseTo(l.height, 4);
    expect(box.max.x).toBeCloseTo(Math.max(l.crescent.outerRadius, l.crescent.tipX), 1);
    expect(box.max.z).toBeCloseTo(Math.max(l.spheres[0]?.radius ?? 0, l.crescent.thickness / 2), 1);
    for (const i of mesh.index) expect(i).toBeLessThan(mesh.position.length / 3);
    for (let i = 0; i < mesh.normal.length; i += 3) {
      expect(
        Math.hypot(mesh.normal[i] as number, mesh.normal[i + 1] as number, mesh.normal[i + 2] as number),
      ).toBeCloseTo(1, 4);
    }
  });

  it('has no horizontal bar: nothing but the crescent reaches wider than the spheres', () => {
    const l = alemLayout(1);
    const mesh = buildAlemMesh(l, 0, ALEM.rod.sides);
    const widest = Math.max(...l.spheres.map((s) => s.radius));
    let barBelowCrescent = false;
    for (let i = 0; i < mesh.position.length; i += 3) {
      const y = mesh.position[i + 1] as number;
      if (y < l.crescent.cy - l.crescent.outerRadius - 1e-6 && Math.abs(mesh.position[i] as number) > widest + 1e-6) {
        barBelowCrescent = true;
      }
    }
    expect(barBelowCrescent).toBe(false);
  });

  it('merges scaled copies at their placements', () => {
    const t = buildAlemMesh(alemLayout(1), 0, ALEM.rod.sides);
    const merged = mergeAlems(t, [
      { x: 10, y: 5, z: -3, scale: 2 },
      { x: 0, y: 0, z: 0, scale: 1 },
    ]);
    expect(merged.position.length).toBe(t.position.length * 2);
    expect(merged.index.length).toBe(t.index.length * 2);
    expect(merged.position[1]).toBeCloseTo(5 + (t.position[1] as number) * 2, 6);
    expect(merged.index[t.index.length] as number).toBe((t.index[0] as number) + t.position.length / 3);
  });
});

describe('detectFinials', () => {
  it('finds the gold rod + dome finial and leaves the flag ball and other geometry alone', () => {
    const s = scene();
    const world = Float32Array.from(s.positions);
    const scan = detectFinials(world, Float32Array.from(s.colours), Float32Array.from(s.styles));
    expect(scan.finials).toHaveLength(1);
    const f = scan.finials[0];
    expect(f?.x).toBeCloseTo(10, 1);
    expect(f?.z).toBeCloseTo(5, 1);
    expect(f?.baseY).toBeCloseTo(20, 6);
    expect(f?.height).toBeCloseTo(1.4, 6);
    // rod + dome vertices masked (24); ball, wall, other-style gold untouched
    expect(scan.mask.reduce((a, b) => a + b, 0)).toBe(24);
    expect(scan.mask[24]).toBe(0);
  });

  it('ignores gold-coloured vertices of another facade style', () => {
    const s = empty();
    prism(s, 0, 0, 0, 3, 0.2, GOLD, FacadeStyleId.sarayArcade);
    const scan = detectFinials(
      Float32Array.from(s.positions),
      Float32Array.from(s.colours),
      Float32Array.from(s.styles),
    );
    expect(scan.finials).toHaveLength(0);
  });

  it('keeps two finials apart', () => {
    const s = empty();
    prism(s, 0, 0, 5, 6.4, 0.06, GOLD, prop());
    prism(s, 8, 0, 5, 6.6, 0.06, GOLD, prop());
    const scan = detectFinials(
      Float32Array.from(s.positions),
      Float32Array.from(s.colours),
      Float32Array.from(s.styles),
    );
    expect(scan.finials).toHaveLength(2);
  });
});

function bakedMesh(s: Synthetic): Mesh {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(s.positions), 3));
  const n = s.positions.length / 3;
  const colour = new Float32Array(n * 4);
  const facade = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    colour.set([s.colours[i * 3] as number, s.colours[i * 3 + 1] as number, s.colours[i * 3 + 2] as number, 1], i * 4);
    facade[i * 4 + 1] = (s.styles[i] as number) / FACADE_STYLE_SCALE;
  }
  g.setAttribute('color', new BufferAttribute(colour, 4));
  g.setAttribute('_facade', new BufferAttribute(facade, 4));
  g.setIndex(new BufferAttribute(Uint32Array.from(s.index), 1));
  const material = new MeshBasicMaterial();
  material.name = 'buildings';
  return new Mesh(g, material);
}

describe('MosqueFinials', () => {
  it('drops the baked finial triangles, places one alem per finial and removes it with the chunk', () => {
    const finials = new MosqueFinials();
    const s = scene();
    const before = s.index.length / 3;
    const mesh = bakedMesh(s);
    const group = new Group();
    group.add(mesh);
    finials.chunkReady('0_0', group);
    expect(finials.stats.finials).toBe(1);
    expect(finials.stats.trianglesDropped).toBe(24);
    expect((mesh.geometry.getIndex()?.count ?? 0) / 3).toBe(before - 24);
    expect(finials.root.children).toHaveLength(1);
    const alem = finials.root.children[0] as Mesh;
    alem.geometry.computeBoundingBox();
    const box = alem.geometry.boundingBox as Box3;
    expect(box.min.y).toBeCloseTo(20, 4);
    expect(box.max.y).toBeCloseTo(20 + 1.4 * ALEM.heightScale, 3);
    finials.chunkRemoved('0_0');
    expect(finials.root.children).toHaveLength(0);
  });

  it('does nothing for a chunk without finials', () => {
    const finials = new MosqueFinials();
    const group = new Group();
    group.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));
    finials.chunkReady('1_1', group);
    expect(finials.root.children).toHaveLength(0);
    expect(finials.stats.finials).toBe(0);
  });
});
