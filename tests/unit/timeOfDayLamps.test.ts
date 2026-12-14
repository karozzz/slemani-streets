import { afterEach, describe, expect, it } from 'vitest';
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PointLight,
  type MeshBasicNodeMaterial,
} from 'three/webgpu';
import { uniform } from 'three/tsl';
import { STREET_LIGHTS } from '../../src/content/timeOfDay';
import { NIGHT } from '../../src/game/world/nightUniforms';
import { findLampHeads, StreetLamps } from '../../src/game/world/TimeOfDayLamps';

const HEAD = STREET_LIGHTS.headVertexColor;
const TOL = STREET_LIGHTS.headColorTolerance;
const OTHER = [0.5, 0.5, 0.5] as const;

interface Vert {
  p: readonly [number, number, number];
  c: readonly [number, number, number];
}

function arrays(verts: Vert[], colorSize: number): { position: number[]; color: number[] } {
  const position: number[] = [];
  const color: number[] = [];
  for (const v of verts) {
    position.push(...v.p);
    color.push(...v.c);
    if (colorSize === 4) color.push(1);
  }
  return { position, color };
}

function head(x: number, y: number, z: number): Vert[] {
  return [
    { p: [x - 1, y, z], c: HEAD },
    { p: [x + 1, y, z], c: HEAD },
    { p: [x - 1, y + 1, z], c: HEAD },
    { p: [x + 1, y + 1, z], c: HEAD },
  ];
}

function filler(): Vert[] {
  return [{ p: [0, 0, 0], c: OTHER }];
}

function chunkGroup(verts: Vert[]): Group {
  const { position, color } = arrays(verts, 4);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(color), 4));
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  mesh.name = 'props';
  const group = new Group();
  group.add(mesh);
  return group;
}

const TWO_LAMPS = [...filler(), ...head(10, 8, 20), ...filler(), ...head(-30, 8, 5), ...filler()];

afterEach(() => {
  NIGHT.lamps.value = 0;
});

describe('findLampHeads', () => {
  it('returns the centroid of each contiguous run', () => {
    for (const size of [3, 4]) {
      const { position, color } = arrays(TWO_LAMPS, size);
      const heads = findLampHeads(position, color, size, HEAD, TOL);
      expect(Array.from(heads)).toEqual([10, 8.5, 20, -30, 8.5, 5]);
    }
  });

  it('keeps runs separated by a gap apart and joins adjacent vertices', () => {
    const verts = [...head(0, 0, 0), ...filler(), ...head(5, 0, 0)];
    const { position, color } = arrays(verts, 3);
    expect(findLampHeads(position, color, 3, HEAD, TOL)).toHaveLength(6);
    const joined = arrays([...head(0, 0, 0), ...head(4, 0, 0)], 3);
    expect(findLampHeads(joined.position, joined.color, 3, HEAD, TOL)).toHaveLength(3);
  });

  it('honours the per-channel colour tolerance', () => {
    const near: Vert = { p: [1, 2, 3], c: [HEAD[0] + TOL * 0.5, HEAD[1], HEAD[2] - TOL * 0.5] };
    const far: Vert = { p: [4, 5, 6], c: [HEAD[0] + TOL * 3, HEAD[1], HEAD[2]] };
    const { position, color } = arrays([near, far], 4);
    expect(Array.from(findLampHeads(position, color, 4, HEAD, TOL))).toEqual([1, 2, 3]);
  });

  it('returns an empty array when nothing matches', () => {
    const { position, color } = arrays([...filler(), ...filler()], 4);
    expect(findLampHeads(position, color, 4, HEAD, TOL)).toHaveLength(0);
  });
});

describe('StreetLamps', () => {
  const meshes = (lamps: StreetLamps): Mesh[] => lamps.root.children.filter((c): c is Mesh => c instanceof Mesh);
  const lights = (lamps: StreetLamps): PointLight[] =>
    lamps.root.children.filter((c): c is PointLight => c instanceof PointLight);

  it('counts lamps as chunks load and unload', () => {
    const lamps = new StreetLamps('high');
    lamps.chunkReady('a', chunkGroup(TWO_LAMPS));
    expect(lamps.count).toBe(2);
    lamps.chunkReady('b', chunkGroup(head(0, 8, 0)));
    expect(lamps.count).toBe(3);
    lamps.chunkRemoved('a');
    expect(lamps.count).toBe(1);
    lamps.chunkRemoved('b');
    expect(lamps.count).toBe(0);
    lamps.dispose();
  });

  it('applies the chunk group transform to lamp positions', () => {
    const lamps = new StreetLamps('high');
    const group = chunkGroup(head(0, 8, 0));
    group.position.set(100, 0, 200);
    group.updateMatrixWorld(true);
    lamps.chunkReady('a', group);
    NIGHT.lamps.value = 1;
    lamps.update(0.1, 100, 200);
    const light = lights(lamps)[0];
    if (!light) throw new Error('no point light');
    expect(light.position.x).toBeCloseTo(100);
    expect(light.position.y).toBeCloseTo(8.5 - 0.6);
    expect(light.position.z).toBeCloseTo(200);
    lamps.dispose();
  });

  it('adds point lights per tier', () => {
    const lamps = new StreetLamps('low');
    expect(lights(lamps)).toHaveLength(0);
    lamps.setTier('high');
    expect(lights(lamps)).toHaveLength(STREET_LIGHTS.tiers.high.pointLights);
    lamps.setTier('low');
    expect(lights(lamps)).toHaveLength(0);
    lamps.dispose();
  });

  it('hides the merged meshes by day and on tiers that disable them', () => {
    const high = new StreetLamps('high');
    high.chunkReady('a', chunkGroup(TWO_LAMPS));
    NIGHT.lamps.value = 0;
    high.update(1, 0, 0);
    expect(meshes(high).every((m) => !m.visible)).toBe(true);
    NIGHT.lamps.value = 1;
    high.update(1, 0, 0);
    expect(meshes(high)).toHaveLength(2);
    expect(meshes(high).every((m) => m.visible)).toBe(true);
    high.dispose();

    const low = new StreetLamps('low');
    low.chunkReady('a', chunkGroup(TWO_LAMPS));
    low.update(1, 0, 0);
    expect(meshes(low).every((m) => !m.visible)).toBe(true);
    low.dispose();
  });

  it('keeps the additive quads out of the scene fog and fades them by the haze instead', () => {
    const lamps = new StreetLamps('high');
    const before = meshes(lamps).map((m) => m.material as MeshBasicNodeMaterial);
    expect(before.every((m) => m.fog === false)).toBe(true);
    lamps.setFog(uniform(0.5));
    const after = meshes(lamps).map((m) => m.material as MeshBasicNodeMaterial);
    expect(after.every((m) => m.fog === false && !before.includes(m))).toBe(true);
    expect(after.every((m) => m.colorNode !== null)).toBe(true);
    lamps.dispose();
  });

  it('builds one quad per lamp in each merged mesh', () => {
    const lamps = new StreetLamps('high');
    lamps.chunkReady('a', chunkGroup(TWO_LAMPS));
    NIGHT.lamps.value = 1;
    lamps.update(0.1, 0, 0);
    for (const mesh of meshes(lamps)) expect(mesh.geometry.drawRange.count).toBe(12);
    lamps.dispose();
  });

  it('scales point light intensity with the lamp factor and picks the nearest lamp', () => {
    const lamps = new StreetLamps('high');
    lamps.chunkReady('a', chunkGroup(TWO_LAMPS));
    NIGHT.lamps.value = 0.5;
    lamps.update(0.3, -30, 5);
    const [first] = lights(lamps);
    if (!first) throw new Error('no point light');
    expect(first.intensity).toBeCloseTo(STREET_LIGHTS.pointLights.intensity * 0.5);
    expect(first.position.x).toBeCloseTo(-30);
    NIGHT.lamps.value = 0;
    lamps.update(0.01, -30, 5);
    expect(first.intensity).toBe(0);
    lamps.dispose();
  });
});
