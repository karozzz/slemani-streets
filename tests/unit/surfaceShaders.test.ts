import { describe, expect, it } from 'vitest';
import {
  BoxGeometry,
  CompressedArrayTexture,
  DirectionalLight,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  Scene,
  RGB_ETC2_Format,
  WebGPURenderer,
  type Material,
  type Node,
} from 'three/webgpu';
import { float, vec3 } from 'three/tsl';
import { TERRAIN_LOOK } from '../../src/content/terrain';
import { createFacadeMaterial, setFacadeDetail } from '../../src/game/world/FacadeMaterial';
import {
  applySurface,
  landmarkLayer,
  surfaceNodes,
  wallTangent,
  type SurfaceLevel,
  type SurfaceTextures,
} from '../../src/game/world/SurfaceDetail';
import { applyTerrainDetail, createTerrainMaterial } from '../../src/game/world/TerrainMaterial';
import { applySidewalkDetail, createRoadMaterial, createSidewalkMaterial } from '../../src/game/world/RoadMaterial';

// Shader generation only (no GPU): catches node graphs that do not build. Driver compiles still need a browser. A
// directional light makes the builder include the lighting, so the normal-map taps are counted as well.
const canvas = { style: {}, addEventListener() {}, removeEventListener() {}, width: 1, height: 1 };
const renderer = new WebGPURenderer({ forceWebGL: true, canvas: canvas as unknown as HTMLCanvasElement });
const textures: SurfaceTextures = {
  albedo: new CompressedArrayTexture([], 4, 4, 9, RGB_ETC2_Format),
  normal: new CompressedArrayTexture([], 4, 4, 9, RGB_ETC2_Format),
  height: new CompressedArrayTexture([], 4, 4, 9, RGB_ETC2_Format),
};

/** WebGLBackend's builder factory (not on the `Backend` typings). */
interface GlslBackend {
  createNodeBuilder(
    object: Mesh,
    renderer: WebGPURenderer,
  ): { scene: Scene; camera: PerspectiveCamera; lightsNode: unknown; build(): void; fragmentShader: string };
}

function fragment(material: Material): string {
  const builder = (renderer.backend as unknown as GlslBackend).createNodeBuilder(
    new Mesh(new BoxGeometry(), material),
    renderer,
  );
  const scene = new Scene();
  builder.scene = scene;
  builder.camera = new PerspectiveCamera();
  builder.lightsNode = renderer.lighting.getNode(scene).setLights([new DirectionalLight()]);
  builder.build();
  return builder.fragmentShader;
}

/** Texture taps on the surface arrays (sampler2DArray reads with explicit gradients). */
const arrayTaps = (glsl: string): number => (glsl.match(/textureGrad\s*\(/g) ?? []).length;

/** Every texture read in a shader: the arrays plus the plain samplers (grime field, shadow maps). */
const allReads = (glsl: string): number =>
  (glsl.match(/\btexture(Grad|Lod|Offset|Proj)?\s*\(|\btexelFetch\s*\(/g) ?? []).length;

/** The city's surface materials as City.applySurfaceLevel sets them up for a tier's level (null = Low). */
function cityMaterials(level: SurfaceLevel | null): Record<string, Material> {
  const surface = level ? { textures, level } : null;
  const facade = createFacadeMaterial();
  setFacadeDetail(facade, level !== null, surface);
  const terrain = createTerrainMaterial(TERRAIN_LOOK, level !== null);
  applyTerrainDetail(terrain, TERRAIN_LOOK, level !== null, surface);
  const sidewalk = createSidewalkMaterial();
  applySidewalkDetail(sidewalk, surface);
  const road = createRoadMaterial();
  if (level) {
    const base = { color: road.colorNode as Node<'vec3'>, roughness: road.roughnessNode as Node<'float'> };
    applySurface(road, base, surfaceNodes(textures, float(5), level, base.roughness, { onlyAxis: 1 }));
  }
  const out: Record<string, Material> = { facade, terrain, sidewalk, road };
  if (level) {
    const landmark = new MeshStandardNodeMaterial();
    const base = { color: vec3(0.6), roughness: float(0.9) };
    applySurface(
      landmark,
      base,
      surfaceNodes(textures, landmarkLayer(), level, base.roughness, { relief: true, wallCaps: true }),
    );
    out.landmark = landmark;
  }
  return out;
}

describe('surface textures in the city shaders', () => {
  it('texture reads per material and tier (Medium stays cheap)', () => {
    const table: Record<string, Record<string, string>> = {};
    for (const [tier, level] of [
      ['high', 'full'],
      ['medium', 'lite'],
      ['low', null],
    ] as const) {
      for (const [name, m] of Object.entries(cityMaterials(level))) {
        const glsl = fragment(m);
        (table[name] ??= {})[tier] = `${arrayTaps(glsl)} / ${allReads(glsl)}`;
      }
    }
    // Array taps / all texture reads (the extra plain reads: the grime field and one of the lighting's own). Medium
    // pays one albedo + one normal tap everywhere (plus one height tap on the landmarks); High's triplanar ground
    // and parallax stay on High.
    expect(table).toEqual({
      facade: { high: '2 / 4', medium: '2 / 4', low: '0 / 1' },
      terrain: { high: '8 / 10', medium: '2 / 4', low: '0 / 1' },
      sidewalk: { high: '2 / 4', medium: '2 / 4', low: '0 / 1' },
      road: { high: '4 / 6', medium: '2 / 4', low: '0 / 1' },
      landmark: { high: '20 / 22', medium: '3 / 5' },
    });
  });

  it('facades sample the arrays only with surface textures, one albedo + one normal tap on every level', () => {
    const plain = createFacadeMaterial();
    expect(arrayTaps(fragment(plain))).toBe(0);
    for (const level of ['full', 'lite'] as SurfaceLevel[]) {
      const m = createFacadeMaterial();
      setFacadeDetail(m, true, { textures, level });
      expect(arrayTaps(fragment(m))).toBe(2);
    }
  });

  it('terrain (lots + landmark ground) and landmarks with wall caps build', () => {
    const terrain = createTerrainMaterial(TERRAIN_LOOK, true);
    applyTerrainDetail(terrain, TERRAIN_LOOK, true, { textures, level: 'lite' });
    expect(arrayTaps(fragment(terrain))).toBe(2);
    const landmark = new MeshStandardNodeMaterial();
    const base = { color: vec3(0.6), roughness: float(0.9) };
    applySurface(
      landmark,
      base,
      surfaceNodes(textures, landmarkLayer(), 'full', base.roughness, { relief: true, wallCaps: true }),
    );
    expect(arrayTaps(fragment(landmark))).toBeGreaterThan(6);
  });

  it('the facade wall frame is right-handed: u x up = the outward normal at any heading', () => {
    for (let a = 0; a < 360; a += 15) {
      const nx = Math.cos((a * Math.PI) / 180);
      const nz = Math.sin((a * Math.PI) / 180);
      const [ux, , uz] = wallTangent(nx, nz, (x) => -x);
      // (ux, 0, uz) x (0, 1, 0) = (-uz, 0, ux)
      expect(-uz).toBeCloseTo(nx, 9);
      expect(ux).toBeCloseTo(nz, 9);
    }
  });
});
