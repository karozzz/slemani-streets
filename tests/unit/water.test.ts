import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Scene,
  WebGPURenderer,
  type Material,
} from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { WATER, WaterTuningSchema } from '../../src/content/water';
import {
  createJetGeometry,
  createJetMaterial,
  createWaterMaterial,
  findJets,
  splitWater,
} from '../../src/game/world/Water';

const canvas = { style: {}, addEventListener() {}, removeEventListener() {}, width: 1, height: 1 };
const renderer = new WebGPURenderer({ forceWebGL: true, canvas: canvas as unknown as HTMLCanvasElement });

interface GlslBackend {
  createNodeBuilder(
    object: Mesh,
    renderer: WebGPURenderer,
  ): {
    scene: Scene;
    camera: PerspectiveCamera;
    lightsNode: unknown;
    build(): void;
    vertexShader: string;
    fragmentShader: string;
  };
}

function build(geometry: BufferGeometry, material: Material): { vertex: string; fragment: string } {
  const b = (renderer.backend as unknown as GlslBackend).createNodeBuilder(new Mesh(geometry, material), renderer);
  const scene = new Scene();
  b.scene = scene;
  b.camera = new PerspectiveCamera();
  b.lightsNode = renderer.lighting.getNode(scene).setLights([new DirectionalLight()]);
  b.build();
  return { vertex: b.vertexShader, fragment: b.fragmentShader };
}

const WATER_BYTE = WATER.detect.waterRough / 255;
const JET = [WATER.detect.jetRough / 255, 0, 45 / 255] as const;

/** A 2 m water square (two triangles, unwelded corners) beside a 3 m jet column and a stone triangle. */
function park(): BufferGeometry {
  const pos = [
    0, 0, 0, 2, 0, 0, 2, 0, 2, 0, 0, 0, 2, 0, 2, 0, 0, 2, 10, 0, 10, 10.1, 3, 10, 9.9, 1.5, 10.05, 5, 0, 5, 6, 0, 5, 5,
    1, 5,
  ];
  const water = [WATER_BYTE, 0, 0];
  const surface = [...Array(6).fill(water).flat(), ...Array(3).fill(JET).flat(), ...Array(3).fill([0.6, 0, 0]).flat()];
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(36).fill(0.5), 3));
  g.setAttribute('_surface', new BufferAttribute(new Float32Array(surface), 3));
  g.setIndex(Array.from({ length: 12 }, (_, i) => i));
  return g;
}

describe('water', () => {
  it('validates its tunables', () => {
    expect(() => WaterTuningSchema.parse({ ...WATER, foam: { ...WATER.foam, width: -1 } })).toThrow();
    expect(WATER.tiers.low.particlesPerJet).toBe(0);
    expect(WATER.tiers.low.animated).toBe(false);
  });

  it('lifts the water triangles out of the model, with a foam strip on every shore edge', () => {
    const g = park();
    const water = splitWater(g, new Matrix4().makeTranslation(100, 2, 0));
    expect(g.getIndex()?.count).toBe(6);
    expect(water).not.toBeNull();
    const pos = water?.getAttribute('position');
    const foam = water?.getAttribute('_foam');
    // 2 water triangles + 4 shore edges × 2 strip triangles (the shared diagonal is not a shore).
    expect(pos?.count).toBe(30);
    expect(foam && Array.from(foam.array).filter((f) => f === 1).length).toBe(12);
    for (let i = 6; i < (pos?.count ?? 0); i++) {
      // Strips run inward, inside the square (moved by the matrix), lifted above the water.
      expect(pos?.getX(i)).toBeGreaterThanOrEqual(100 - 1e-6);
      expect(pos?.getX(i)).toBeLessThanOrEqual(102 + 1e-6);
      expect(pos?.getY(i)).toBeCloseTo(2 + WATER.foam.lift);
    }
    expect(splitWater(g, new Matrix4())).toBeNull();
  });

  it('clusters jet vertices into columns at their world position', () => {
    const jets = findJets(park(), new Matrix4().makeTranslation(0, 5, 0));
    expect(jets).toHaveLength(1);
    expect(jets[0]?.x).toBeCloseTo(10);
    expect(jets[0]?.z).toBeCloseTo(10.017, 2);
    expect(jets[0]?.baseY).toBeCloseTo(5);
    expect(jets[0]?.height).toBeCloseTo(3);
  });

  it('builds the water and jet shaders', () => {
    const water = splitWater(park(), new Matrix4());
    if (!water) throw new Error('no water');
    expect(build(water, createWaterMaterial()).vertex).toContain('_foam');
    const jets = createJetGeometry([{ x: 0, z: 0, baseY: 0, height: 4 }], 4, 2);
    expect(jets.getIndex()?.count).toBe(36);
    const shader = build(jets, createJetMaterial());
    expect(shader.vertex).toContain('_jet');
  });

  it.skipIf(!existsSync('public/models/shar_park.glbz'))('finds the Shar Park pools and its 46 jets', async () => {
    await MeshoptDecoder.ready;
    const buf = gunzipSync(readFileSync('public/models/shar_park.glbz'));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(ab, '');
    gltf.scene.updateMatrixWorld(true);
    const model = gltf.scene.getObjectByName('model');
    if (!(model instanceof Mesh)) throw new Error('no model');
    const geometry = model.geometry as BufferGeometry;
    // 12 north-pool jets, 16 along the footbridge, 9 at the star fountain, 9 in the south pool.
    expect(findJets(geometry, model.matrixWorld)).toHaveLength(46);
    expect(splitWater(geometry, model.matrixWorld)?.getAttribute('position').count).toBeGreaterThan(100);
  });
});
