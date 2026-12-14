import { describe, expect, it } from 'vitest';
import { Group } from 'three/webgpu';
import { PLAYER_BALANCE } from '../../src/content/combat';
import { OnFootPlayer, type FootIntent } from '../../src/game/player/OnFootPlayer';
import { CharacterBody } from '../../src/engine/physics/CharacterBody';
import { Physics } from '../../src/engine/physics/Physics';

async function flatWorld(): Promise<Physics> {
  const physics = await Physics.create();
  const n = 3;
  physics.addTerrain(
    'flat',
    { n, cell: 50, heights: new Float32Array(n * n).fill(10), ground: new Uint8Array(n * n) },
    -50,
    -50,
  );
  return physics;
}

function run(physics: Physics, c: CharacterBody, seconds: number, vx: number, vz: number, jump = false): number {
  let maxY = c.feet.y;
  for (let i = 0; i < seconds * 60; i++) {
    c.move(1 / 60, vx, vz, jump && i === 0, 5);
    physics.step(1 / 60);
    maxY = Math.max(maxY, c.feet.y);
  }
  return maxY;
}

describe('character controller (on foot)', () => {
  it('lands on the ground and walks at the requested speed', async () => {
    const physics = await flatWorld();
    const c = new CharacterBody(physics, 0, 12, 0);
    run(physics, c, 1.5, 0, 0);
    expect(c.grounded).toBe(true);
    expect(c.feet.y).toBeCloseTo(10, 1);
    run(physics, c, 2, 4, 0);
    expect(c.feet.x).toBeGreaterThan(7.5);
    expect(c.feet.x).toBeLessThan(8.5);
    expect(c.feet.y).toBeCloseTo(10, 1);
  });

  it('is stopped by a wall and climbs a curb', async () => {
    const physics = await flatWorld();
    const R = physics.rapier;
    physics.world.createCollider(R.ColliderDesc.cuboid(0.5, 3, 5).setTranslation(5, 13, 0));
    physics.world.createCollider(R.ColliderDesc.cuboid(5, 0.075, 5).setTranslation(-10, 10.075, 0));
    const c = new CharacterBody(physics, 0, 10.5, 0);
    run(physics, c, 1, 0, 0);
    run(physics, c, 3, 4, 0);
    expect(c.feet.x).toBeLessThan(4.6);
    const back = new CharacterBody(physics, 0, 10.5, 3);
    run(physics, back, 1, 0, 0);
    run(physics, back, 2, -4, 0);
    expect(back.feet.x).toBeLessThan(-5);
    expect(back.feet.y).toBeCloseTo(10.15, 1);
  });

  it('jumps and comes back down', async () => {
    const physics = await flatWorld();
    const c = new CharacterBody(physics, 0, 10.5, 0);
    run(physics, c, 1, 0, 0);
    const top = run(physics, c, 1.5, 0, 0, true);
    expect(top).toBeGreaterThan(10.5);
    expect(c.grounded).toBe(true);
    expect(c.feet.y).toBeCloseTo(10, 1);
  });
});

describe('jump forgiveness (coyote time and buffer)', () => {
  const DT = 1 / 60;
  type Rig = { physics: Physics; foot: OnFootPlayer };

  async function rig(withLedge: boolean, x: number, y: number): Promise<Rig> {
    const physics = await flatWorld();
    if (withLedge) physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(5, 1, 5).setTranslation(-5, 11, 0));
    const foot = new OnFootPlayer(physics, new Group());
    foot.setActive(true, x, y, 0, 0);
    for (let i = 0; i < 60; i++) tick({ physics, foot }, 0, false);
    return { physics, foot };
  }

  function tick(p: Rig, forward: number, jump: boolean): void {
    p.foot.step(DT, { forward, right: 0, sprint: false, jump }, Math.PI / 2, false, false);
    p.physics.step(DT);
    p.foot.afterPhysics();
  }

  async function offEdge(): Promise<Rig> {
    const p = await rig(true, -8, 12.5);
    expect(p.foot.character.grounded).toBe(true);
    let guard = 0;
    while (p.foot.character.grounded && guard++ < 300) tick(p, 1, false);
    expect(p.foot.character.grounded).toBe(false);
    return p;
  }

  it('still jumps 0.08 s after walking off an edge', async () => {
    const p = await offEdge();
    for (let i = 0; i < 5; i++) tick(p, 1, false);
    tick(p, 1, true);
    expect(p.foot.character.verticalSpeed).toBeGreaterThan(0);
  });

  it('does not jump once the coyote window has passed', async () => {
    const p = await offEdge();
    for (let i = 0; i < 12; i++) tick(p, 1, false);
    tick(p, 1, true);
    expect(p.foot.character.verticalSpeed).toBeLessThan(0);
  });

  it('jumps again on landing when pressed 0.1 s before touchdown', async () => {
    const p = await rig(false, 0, 10.5);
    const before = p.foot.landings;
    tick(p, 0, true);
    let guard = 0;
    while (p.foot.character.verticalSpeed > 0 && guard++ < 200) tick(p, 0, false);
    while (p.foot.character.feet.y > 10.5 && guard++ < 200) tick(p, 0, false);
    tick(p, 0, true);
    while (!p.foot.character.grounded && guard++ < 200) tick(p, 0, false);
    expect(p.foot.landings).toBe(before + 1);
    tick(p, 0, false);
    expect(p.foot.character.verticalSpeed).toBeGreaterThan(0);
  });
});

describe('on-foot player pace and facing', () => {
  const SPRINT: FootIntent = { forward: 1, right: 0, sprint: true, jump: false };

  async function player(): Promise<{ physics: Physics; foot: OnFootPlayer }> {
    const physics = await flatWorld();
    const foot = new OnFootPlayer(physics, new Group());
    foot.setActive(true, 0, 10.5, 0, 0);
    for (let i = 0; i < 60; i++) {
      foot.step(1 / 60, { ...SPRINT, forward: 0, sprint: false }, 0, false, false);
      physics.step(1 / 60);
      foot.afterPhysics();
    }
    return { physics, foot };
  }

  function sprint(p: { physics: Physics; foot: OnFootPlayer }, faceCamera: boolean, aimSlow: boolean): number {
    for (let i = 0; i < 90; i++) {
      p.foot.step(1 / 60, SPRINT, 0, faceCamera, aimSlow);
      p.physics.step(1 / 60);
      p.foot.afterPhysics();
    }
    return p.foot.horizontalSpeed;
  }

  it('sprints at full speed in first person (facing the camera without aim-slow)', async () => {
    expect(sprint(await player(), true, false)).toBeGreaterThanOrEqual(6);
  });

  it('is slowed only while the aim button is held', async () => {
    expect(sprint(await player(), true, true)).toBeCloseTo(PLAYER_BALANCE.aimWalkSpeed, 5);
  });

  it('turns to face the camera at a bounded rate instead of snapping', async () => {
    const p = await player();
    p.foot.step(1 / 60, { ...SPRINT, forward: 0 }, Math.PI, true, false);
    expect(p.foot.yaw).toBeGreaterThan(0);
    expect(p.foot.yaw).toBeLessThan(0.5);
    for (let i = 0; i < 20; i++) p.foot.step(1 / 60, { ...SPRINT, forward: 0 }, Math.PI, true, false);
    expect(Math.abs(Math.abs(p.foot.yaw) - Math.PI)).toBeLessThan(0.01);
  });

  it('stops drawing the parked body after a few warm-up frames and shows it again on foot', async () => {
    const physics = await flatWorld();
    const root = new Group();
    const foot = new OnFootPlayer(physics, root);
    const body = root.getObjectByName('player');
    expect(body).toBeDefined();
    for (let i = 0; i < 10; i++) foot.render(1 / 60, 'pistol', 'none');
    expect(body?.visible).toBe(false);
    expect(root.children.filter((c) => c !== body).every((c) => !c.visible)).toBe(true);
    foot.setActive(true, 0, 10.5, 0, 0);
    foot.interpolate(1);
    foot.render(1 / 60, 'pistol', 'none');
    expect(body?.visible).toBe(true);
  });

  it('draws the body yaw interpolated between fixed steps (no stepping at high refresh rates)', async () => {
    const p = await player();
    const before = p.foot.yaw;
    p.foot.step(1 / 60, { ...SPRINT, forward: 0 }, Math.PI, true, false);
    const after = p.foot.yaw;
    p.foot.interpolate(0);
    expect(p.foot.renderedYaw).toBeCloseTo(before, 9);
    p.foot.interpolate(0.5);
    expect(p.foot.renderedYaw).toBeCloseTo((before + after) / 2, 9);
    p.foot.interpolate(1);
    expect(p.foot.renderedYaw).toBeCloseTo(after, 9);
  });
});

describe('on-foot jump state across crouch, cars and knockouts', () => {
  const DT = 1 / 60;
  const IDLE: FootIntent = { forward: 0, right: 0, sprint: false, jump: false };
  type P = { physics: Physics; foot: OnFootPlayer };

  async function standing(): Promise<P> {
    const physics = await flatWorld();
    const foot = new OnFootPlayer(physics, new Group());
    foot.setActive(true, 0, 10.5, 0, 0);
    const p = { physics, foot };
    for (let i = 0; i < 60; i++) tick(p, false);
    return p;
  }

  function tick(p: P, jump: boolean): void {
    p.foot.step(DT, { ...IDLE, jump }, 0, false, false);
    p.physics.step(DT);
    p.foot.afterPhysics();
  }

  function jumpsWithin(p: P, steps: number): boolean {
    for (let i = 0; i < steps; i++) {
      if (p.foot.character.verticalSpeed > 0) return true;
      tick(p, false);
    }
    return p.foot.character.verticalSpeed > 0;
  }

  it('the first jump press after leaving a car that was entered crouched is not swallowed', async () => {
    const p = await standing();
    p.foot.crouched = true;
    tick(p, false);
    p.foot.setActive(false);
    p.foot.crouched = false;
    p.foot.setActive(true, 0, 10.02, 0, 0);
    tick(p, true);
    expect(jumpsWithin(p, 5)).toBe(true);
  });

  it('a jump press while knocked out neither stands up from a crouch nor jumps', async () => {
    const p = await standing();
    p.foot.crouched = true;
    p.foot.downTime = 0;
    tick(p, true);
    expect(p.foot.crouched).toBe(true);
    expect(jumpsWithin(p, 10)).toBe(false);
  });

  it('a jump buffered just before a knockout in the air does not fire on landing', async () => {
    const p = await standing();
    tick(p, true);
    let guard = 0;
    while (p.foot.character.verticalSpeed > -2 && guard++ < 200) tick(p, false);
    tick(p, true);
    p.foot.downTime = 0;
    while (!p.foot.character.grounded && guard++ < 400) tick(p, false);
    expect(p.foot.character.grounded).toBe(true);
    expect(jumpsWithin(p, 10)).toBe(false);
  });
});

describe('crouching shrinks the capsule', () => {
  const DT = 1 / 60;
  const WALK: FootIntent = { forward: 1, right: 0, sprint: false, jump: false };
  const IDLE: FootIntent = { forward: 0, right: 0, sprint: false, jump: false };

  /** A slab 1.4 m above the ground (ground is y = 10) spanning x in [3, 12]. */
  async function slabWorld(): Promise<{ physics: Physics; foot: OnFootPlayer }> {
    const physics = await flatWorld();
    physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(4.5, 0.5, 4).setTranslation(7.5, 11.9, 0));
    const foot = new OnFootPlayer(physics, new Group());
    foot.setActive(true, 0, 10.5, 0, 0);
    for (let i = 0; i < 60; i++) tick(physics, foot, IDLE);
    return { physics, foot };
  }

  /** Camera yaw pi/2 makes "forward" run along +x. */
  function tick(physics: Physics, foot: OnFootPlayer, intent: FootIntent): void {
    foot.step(DT, intent, Math.PI * 1.5, false, false);
    physics.step(DT);
    foot.afterPhysics();
  }

  function walk(physics: Physics, foot: OnFootPlayer, seconds: number): void {
    for (let i = 0; i < seconds * 60; i++) tick(physics, foot, WALK);
  }

  it('keeps the feet where they are when the height changes', async () => {
    const physics = await flatWorld();
    const c = new CharacterBody(physics, 0, 10.5, 0);
    run(physics, c, 1, 0, 0);
    const y = c.feet.y;
    c.setHeight(1.15);
    expect(c.feet.y).toBe(y);
    run(physics, c, 0.5, 0, 0);
    expect(c.feet.y).toBeCloseTo(y, 2);
    expect(c.canStand(1.75)).toBe(true);
    c.setHeight(1.75);
    run(physics, c, 0.5, 0, 0);
    expect(c.feet.y).toBeCloseTo(y, 2);
  });

  it('a standing player is stopped by the low slab, a crouched one walks under it', async () => {
    const standing = await slabWorld();
    walk(standing.physics, standing.foot, 3);
    expect(standing.foot.character.feet.x).toBeLessThan(3);

    const crouched = await slabWorld();
    crouched.foot.crouched = true;
    walk(crouched.physics, crouched.foot, 4);
    expect(crouched.foot.character.feet.x).toBeGreaterThan(6);
    expect(crouched.foot.character.feet.y).toBeCloseTo(10, 1);
  });

  it('refuses to stand up under the slab and stands once clear of it', async () => {
    const { physics, foot } = await slabWorld();
    foot.crouched = true;
    walk(physics, foot, 4);
    expect(foot.character.feet.x).toBeGreaterThan(6);
    foot.crouched = false;
    tick(physics, foot, IDLE);
    expect(foot.crouched).toBe(true);
    expect(foot.standBlocked).toBe(true);
    tick(physics, foot, { ...IDLE, jump: true });
    expect(foot.crouched).toBe(true);
    walk(physics, foot, 5);
    expect(foot.character.feet.x).toBeGreaterThan(13);
    foot.crouched = false;
    tick(physics, foot, IDLE);
    expect(foot.crouched).toBe(false);
    expect(foot.standBlocked).toBe(false);
    expect(foot.character.canStand(1.75)).toBe(true);
  });

  it('setActive and teleports restore the standing capsule', async () => {
    const { physics, foot } = await slabWorld();
    foot.crouched = true;
    walk(physics, foot, 4);
    foot.setActive(true, 0, 10.5, 0, 0);
    foot.crouched = false;
    for (let i = 0; i < 60; i++) tick(physics, foot, IDLE);
    expect(foot.character.feet.y).toBeCloseTo(10, 1);
    walk(physics, foot, 3);
    expect(foot.character.feet.x).toBeLessThan(3);
  });

  it('leaves other characters on their default shape', async () => {
    const physics = await flatWorld();
    const cop = new CharacterBody(physics, 0, 10.5, 0);
    run(physics, cop, 1, 0, 0);
    expect(cop.feet.y).toBeCloseTo(10, 1);
    expect(cop.collider.halfHeight()).toBeCloseTo(0.875 - 0.3, 5);
  });
});
