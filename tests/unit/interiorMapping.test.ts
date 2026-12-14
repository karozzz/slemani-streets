import { describe, expect, it } from 'vitest';
import { facadeRay, roomRayHit } from '../../src/game/world/interiorMapping';

const room = { width: 4, height: 3, depth: 3.5 };

describe('facadeRay', () => {
  it('points inwards for a camera in front of the wall and follows the tangent sign', () => {
    // Wall facing +z: normal (0, 1) in xz, tangent (-nz, nx) = (-1, 0).
    const tangent = { x: -1, z: 0 };
    const normal = { x: 0, z: 1 };
    const ray = facadeRay({ x: 0.2, y: -0.1, z: -0.97 }, tangent, normal);
    expect(ray.inward).toBeCloseTo(0.97);
    expect(ray.u).toBeCloseTo(-0.2);
    expect(ray.v).toBeCloseTo(-0.1);
  });
});

describe('roomRayHit', () => {
  it('hits the back wall for a head-on ray', () => {
    const hit = roomRayHit(0, 1.5, { u: 0, v: 0, inward: 1 }, room);
    expect(hit.wall).toBe('back');
    expect(hit.t).toBeCloseTo(3.5, 3);
    expect(hit.z).toBeCloseTo(3.5, 3);
  });

  it('hits the side wall a ray leans towards, with the correct parallax', () => {
    const dir = { u: 0.6, v: 0, inward: 0.8 };
    const hit = roomRayHit(0, 1.5, dir, room);
    expect(hit.wall).toBe('right');
    expect(hit.x).toBeCloseTo(2, 3);
    expect(hit.z).toBeCloseTo((2 / 0.6) * 0.8, 2);
    expect(roomRayHit(0, 1.5, { ...dir, u: -0.6 }, room).wall).toBe('left');
    // Moving the entry point sideways changes where the same direction lands: parallax.
    expect(roomRayHit(1, 1.5, dir, room).z).toBeLessThan(hit.z);
  });

  it('hits the floor for a ray looking down and the ceiling for one looking up', () => {
    const down = roomRayHit(0, 1, { u: 0, v: -0.6, inward: 0.8 }, room);
    expect(down.wall).toBe('floor');
    expect(down.y).toBeCloseTo(0, 3);
    expect(down.z).toBeCloseTo((1 / 0.6) * 0.8, 2);
    expect(roomRayHit(0, 1, { u: 0, v: 0.6, inward: 0.8 }, room).wall).toBe('ceiling');
  });

  it('stays inside the box for grazing rays', () => {
    const hit = roomRayHit(1.9, 2.9, { u: 0.9999, v: 0.0001, inward: 0.0001 }, room);
    expect(hit.x).toBeLessThanOrEqual(2 + 1e-6);
    expect(hit.z).toBeGreaterThanOrEqual(0);
  });
});
