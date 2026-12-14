import { describe, expect, it } from 'vitest';
import {
  BoxGeometry,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  Scene,
  WebGPURenderer,
  type Material,
  type MeshStandardMaterial,
} from 'three/webgpu';
import { LANDMARK_OVERRIDES, LandmarkOverrideSchema } from '../../src/content/landmarkModels';
import { CAR_LIGHTS, CarLightsSchema, TIME_OF_DAY } from '../../src/content/timeOfDay';
import { VEHICLES } from '../../src/content/vehicles';
import { createVehicleMesh, type VehicleLightState } from '../../src/game/factories/createVehicleMesh';
import { trafficLampGlow } from '../../src/game/world/CrowdMaterial';
import { createLandmarkMaterial, setNightWash } from '../../src/game/world/LandmarkMaterial';
import { createState, evaluate } from '../../src/game/world/TimeOfDay';

const canvas = { style: {}, addEventListener() {}, removeEventListener() {}, width: 1, height: 1 };
const renderer = new WebGPURenderer({ forceWebGL: true, canvas: canvas as unknown as HTMLCanvasElement });

interface GlslBackend {
  createNodeBuilder(
    object: Mesh,
    renderer: WebGPURenderer,
  ): { scene: Scene; camera: PerspectiveCamera; build(): void; fragmentShader: string };
}

function fragment(material: Material): string {
  const builder = (renderer.backend as unknown as GlslBackend).createNodeBuilder(
    new Mesh(new BoxGeometry(), material),
    renderer,
  );
  builder.scene = new Scene();
  builder.camera = new PerspectiveCamera();
  builder.build();
  return builder.fragmentShader;
}

const share = (h: number): number => evaluate(TIME_OF_DAY, h, createState()).windowShare;

/** JS twin of the facade's lit-room rule (FacadeMaterial `litRnd` / `lit`), to pin its seeding behaviour. */
const hash2 = (a: number, b: number): number => {
  const wa = ((((a / 289) % 1) + 1) % 1) * 289;
  const wb = ((((b / 289) % 1) + 1) % 1) * 289;
  const s = Math.sin(wa * 12.9898 + wb * 78.233) * 43758.5453;
  return s - Math.floor(s);
};
const lit = (seed: number, windowRnd: number, floor: number, s: number): boolean =>
  hash2(windowRnd * 97 + seed, floor + 3.3) >= 1 - s;

describe('lit windows by time of day', () => {
  it('peak in the evening, fewer late at night, almost none by day', () => {
    const evening = Math.max(share(20), share(21), share(22));
    expect(evening).toBeGreaterThan(0.25);
    expect(share(3)).toBeLessThan(evening / 2);
    expect(share(3)).toBeGreaterThan(share(12));
    expect(share(12)).toBeLessThan(0.05);
  });

  it('is seeded per building, matches the share, and a lit room stays lit as the share grows', () => {
    const rooms: [number, number, number][] = [];
    for (let seed = 0; seed < 40; seed++) {
      for (let w = 0; w < 25; w++) rooms.push([seed, (w * 0.6180339) % 1, w % 6]);
    }
    const litAt = (s: number): boolean[] => rooms.map(([seed, r, f]) => lit(seed, r, f, s));
    const evening = litAt(share(21));
    const night = litAt(share(3));
    const fraction = evening.filter(Boolean).length / rooms.length;
    expect(Math.abs(fraction - share(21))).toBeLessThan(0.08);
    night.forEach((on, i) => {
      if (on) expect(evening[i]).toBe(true);
    });
    // Two buildings with the same windows light different rooms.
    const a = rooms.slice(0, 25).map(([, r, f]) => lit(1, r, f, 0.35));
    const b = rooms.slice(0, 25).map(([, r, f]) => lit(2, r, f, 0.35));
    expect(a).not.toEqual(b);
  });
});

describe('night lights', () => {
  it('tunables parse and reject bad values', () => {
    expect(CarLightsSchema.parse(CAR_LIGHTS)).toEqual(CAR_LIGHTS);
    expect(() => CarLightsSchema.parse({ ...CAR_LIGHTS, trafficHead: -1 })).toThrow();
    const mosque = LANDMARK_OVERRIDES.find((o) => o.id === 'great_mosque');
    expect(mosque?.nightWash).toBeDefined();
    const bad = { ...mosque, nightWash: { ...mosque?.nightWash, toY: -100 } };
    expect(LandmarkOverrideSchema.safeParse(bad).success).toBe(false);
  });

  it('landmark wash and traffic lamp glow shaders build', () => {
    const landmark = createLandmarkMaterial();
    expect(fragment(landmark)).toContain('void main');
    const mesh = new Mesh(new BoxGeometry(), landmark);
    setNightWash(mesh, LANDMARK_OVERRIDES.find((o) => o.id === 'great_mosque')?.nightWash);
    expect(mesh.userData['nightWash']).toBeDefined();
    const crowd = new MeshStandardNodeMaterial();
    crowd.emissiveNode = trafficLampGlow();
    expect(fragment(crowd)).toContain('void main');
  });

  it('player car shows the headlight pool and tail lamps only with the headlights on', () => {
    for (const cls of VEHICLES) {
      const v = createVehicleMesh(cls, cls.liveries[0]!);
      const pool = v.root.getObjectByName('headlightPool');
      expect(pool?.visible).toBe(false);
      const state: VehicleLightState = { brake: false, reverse: false, left: false, right: false, head: true };
      v.setLights(state);
      expect(pool?.visible).toBe(true);
      expect(pool!.position.z).toBeLessThan(-cls.body.length / 2);
      v.setLights({ ...state, head: false });
      expect(pool?.visible).toBe(false);
      v.dispose();
    }
    const sedan = VEHICLES.find((c) => c.model === 'sedan')!;
    const v = createVehicleMesh(sedan, sedan.liveries[0]!);
    const tail = (): number =>
      (v.root.getObjectByName('brakeLights') as Mesh<BoxGeometry, MeshStandardMaterial>).material.emissiveIntensity;
    v.setLights({ brake: false, reverse: false, left: false, right: false, head: false });
    const off = tail();
    v.setLights({ brake: false, reverse: false, left: false, right: false, head: true });
    expect(tail()).toBeGreaterThan(off);
    v.setLights({ brake: true, reverse: false, left: false, right: false, head: true });
    expect(tail()).toBeGreaterThan(CAR_LIGHTS.tailOn);
  });
});
