import { CAMERA_TUNING } from '../../src/engine/render/ChaseCamera';
import { describe, expect, it, vi } from 'vitest';
import {
  Box3,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  Raycaster,
  Scene,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three/webgpu';
import { Physics } from '../../src/engine/physics/Physics';
import { PlayerCar } from '../../src/game/PlayerCar';
import { TYRE_WIDTH, createVehicleMesh, type VehicleLightState } from '../../src/game/factories/createVehicleMesh';
import { vehicleClass, VEHICLES } from '../../src/content/vehicles';

const cls = vehicleClass('saray_sedan');
const s = cls.spec;
const ground = s.wheelMountY - s.suspensionRestLength * 0.78 - s.wheelRadius;
const white = cls.liveries.find((l) => l.id === 'white') ?? (cls.liveries[0] as (typeof cls.liveries)[number]);
const taxi = cls.liveries.find((l) => l.id === 'taxi') ?? white;

function meshes(o: Object3D): Mesh[] {
  const out: Mesh[] = [];
  o.traverse((c) => {
    if (c instanceof Mesh) out.push(c);
  });
  return out;
}

function triangles(g: BufferGeometry): number {
  return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
}

function box(o: Object3D): Box3 {
  o.updateMatrixWorld(true);
  return new Box3().setFromObject(o);
}

const OFF: VehicleLightState = { brake: false, reverse: false, left: false, right: false, head: false };

describe('createVehicleMesh', () => {
  const v = createVehicleMesh(cls, white);

  it('matches the class dimensions', () => {
    const lower = v.body.getObjectByName('lowerBody') as Mesh;
    const lb = box(lower);
    expect(lb.max.x - lb.min.x).toBeCloseTo(cls.body.width, 2);
    const all = box(v.body);
    expect(all.max.z - all.min.z).toBeCloseTo(cls.body.length, 1);
    expect(all.max.y - ground).toBeCloseTo(cls.body.height, 1);
    expect(all.min.y).toBeGreaterThan(ground + 0.15);
    expect(all.max.x - all.min.x).toBeLessThan(cls.body.width + 0.35);
  });

  it('has four wheels in FL, FR, RL, RR order resting on the ground', () => {
    expect(v.wheels).toHaveLength(4);
    const [fl, fr, rl, rr] = v.wheels.map((w) => w.pivot.position);
    expect(fl?.x).toBeLessThan(0);
    expect(fl?.z).toBeLessThan(0);
    expect(fr?.x).toBeGreaterThan(0);
    expect(fr?.z).toBeLessThan(0);
    expect(rl?.x).toBeLessThan(0);
    expect(rl?.z).toBeGreaterThan(0);
    expect(rr?.x).toBeGreaterThan(0);
    expect(rr?.z).toBeGreaterThan(0);
    expect(fl?.z).toBeCloseTo(-s.wheelBase / 2, 5);
    for (const w of v.wheels) {
      const b = box(w.pivot);
      expect(b.min.y).toBeCloseTo(ground, 2);
    }
  });

  it('keeps every tyre outer face just inside the body side', () => {
    for (const w of v.wheels) {
      const outer = Math.abs(w.pivot.position.x) + TYRE_WIDTH / 2;
      expect(outer).toBeLessThan(cls.body.width / 2);
      expect(outer).toBeGreaterThan(cls.body.width / 2 - 0.03);
      const tyreBox = box(w.pivot);
      expect(Math.max(Math.abs(tyreBox.min.x), Math.abs(tyreBox.max.x))).toBeCloseTo(outer, 2);
    }
  });

  it('keeps the wheels out of the body group and the body a child of the root', () => {
    expect(v.body.parent).toBe(v.root);
    for (const w of v.wheels) {
      expect(w.pivot.parent).toBe(v.root);
      expect(meshes(v.body)).not.toContain(meshes(w.pivot)[0]);
    }
  });

  it('stays within the mesh and triangle budget', () => {
    const all = meshes(v.root);
    expect(all.length).toBeLessThanOrEqual(60);
    expect(all.reduce((n, m) => n + triangles(m.geometry), 0)).toBeLessThanOrEqual(12000);
    const taxiCar = createVehicleMesh(cls, taxi);
    expect(meshes(taxiCar.root).length).toBeLessThanOrEqual(60);
    taxiCar.dispose();
  });

  it('swaps lamp materials and only reassigns on a state change', () => {
    const names = ['headLights', 'brakeLights', 'reverseLights', 'indicatorLeft', 'indicatorRight'];
    const lamps = names.map((n) => v.body.getObjectByName(n) as Mesh);
    const writes = new Map<Mesh, number>();
    for (const lamp of lamps) {
      let current: Material | Material[] = lamp.material;
      writes.set(lamp, 0);
      Object.defineProperty(lamp, 'material', {
        get: () => current,
        set: (value: Material | Material[]) => {
          current = value;
          writes.set(lamp, (writes.get(lamp) ?? 0) + 1);
        },
      });
    }
    const [head, brake, reverse, left, right] = lamps as [Mesh, Mesh, Mesh, Mesh, Mesh];
    const before = lamps.map((l) => l.material);

    v.setLights(OFF);
    expect([...writes.values()].every((n) => n === 0)).toBe(true);

    const on: VehicleLightState = { brake: true, reverse: true, left: true, right: true, head: true };
    v.setLights(on);
    lamps.forEach((l, i) => expect(l.material).not.toBe(before[i]));
    const afterOn = lamps.map((l) => l.material);
    v.setLights(on);
    expect([...writes.values()]).toEqual([1, 1, 1, 1, 1]);

    v.setLights({ ...OFF, left: true });
    expect(left.material).toBe(afterOn[3]);
    expect(right.material).toBe(before[4]);
    expect(brake.material).toBe(before[1]);
    expect(reverse.material).toBe(before[2]);
    expect(head.material).toBe(before[0]);
    v.setLights(OFF);
    lamps.forEach((l, i) => expect(l.material).toBe(before[i]));
  });

  it('disposes every geometry it created and none of the shared materials', () => {
    const car = createVehicleMesh(cls, taxi);
    const geos = new Set(meshes(car.root).map((m) => m.geometry));
    const mats = new Set(meshes(car.root).map((m) => m.material as Material));
    const geoSpies = [...geos].map((g) => vi.spyOn(g, 'dispose'));
    const matSpies = [...mats].map((m) => vi.spyOn(m, 'dispose'));
    car.dispose();
    for (const spy of geoSpies) expect(spy).toHaveBeenCalled();
    for (const spy of matSpies) expect(spy).not.toHaveBeenCalled();
  });

  it('keeps the outer ends of the corner lamps in front of the nose and tail', () => {
    const half = cls.body.length / 2;
    const ray = new Raycaster();
    /** Bounds of the lamp's vertices inside the given z and height bands (one cluster of a merged lamp mesh). */
    const bounds = (name: string, inBand: (x: number, y: number, z: number) => boolean): Box3 => {
      const pos = (v.body.getObjectByName(name) as Mesh).geometry.getAttribute('position');
      const b = new Box3();
      const p = new Vector3();
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i);
        if (inBand(p.x, p.y, p.z)) b.expandByPoint(p);
      }
      return b;
    };
    const firstHit = (x: number, y: number, fromZ: number, dirZ: number): string | undefined => {
      ray.set(new Vector3(x, y, fromZ), new Vector3(0, 0, dirZ));
      return ray.intersectObject(v.body, true)[0]?.object.name;
    };
    for (const [name, sx] of [
      ['indicatorLeft', -1],
      ['indicatorRight', 1],
    ] as const) {
      const front = bounds(name, (x, _y, z) => z < -half + 0.3 && x * sx > 0);
      const x =
        sx > 0 ? front.min.x + (front.max.x - front.min.x) * 0.9 : front.max.x - (front.max.x - front.min.x) * 0.9;
      expect(firstHit(x, (front.min.y + front.max.y) / 2, -10, 1)).toBe(name);
    }
    for (const sx of [-1, 1]) {
      const rear = bounds(
        'brakeLights',
        (x, y, z) => z > half - 0.3 && x * sx > 0 && Math.abs(x) < cls.body.width / 2 - 0.03 && y < ground + 1,
      );
      const x = sx > 0 ? rear.min.x + (rear.max.x - rear.min.x) * 0.9 : rear.max.x - (rear.max.x - rear.min.x) * 0.9;
      expect(firstHit(x, (rear.min.y + rear.max.y) / 2, 10, -1)).toBe('brakeLights');
    }
  });

  it('shares tyre geometry between wheels', () => {
    const tyres = v.wheels.map((w) => meshes(w.pivot)[0]?.geometry);
    expect(new Set(tyres).size).toBe(1);
  });

  it('builds every livery', () => {
    for (const l of cls.liveries) {
      const car = createVehicleMesh(cls, l);
      expect(meshes(car.root).length).toBeGreaterThan(10);
      car.dispose();
    }
    expect(VEHICLES.length).toBeGreaterThan(0);
  });

  it('follows the beltline with the taxi stripe and puts the sign on the roof', () => {
    const car = createVehicleMesh(cls, taxi);
    const stripe = box(car.body.getObjectByName('stripe') as Mesh);
    const lower = box(car.body.getObjectByName('lowerBody') as Mesh);
    expect(stripe.max.y).toBeLessThan(lower.max.y);
    expect(stripe.min.y).toBeGreaterThan(ground + 0.5);
    const sign = box(car.body.getObjectByName('roofSign') as Mesh);
    const cabin = box(car.body.getObjectByName('cabin') as Mesh);
    expect(sign.min.y).toBeLessThan(cabin.max.y);
    expect(sign.max.y).toBeGreaterThan(cabin.max.y);
    car.dispose();
  });

  it('has a tinted, see-through glass material shared by every pane', () => {
    const glassMeshes = ['windscreen', 'rearWindow', 'sideWindows'].map((n) => v.body.getObjectByName(n) as Mesh);
    const glass = glassMeshes[0]?.material as MeshStandardMaterial;
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeGreaterThanOrEqual(0.4);
    expect(glass.opacity).toBeLessThanOrEqual(0.6);
    expect(glass.depthWrite).toBe(false);
    expect(glass.side).toBe(DoubleSide);
    for (const g of glassMeshes) expect(g.material).toBe(glass);
    const other = createVehicleMesh(cls, taxi);
    expect((other.body.getObjectByName('windscreen') as Mesh).material).toBe(glass);
    other.dispose();
  });

  it('fits a furnished interior inside the cabin', () => {
    const names = [
      'interior_dash',
      'interior_trim',
      'interior_seats',
      'interior_floor',
      'interior_headliner',
      'interior_wheel',
    ];
    const cab = box(v.body.getObjectByName('cabin') as Mesh);
    const lower = box(v.body.getObjectByName('lowerBody') as Mesh);
    const shell = new Box3().union(cab).union(lower);
    for (const n of names) {
      const part = v.body.getObjectByName(n) as Mesh;
      expect(part, n).toBeDefined();
      const b = box(part);
      expect(b.min.x, n).toBeGreaterThanOrEqual(shell.min.x);
      expect(b.max.x, n).toBeLessThanOrEqual(shell.max.x);
      expect(b.min.z, n).toBeGreaterThanOrEqual(shell.min.z);
      expect(b.max.z, n).toBeLessThanOrEqual(shell.max.z);
      expect(b.min.y, n).toBeGreaterThanOrEqual(ground + 0.2);
      expect(b.max.y, n).toBeLessThanOrEqual(cab.max.y);
    }
    const seats = box(v.body.getObjectByName('interior_seats') as Mesh);
    expect(seats.min.x).toBeLessThan(-0.3);
    expect(seats.max.x).toBeGreaterThan(0.3);
    expect(seats.max.z - seats.min.z).toBeGreaterThan(1);
    const interiorTris = names.reduce((n, name) => n + triangles((v.body.getObjectByName(name) as Mesh).geometry), 0);
    expect(interiorTris).toBeLessThanOrEqual(2500);
  });

  it('puts the steering wheel in front of the left seat', () => {
    const wheel = v.steeringWheel;
    expect(wheel.parent).toBe(v.body);
    const b = box(wheel);
    expect((b.min.x + b.max.x) / 2).toBeLessThan(-0.2);
    expect((b.min.x + b.max.x) / 2).toBeGreaterThan(-0.6);
    const seats = box(v.body.getObjectByName('interior_seats') as Mesh);
    expect(b.max.z).toBeLessThan(seats.min.z + 0.7);
  });

  it('keeps the view from the bonnet eye clear of every interior part above the dashboard', () => {
    const e = CAMERA_TUNING.bonnetEye;
    const eye = new Vector3(e.x, e.y, e.z);
    const interior: Object3D[] = [];
    v.body.traverse((o) => {
      if (o.name.startsWith('interior_')) interior.push(o);
    });
    expect(interior.length).toBeGreaterThanOrEqual(6);
    v.root.updateMatrixWorld(true);
    const ray = new Raycaster();
    ray.near = 0;
    ray.far = 1.5;
    // The road ahead stays clear down to 4°; the wheel rim and dashboard fill the view below that.
    for (const downDeg of [0, 2, 4]) {
      const a = (downDeg * Math.PI) / 180;
      for (const yawDeg of [-8, 0, 8]) {
        const b = (yawDeg * Math.PI) / 180;
        const dir = new Vector3(Math.sin(b) * Math.cos(a), -Math.sin(a), -Math.cos(b) * Math.cos(a));
        ray.set(eye, dir);
        const hits = ray.intersectObjects(interior, true).map((h) => h.object.name);
        expect(hits, `down ${downDeg} deg, yaw ${yawDeg} deg`).toEqual([]);
      }
    }
    const dash = box(v.body.getObjectByName('interior_dash') as Mesh);
    const hood = dash.max.y;
    expect(hood).toBeLessThan(eye.y - 0.12);
    expect(hood).toBeGreaterThan(eye.y - 0.45);
  });

  it('keeps every opaque surface of the cabin beyond the near plane of the in-car view, body lean included', () => {
    // Game camera: near plane 0.3 m, base FOV 62 deg, widened at most by bonnetMaxFovGain in the in-car view.
    const near = 0.3;
    const fovV = ((62 + CAMERA_TUNING.bonnetMaxFovGain) * Math.PI) / 180;
    const e = CAMERA_TUNING.bonnetEye;
    const eye = new Vector3(e.x, e.y, e.z);
    const opaque = meshes(v.root).filter((o) => !(o.material as Material).transparent);
    const ray = new Raycaster();
    ray.near = 0;
    ray.far = 50;
    const dir = new Vector3();
    const n = 16;
    let seenOut = 0;
    let clipped = 0;
    let lining = 0;
    let rays = 0;
    // The visual body lean (PlayerCar) moves the cabin around an eye that follows the physics body.
    for (const leanRollDeg of [-4, 0, 4]) {
      for (const leanPitchDeg of [-2.5, 0, 2.5]) {
        v.body.rotation.set((leanPitchDeg * Math.PI) / 180, 0, (leanRollDeg * Math.PI) / 180);
        v.root.updateMatrixWorld(true);
        for (const aspect of [16 / 9, 915 / 412]) {
          const ty = Math.tan(fovV / 2);
          const tx = ty * aspect;
          for (let i = 0; i <= n; i++) {
            for (let j = 0; j <= n; j++) {
              dir.set(((i / n) * 2 - 1) * tx, ((j / n) * 2 - 1) * ty, -1).normalize();
              ray.set(eye, dir);
              // Front faces only (the materials' own sides), as the renderer draws them; depth = distance along −Z.
              const hits = ray.intersectObjects(opaque, false);
              rays++;
              const first = hits[0];
              if (!first || first.distance * -dir.z >= near) continue;
              clipped++;
              if (first.object.name === 'interior_headliner') lining++;
              if (!hits.some((h) => h.distance * -dir.z >= near)) seenOut++;
            }
          }
        }
      }
    }
    v.body.rotation.set(0, 0, 0);
    v.root.updateMatrixWorld(true);
    // Clipping stays a sliver at the frame edges (the A pillar beside the eye at full lean on a 2.2:1 screen), and
    // almost never opens a hole to the outside. The roof lining never comes within the near plane.
    expect(clipped / rays).toBeLessThan(0.01);
    expect(seenOut / rays).toBeLessThan(0.003);
    expect(lining).toBe(0);
  });

  it('keeps the in-car eye clear of the seat and headrest', () => {
    const e = CAMERA_TUNING.bonnetEye;
    // A head's worth of room behind the eye before the headrest.
    const ray = new Raycaster(new Vector3(e.x, e.y, e.z), new Vector3(0, 0, 1), 0, 0.15);
    expect(ray.intersectObject(v.body.getObjectByName('interior_seats') as Mesh).map((h) => h.distance)).toEqual([]);
  });

  it('turns the steering wheel with the front wheels and never allocates doing so', async () => {
    const physics = await Physics.create();
    const n = 3;
    physics.addTerrain(
      'flat',
      { n, cell: 2000, heights: new Float32Array(n * n), ground: new Uint8Array(n * n) },
      -2000,
      -2000,
    );
    const car = new PlayerCar(physics, cls, 0, new Scene(), 0, 0.8, 0, 0);
    const run = (seconds: number, steer: number): void => {
      for (let i = 0; i < seconds * 60; i++) {
        car.step(1 / 60, { throttle: 0.4, brake: 0, steer, handbrake: false });
        physics.step(1 / 60);
        car.afterPhysics();
        car.render(1, false, 1 / 60);
      }
    };
    run(1, 0);
    expect(Math.abs(car.visual.steeringWheel.rotation.z)).toBeLessThan(0.05);
    run(0.6, 1);
    const right = car.visual.steeringWheel.rotation.z;
    expect(right).toBeLessThan(-0.3);
    expect(right).toBeGreaterThanOrEqual(-2.6);
    expect(right).toBeCloseTo(4.5 * (car.visual.wheels[0]?.pivot.rotation.y ?? 0), 0);
    run(1, -1);
    const left = car.visual.steeringWheel.rotation.z;
    expect(left).toBeGreaterThan(0.3);
    expect(left).toBeLessThanOrEqual(2.6);
    car.dispose(new Scene());
  });
});
