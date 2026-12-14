import { Group, MeshBasicMaterial } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import { ARREST } from '../../src/content/arrest';
import type { NavWorld, WalkPath } from '../../src/engine/nav/NavWorld';
import { Physics } from '../../src/engine/physics/Physics';
import { fineFor, liveStop, newStop, stepStop, type StopInput } from '../../src/game/features/policeStop';
import { PoliceSystem, type Suspect } from '../../src/game/systems/Police';

const DT = 1 / 60;
const still: StopInput = { officerDistance: 2, armed: false, speed: 0, inCar: false, quiet: false };

function run(input: StopInput, seconds: number, s = newStop()): ReturnType<typeof newStop> {
  for (let t = 0; t < seconds; t += DT) stepStop(s, DT, input, ARREST);
  return s;
}

describe('stop rules (G15)', () => {
  it('is not called while no seeing officer is in range', () => {
    expect(run({ ...still, officerDistance: ARREST.offerRange + 1 }, 5).phase).toBe('none');
    expect(run({ ...still, officerDistance: Infinity }, 5).phase).toBe('none');
  });

  it('ends with a fine only after holding still within reach for the whole hold time', () => {
    const s = run(still, ARREST.holdSeconds - 0.1);
    expect(s.phase).toBe('offered');
    // One step of walking breaks the wait: the clock starts again.
    stepStop(s, DT, { ...still, speed: 1.5 }, ARREST);
    expect(s.waited).toBe(0);
    run(still, ARREST.holdSeconds - 0.1, s);
    expect(s.phase).toBe('offered');
    run(still, 0.2, s);
    expect(s.phase).toBe('complied');
  });

  it('does not count waiting out of reach, and a car needs to stand still too', () => {
    expect(run({ ...still, officerDistance: ARREST.reachFoot + 0.5 }, 10).phase).toBe('offered');
    expect(run({ ...still, inCar: true, officerDistance: ARREST.reachCar - 0.2, speed: 2 }, 10).phase).toBe('offered');
    expect(run({ ...still, inCar: true, officerDistance: ARREST.reachCar - 0.2 }, 3).phase).toBe('complied');
  });

  it('is refused at once by a raised gun and after running for the flee time', () => {
    const s = run(still, 0.5);
    stepStop(s, DT, { ...still, armed: true }, ARREST);
    expect(s.phase).toBe('refused');
    const running = { ...still, officerDistance: 10, speed: 4.2 };
    expect(run(running, ARREST.fleeSeconds - 0.2).phase).toBe('offered');
    expect(run(running, ARREST.fleeSeconds + 0.1).phase).toBe('refused');
  });

  it('cannot be kept open forever by walking off slowly: it is refused after the ignore time', () => {
    const strolling = { ...still, officerDistance: 10, speed: 1.5 };
    expect(run(strolling, ARREST.ignoreSeconds - 0.2).phase).toBe('offered');
    expect(run(strolling, ARREST.ignoreSeconds + 0.1).phase).toBe('refused');
  });

  it('stands still inside a quiet zone: nothing is called or counted there', () => {
    expect(run({ ...still, quiet: true }, 10).phase).toBe('none');
    const s = run(still, 0.5);
    run({ ...still, speed: 6, quiet: true }, 20, s);
    expect(s.phase).toBe('offered');
    expect(s.fled).toBe(0);
  });

  it('fines 5 % of the cash between 1,000 and 25,000 IQD, never more than the player has', () => {
    expect(fineFor(100_000, ARREST)).toBe(5_000);
    expect(fineFor(4_000, ARREST)).toBe(1_000);
    expect(fineFor(2_000_000, ARREST)).toBe(25_000);
    expect(fineFor(600, ARREST)).toBe(600);
    expect(fineFor(0, ARREST)).toBe(0);
    expect(fineFor(-50, ARREST)).toBe(0);
  });
});

describe('police calling a stop', () => {
  afterEach(() => {
    liveStop.enabled = false;
    liveStop.inCar = false;
    liveStop.quiet = false;
    liveStop.phase = 'none';
  });

  async function setup(): Promise<{ physics: Physics; police: PoliceSystem }> {
    const physics = await Physics.create();
    physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(300, 0.5, 300).setTranslation(0, -0.5, 0));
    physics.step(DT);
    const walk: WalkPath = {
      id: 1,
      chunk: 'test',
      points: new Float32Array([55, 0, 0, 65, 0, 0]),
      lengths: new Float32Array([0, 10]),
      length: 10,
      density: 1,
      kind: 0,
    };
    const nav = { walkList: () => [walk] } as unknown as NavWorld;
    return { physics, police: new PoliceSystem(physics, nav, new Group(), new MeshBasicMaterial()) };
  }

  const suspect: Suspect = { x: 0, y: 0, z: 0, speed: 0, down: false, sanctuary: false };

  it('walks up without firing, then stands down once the player waited', async () => {
    const { physics, police } = await setup();
    liveStop.enabled = true;
    let shots = 0;
    let seenAfter = true;
    for (let t = 0; t < 40 && liveStop.phase !== 'complied'; t += DT) {
      police.update(DT, 1, suspect, () => shots++);
      physics.step(DT);
    }
    expect(shots).toBe(0);
    expect(liveStop.phase).toBe('complied');
    for (let t = 0; t < 1; t += DT) {
      seenAfter = police.update(DT, 1, suspect, () => shots++);
      physics.step(DT);
    }
    expect(seenAfter).toBe(false);
    expect(shots).toBe(0);
    expect(police.takeEscalation()).toBe(0);
  }, 30_000);

  it('asks for level two and opens fire when the player raises a gun', async () => {
    const { physics, police } = await setup();
    liveStop.enabled = true;
    for (let t = 0; t < 40 && liveStop.phase === 'none'; t += DT) {
      police.update(DT, 1, suspect, () => undefined);
      physics.step(DT);
    }
    expect(liveStop.phase).toBe('offered');
    let shots = 0;
    for (let t = 0; t < 15; t += DT) {
      police.update(DT, 1, { ...suspect, armed: true }, () => shots++);
      physics.step(DT);
    }
    expect(liveStop.phase).toBe('refused');
    expect(police.takeEscalation()).toBe(ARREST.refusedLevel);
    expect(police.takeEscalation()).toBe(0);
    expect(shots).toBeGreaterThan(0);
  }, 30_000);

  it('keeps the old firefight when the stop module is absent', async () => {
    const { physics, police } = await setup();
    let shots = 0;
    for (let t = 0; t < 20; t += DT) {
      police.update(DT, 1, suspect, () => shots++);
      physics.step(DT);
    }
    expect(shots).toBeGreaterThan(0);
    expect(liveStop.phase).toBe('none');
  }, 30_000);
});
