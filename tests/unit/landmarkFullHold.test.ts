import { afterEach, describe, expect, it, vi } from 'vitest';
import { Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { LandmarkOverrideSchema } from '../../src/content/landmarkModels';
import { Physics } from '../../src/engine/physics/Physics';
import { LandmarkOverrides, swapDue } from '../../src/game/world/LandmarkOverrides';

// The model paths only name requests (fetch is stubbed): `assetUrl` passes them through, so no real files are needed.
vi.mock('../../src/engine/streaming/assetUrl', () => ({ assetUrl: (p: string) => p, hasAsset: () => true }));

const square = (id: string, model: string, cx: number) =>
  LandmarkOverrideSchema.parse({
    id,
    model: 'block',
    footprint: [
      [cx - 10, -10],
      [cx + 10, -10],
      [cx + 10, 10],
      [cx - 10, 10],
    ],
    holes: [],
    margin: 0,
    lodMargin: 0,
    hideMinY: -1,
    hideMaxY: 20,
    styles: [0],
    groundY: 0,
    collider: false,
    blockHeight: 10,
    asset: {
      url: `/models/${model}.glbz`,
      lodUrl: `/models/${model}_lod.glbz`,
      heading: 0,
      lodDistance: 300,
    },
  });

describe('full landmark models at start', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('requests none while held (play starts first), the ones in range once released', async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        requested.push(url);
        return Promise.reject(new Error('offline'));
      }),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const physics = await Physics.create();
    const lm = new LandmarkOverrides(physics, 200, 400, [
      square('ahead', 'shar_park', 100),
      square('behind', 'qaysari_bazaar', -100),
    ]);
    await new Promise((r) => setTimeout(r, 20));
    const lodOnly = requested.length;
    expect(requested.every((u) => u.includes('_lod'))).toBe(true);

    lm.holdFull = true;
    lm.update(new Vector3(0, 5, 0));
    await new Promise((r) => setTimeout(r, 20));
    expect(requested).toHaveLength(lodOnly);

    lm.holdFull = false;
    lm.update(new Vector3(0, 5, 0));
    expect(requested.some((u) => u.startsWith('/models/shar_park.glbz'))).toBe(true);
    expect(requested.some((u) => u.startsWith('/models/qaysari_bazaar.glbz'))).toBe(true);
  });
});

describe('LOD models at start', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('wait for the release unless a chunk of the landmark is loaded', async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        requested.push(url);
        return Promise.reject(new Error('offline'));
      }),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const lm = new LandmarkOverrides(await Physics.create(), 200, 400, [square('far', 'qaysari_bazaar', 1000)]);
    lm.holdFull = true;
    lm.update(new Vector3(0, 5, 0));
    await new Promise((r) => setTimeout(r, 20));
    expect(requested).toHaveLength(0);
    lm.holdFull = false;
    lm.update(new Vector3(0, 5, 0));
    expect(requested.some((u) => u.startsWith('/models/qaysari_bazaar_lod.glbz'))).toBe(true);
  });
});

describe('swapDue', () => {
  it('swaps out of view at once, in view only after the wait', () => {
    expect(swapDue(false, 0, 4000)).toBe(true);
    expect(swapDue(true, 100, 4000)).toBe(false);
    expect(swapDue(true, 4000, 4000)).toBe(true);
  });
});

describe('landmark swap in view', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the LOD while the camera looks at a loaded full model, swaps when it looks away', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const physics = await Physics.create();
    const lm = new LandmarkOverrides(physics, 200, 400, [square('ahead', 'shar_park', 100)]);
    await new Promise((r) => setTimeout(r, 20));
    const view = (dx: number) => {
      const cam = new PerspectiveCamera(60, 1.6, 0.1, 2000);
      cam.lookAt(new Vector3(dx, 0, 0));
      cam.updateMatrixWorld();
      return new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
      );
    };
    const eye = new Vector3(0, 5, 0);
    lm.update(eye, view(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(lm.swapPending).toBe(true);
    lm.update(eye, view(1));
    expect(lm.swapPending).toBe(true);
    lm.update(eye, view(-1));
    expect(lm.swapPending).toBe(false);
  });
});
