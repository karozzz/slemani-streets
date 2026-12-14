import { describe, expect, it } from 'vitest';
import { Group, Light, Mesh, MeshBasicMaterial } from 'three/webgpu';
import { LANDMARKS } from '../../src/content/landmarks';
import { STREET_EVENT_TUNING } from '../../src/content/streetEvents';
import { FOOD_TUNING } from '../../src/content/food';
import { insideZone, landmarkZones, quietZones } from '../../src/game/combat/noWeaponZones';
import {
  ERBIL_INTERIORS,
  INTERIORS,
  interiorOpen,
  INTERIOR_OPENS_AT,
  MUSEUM_HOURS,
  SHOP_HOURS,
  INTERIOR_DEFS,
  INTERIOR_TUNING,
  InteriorSchema,
  type Interior,
  type InteriorKind,
} from '../../src/content/interiors';
import { makeProjection } from '../../src/engine/geo/projection';
import { Physics } from '../../src/engine/physics/Physics';
import { createInteriorMesh } from '../../src/game/factories/createInteriorMesh';
import { Interiors } from '../../src/game/world/Interiors';
import { MODULES_OFF } from '../../src/content/cityModules';
import { STORY_AVAILABLE } from '../../src/content/story';

const projection = makeProjection({ lat: 35.5569, lon: 45.4431 });
const GROUND = 120;
const DEPTH = INTERIOR_TUNING.depthBelowGround;
const DEG = Math.PI / 180;

function teahouseAt(id: string, heading: number, lat: number, lon: number): Interior {
  const base = INTERIOR_DEFS.find((d) => d.kind === 'teahouse');
  if (!base) throw new Error('no teahouse in content');
  return { ...base, id, nameKey: `interior.${id}`, door: { lat, lon, heading } };
}

async function setup(
  defs: readonly Interior[] = INTERIOR_DEFS,
  ground: (x: number, z: number) => number | null = () => GROUND,
) {
  const physics = await Physics.create();
  const root = new Group();
  const interiors = new Interiors(root, physics, projection, ground, defs);
  return { physics, root, interiors };
}

function forward(yaw: number): { x: number; z: number } {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

describe('interior content', () => {
  it('ships five valid interiors covering every kind', () => {
    expect(INTERIOR_DEFS).toHaveLength(5);
    const kinds = new Set<InteriorKind>(INTERIOR_DEFS.map((d) => d.kind));
    expect(kinds.size).toBe(5);
    expect(new Set(INTERIOR_DEFS.map((d) => d.id)).size).toBe(5);
    for (const d of INTERIOR_DEFS) {
      expect(d.nameKey).toBe(`interior.${d.id}`);
      expect(d.spots.length).toBeGreaterThan(0);
    }
  });

  it('rejects a wrong name key and spots outside the room', () => {
    const base = INTERIOR_DEFS[0];
    if (!base) throw new Error('empty content');
    expect(InteriorSchema.safeParse({ ...base, nameKey: 'interior.other' }).success).toBe(false);
    expect(InteriorSchema.safeParse({ ...base, spots: [{ name: 'owner', x: 99, z: 0 }] }).success).toBe(false);
    expect(InteriorSchema.safeParse({ ...base, id: 'Bad Id' }).success).toBe(false);
    expect(
      InteriorSchema.safeParse({
        ...base,
        spots: [
          { name: 'owner', x: 0, z: 0 },
          { name: 'owner', x: 1, z: 1 },
        ],
      }).success,
    ).toBe(false);
  });
});

describe('createInteriorMesh', () => {
  it('builds a light-free, shadow-free, few-draw-call room for every kind', () => {
    for (const def of INTERIOR_DEFS) {
      const { group, colliders } = createInteriorMesh(def);
      let meshes = 0;
      group.traverse((o) => {
        expect(o instanceof Light).toBe(false);
        if (o instanceof Mesh) {
          meshes++;
          expect(o.castShadow).toBe(false);
          expect(o.receiveShadow).toBe(false);
        }
      });
      expect(meshes).toBeLessThanOrEqual(2);
      expect(colliders.length).toBeGreaterThan(8);
      for (const c of colliders) {
        expect(c.hx).toBeGreaterThan(0);
        expect(c.hy).toBeGreaterThan(0);
        expect(c.hz).toBeGreaterThan(0);
      }
    }
  });

  it('leaves the door gap open and keeps furniture off the named spots', () => {
    for (const def of INTERIOR_DEFS) {
      const { colliders } = createInteriorMesh(def);
      const { w, d, h } = def.size;
      const gapHalf = INTERIOR_TUNING.gapWidth / 2;
      const gapTop = INTERIOR_TUNING.gapHeight;
      const covers = (c: (typeof colliders)[number], x: number, y: number, z: number): boolean =>
        Math.abs(x - c.x) < c.hx && Math.abs(y - c.y) < c.hy && Math.abs(z - c.z) < c.hz;
      // A person-height column through the gap (x = 0, z across the front wall) is free.
      for (let y = 0.1; y < gapTop; y += 0.3) {
        for (const x of [-gapHalf + 0.1, 0, gapHalf - 0.1]) {
          for (const z of [d / 2 + 0.05, d / 2 + 0.15]) {
            expect(colliders.some((c) => covers(c, x, y, z))).toBe(false);
          }
        }
      }
      // The wall beside the gap is solid.
      expect(colliders.some((c) => covers(c, gapHalf + 0.3, 1, d / 2 + 0.1))).toBe(true);
      // The floor and ceiling are solid across the whole room.
      expect(colliders.some((c) => covers(c, w / 2 - 0.2, -0.1, d / 2 - 0.2))).toBe(true);
      expect(colliders.some((c) => covers(c, 0, h + 0.1, 0))).toBe(true);
      // Spots stand on open floor, and so does the spot a player arrives at.
      for (const s of def.spots) {
        for (const y of [0.3, 0.9, 1.5]) expect(colliders.some((c) => covers(c, s.x, y, s.z))).toBe(false);
      }
      for (const y of [0.3, 0.9, 1.5]) {
        expect(colliders.some((c) => covers(c, 0, y, d / 2 - INTERIOR_TUNING.enterInset))).toBe(false);
      }
    }
  });
});

describe('Interiors placement', () => {
  it('waits for ground before placing doors or rooms', async () => {
    let loaded = false;
    const { interiors, root } = await setup(INTERIOR_DEFS, () => (loaded ? GROUND : null));
    const def = INTERIOR_DEFS[0];
    if (!def) throw new Error('empty content');
    const p = projection.toLocal(def.door.lat, def.door.lon);
    interiors.update(0.016, p.x, GROUND, p.z);
    expect(interiors.doorPosition(def.id)).toBeNull();
    expect(interiors.enterPose(def.id)).toBeNull();
    expect(interiors.exitPose(def.id)).toBeNull();
    expect(interiors.spot(def.id, 'owner')).toBeNull();
    expect(interiors.doorNear(p.x, GROUND, p.z)).toBeNull();
    expect(root.children).toHaveLength(0);

    loaded = true;
    interiors.update(0.016, p.x, GROUND, p.z);
    expect(interiors.doorPosition(def.id)).toEqual({ x: p.x, y: GROUND, z: p.z });
    expect(interiors.enterPose(def.id)).not.toBeNull();
    expect(root.children.length).toBeGreaterThan(1);
  });

  it('moves a door placed on a greybox stand-in when the real ground arrives', async () => {
    let ground = GROUND;
    const { interiors } = await setup(INTERIOR_DEFS, () => ground);
    const def = INTERIOR_DEFS[0];
    if (!def) throw new Error('empty content');
    const p = projection.toLocal(def.door.lat, def.door.lon);
    interiors.update(0.016, p.x, GROUND, p.z);
    expect(interiors.doorPosition(def.id)?.y).toBe(GROUND);
    ground = GROUND + 6;
    for (let i = 0; i < 70; i++) interiors.update(0.016, p.x, ground, p.z);
    expect(interiors.doorPosition(def.id)?.y).toBe(GROUND + 6);
    expect(interiors.doorNear(p.x, GROUND + 6, p.z)).not.toBeNull();
    expect(interiors.enterPose(def.id)).not.toBeNull();
  });

  it('puts the exit door directly below the street door for any heading', async () => {
    for (const heading of [0, 45, 90, 200, 270, 315]) {
      const def = teahouseAt('t_head', heading, 35.556, 45.4422);
      const { interiors, physics } = await setup([def]);
      const door = projection.toLocal(def.door.lat, def.door.lon);
      interiors.update(0.016, door.x, GROUND, door.z);
      const enter = interiors.enterPose('t_head');
      const exit = interiors.exitPose('t_head');
      expect(enter).not.toBeNull();
      expect(exit).not.toBeNull();
      if (!enter || !exit) return;

      const h = heading * DEG;
      const out = { x: Math.sin(h), z: -Math.cos(h) };
      // Entering: inside the room, below the door, facing away from the street.
      expect(enter.y).toBeCloseTo(GROUND - DEPTH, 6);
      expect(enter.x).toBeCloseTo(door.x - out.x * INTERIOR_TUNING.enterInset, 6);
      expect(enter.z).toBeCloseTo(door.z - out.z * INTERIOR_TUNING.enterInset, 6);
      const fIn = forward(enter.yaw);
      expect(fIn.x).toBeCloseTo(-out.x, 6);
      expect(fIn.z).toBeCloseTo(-out.z, 6);
      // Leaving: outside on the street, facing the heading.
      expect(exit.y).toBeCloseTo(GROUND, 6);
      expect(exit.x).toBeCloseTo(door.x + out.x * INTERIOR_TUNING.exitOutset, 6);
      expect(exit.z).toBeCloseTo(door.z + out.z * INTERIOR_TUNING.exitOutset, 6);
      const fOut = forward(exit.yaw);
      expect(fOut.x).toBeCloseTo(out.x, 6);
      expect(fOut.z).toBeCloseTo(out.z, 6);

      expect(interiors.inside(enter.x, enter.y + 1, enter.z)).toBe('t_head');
      expect(interiors.inside(exit.x, exit.y + 1, exit.z)).toBeNull();
      physics.world.free();
    }
  });
});

describe('Interiors queries', () => {
  it('reports which room contains a point', async () => {
    const { interiors } = await setup();
    const def = INTERIOR_DEFS[2];
    if (!def) throw new Error('missing interior');
    const door = projection.toLocal(def.door.lat, def.door.lon);
    interiors.update(0.016, door.x, GROUND, door.z);
    const enter = interiors.enterPose(def.id);
    if (!enter) throw new Error('room not built');
    const floor = GROUND - DEPTH;
    expect(interiors.inside(enter.x, floor + 1, enter.z)).toBe(def.id);
    expect(interiors.inside(enter.x, floor - 0.5, enter.z)).toBeNull();
    expect(interiors.inside(enter.x, floor + def.size.h + 0.5, enter.z)).toBeNull();
    // Street level straight above the room is not inside it.
    expect(interiors.inside(enter.x, GROUND + 1, enter.z)).toBeNull();
    // Just outside a side wall at floor height.
    const out = { x: Math.sin(def.door.heading * DEG), z: -Math.cos(def.door.heading * DEG) };
    expect(
      interiors.inside(door.x - out.x * (def.size.d + 1), floor + 1, door.z - out.z * (def.size.d + 1)),
    ).toBeNull();
  });

  it('maps room-local spots into the world for any heading', async () => {
    for (const heading of [0, 90, 215]) {
      const def = teahouseAt('t_spot', heading, 35.556, 45.4422);
      const { interiors } = await setup([def]);
      const door = projection.toLocal(def.door.lat, def.door.lon);
      interiors.update(0.016, door.x, GROUND, door.z);
      const h = heading * DEG;
      // Local +Z is the outward vector, local +X is (-cos h, -sin h) (right-hand frame seen from inside, facing -Z).
      const out = { x: Math.sin(h), z: -Math.cos(h) };
      const xAxis = { x: -Math.cos(h), z: -Math.sin(h) };
      for (const s of def.spots) {
        const p = interiors.spot('t_spot', s.name);
        expect(p).not.toBeNull();
        if (!p) return;
        const dz = s.z - def.size.d / 2;
        expect(p.x).toBeCloseTo(door.x + xAxis.x * s.x + out.x * dz, 6);
        expect(p.z).toBeCloseTo(door.z + xAxis.z * s.x + out.z * dz, 6);
        expect(p.y).toBeCloseTo(GROUND - DEPTH, 6);
        expect(interiors.inside(p.x, p.y + 1, p.z)).toBe('t_spot');
      }
      expect(interiors.spot('t_spot', 'bed')).toBeNull();
      expect(interiors.spot('nope', 'owner')).toBeNull();
    }
  });

  it('finds the street door and the exit by position', async () => {
    const { interiors } = await setup();
    const def = INTERIOR_DEFS[1];
    if (!def) throw new Error('missing interior');
    const door = projection.toLocal(def.door.lat, def.door.lon);
    interiors.update(0.016, door.x, GROUND, door.z);
    expect(interiors.doorNear(door.x + 1, GROUND + 1, door.z)).toEqual({ id: def.id, kind: 'enter' });
    expect(interiors.doorNear(door.x + 30, GROUND, door.z)).toBeNull();
    expect(interiors.doorNear(door.x + 3, GROUND, door.z)).toBeNull();
    expect(interiors.doorNear(door.x + 3, GROUND, door.z, 4)).toEqual({ id: def.id, kind: 'enter' });
    const enter = interiors.enterPose(def.id);
    if (!enter) throw new Error('room not built');
    expect(interiors.doorNear(enter.x, enter.y + 1, enter.z)).toEqual({ id: def.id, kind: 'exit' });
    // A point midway up the 40 m shaft is neither.
    expect(interiors.doorNear(door.x, GROUND - DEPTH / 2, door.z)).toBeNull();
  });
});

describe('Interiors physics and streaming', () => {
  it('creates static colliders that block the walls but not the door gap', async () => {
    const def = teahouseAt('t_phys', 180, 35.556, 45.4422);
    const { interiors, physics } = await setup([def]);
    const before = physics.world.colliders.len();
    const door = projection.toLocal(def.door.lat, def.door.lon);
    interiors.update(0.016, door.x, GROUND, door.z);
    expect(physics.world.colliders.len()).toBeGreaterThan(before + 8);
    physics.world.step();

    const floor = GROUND - DEPTH;
    const out = { x: Math.sin(def.door.heading * DEG), z: -Math.cos(def.door.heading * DEG) };
    const side = { x: -out.z, z: out.x };
    // From inside, a ray out through the door gap runs free for a few metres...
    const from = { x: door.x - out.x * 1, y: floor + 1.2, z: door.z - out.z * 1 };
    expect(physics.castRay(from, { x: out.x, y: 0, z: out.z }, 3)).toBeNull();
    // ...but the same ray shifted sideways by 1.5 m hits the front wall.
    const shifted = { x: from.x + side.x * 1.5, y: from.y, z: from.z + side.z * 1.5 };
    const hit = physics.castRay(shifted, { x: out.x, y: 0, z: out.z }, 3);
    expect(hit).not.toBeNull();
    expect(hit ?? 0).toBeCloseTo(1, 1);
    // The floor is solid at the arrival spot.
    const enter = interiors.enterPose('t_phys');
    if (!enter) throw new Error('room not built');
    expect(physics.castRay({ x: enter.x, y: enter.y + 1, z: enter.z }, { x: 0, y: -1, z: 0 }, 3)).toBeCloseTo(1, 1);
  });

  it('removes far rooms with their colliders and rebuilds them on return', async () => {
    const def = teahouseAt('t_far', 0, 35.556, 45.4422);
    const { interiors, physics, root } = await setup([def]);
    const base = physics.world.colliders.len();
    const door = projection.toLocal(def.door.lat, def.door.lon);
    interiors.update(0.016, door.x, GROUND, door.z);
    const built = physics.world.colliders.len();
    expect(built).toBeGreaterThan(base);
    const spotBefore = interiors.spot('t_far', 'owner');
    const childrenBuilt = root.children.length;

    interiors.update(0.016, door.x + INTERIOR_TUNING.removeRadius + 50, GROUND, door.z);
    expect(physics.world.colliders.len()).toBe(base);
    expect(interiors.enterPose('t_far')).toBeNull();
    expect(interiors.spot('t_far', 'owner')).toBeNull();
    expect(root.children.length).toBe(childrenBuilt - 1);
    // The street door stays placed so maps and missions can still target it.
    expect(interiors.doorPosition('t_far')).not.toBeNull();

    // Between the build and remove radii nothing flickers back yet.
    interiors.update(0.016, door.x + (INTERIOR_TUNING.buildRadius + INTERIOR_TUNING.removeRadius) / 2, GROUND, door.z);
    expect(interiors.enterPose('t_far')).toBeNull();

    interiors.update(0.016, door.x + 10, GROUND, door.z);
    expect(physics.world.colliders.len()).toBe(built);
    expect(interiors.spot('t_far', 'owner')).toEqual(spotBefore);
  });

  it('animates the markers and cleans up on dispose', async () => {
    const { interiors, root, physics } = await setup();
    const def = INTERIOR_DEFS[0];
    if (!def) throw new Error('missing interior');
    const door = projection.toLocal(def.door.lat, def.door.lon);
    const base = physics.world.colliders.len();
    interiors.update(0.5, door.x, GROUND, door.z);
    const street = root.children.find((c) => c.position.y === GROUND && c.position.x === door.x);
    expect(street).toBeDefined();
    const diamond = street?.children[2];
    const y0 = diamond?.position.y;
    interiors.update(0.3, door.x, GROUND, door.z);
    expect(diamond?.position.y).not.toBe(y0);

    interiors.dispose();
    expect(root.children).toHaveLength(0);
    expect(physics.world.colliders.len()).toBe(base);
    expect(interiors.doorPosition(def.id)).toBeNull();
  });
});

// Free roam only: with the story on, the story's rooms are the interiors.
describe.skipIf(STORY_AVAILABLE)('Erbil free-roam interiors', () => {
  const erbil = makeProjection({ lat: 36.1898, lon: 44.009 });
  const tea = ERBIL_INTERIORS.find((d) => d.id === 'erbil_chaikhana');
  if (!tea) throw new Error('no Erbil teahouse');

  it('is what free roam gets, with the street door outside every quiet zone and 80 m clear of protected places', () => {
    expect(INTERIORS).toBe(ERBIL_INTERIORS);
    const zones = landmarkZones(LANDMARKS, (lat, lon) => erbil.toLocal(lat, lon));
    expect(zones.some((z) => z.id === 'qaysari_bazaar')).toBe(true);
    const quiet = quietZones(zones, STREET_EVENT_TUNING.quietMargin).map((q) => ({ x: q.x, z: q.z, r: q.radius }));
    for (const def of ERBIL_INTERIORS.filter((d) => !d.quietZoneOk)) {
      const p = erbil.toLocal(def.door.lat, def.door.lon);
      expect(insideZone(quiet, p.x, p.z)).toBe(false);
      for (const z of zones) expect(Math.hypot(z.x - p.x, z.z - p.z)).toBeGreaterThan(z.r + FOOD_TUNING.sacredGapM);
      // The room hangs behind the door: its far corners must keep clear of the zones too.
      const h = (def.door.heading * Math.PI) / 180;
      const back = { x: p.x - Math.sin(h) * def.size.d, z: p.z + Math.cos(h) * def.size.d };
      expect(insideZone(quiet, back.x, back.z)).toBe(false);
      for (const z of zones)
        expect(Math.hypot(z.x - back.x, z.z - back.z)).toBeGreaterThan(z.r + FOOD_TUNING.sacredGapM);
    }
  });

  it('puts the family café at Shar Park, clear of the Citadel, and seats women and families as well as men', () => {
    const cafe = ERBIL_INTERIORS.find((d) => d.id === 'shar_family_cafe');
    if (!cafe) throw new Error('no family café');
    const p = erbil.toLocal(cafe.door.lat, cafe.door.lon);
    // Shar Park is the projection origin; the door sits on its west edge.
    expect(Math.hypot(p.x, p.z)).toBeLessThan(300);
    const citadel = landmarkZones(LANDMARKS, (lat, lon) => erbil.toLocal(lat, lon)).find(
      (z) => z.id === 'erbil_citadel',
    );
    if (!citadel) throw new Error('no Citadel zone');
    expect(Math.hypot(citadel.x - p.x, citadel.z - p.z)).toBeGreaterThan(citadel.r + FOOD_TUNING.sacredGapM);
    const outfits = cafe.seats.map((s) => s.outfit);
    expect(outfits.filter((o) => o.startsWith('f_')).length).toBeGreaterThanOrEqual(3);
    expect(outfits).toContain('k_child');
    expect(ERBIL_INTERIORS.find((d) => d.id === 'erbil_chaikhana')?.seats.map((s) => s.outfit)).toContain(
      'm_tracksuit',
    );
  });

  it('keeps food-stall hours: closed from 2 to 7, open otherwise; "always" never locks', () => {
    expect(interiorOpen(tea, 1.9)).toBe(true);
    expect(interiorOpen(tea, 2)).toBe(false);
    expect(interiorOpen(tea, 6.99)).toBe(false);
    expect(interiorOpen(tea, 7)).toBe(true);
    expect(interiorOpen({ hours: 'always' }, 4)).toBe(true);
    expect(INTERIOR_OPENS_AT).toBe('07:00');
  });

  it('enters while open, locks the street door when closed but always lets the guest out, and seats patrons', async () => {
    const physics = await Physics.create();
    const root = new Group();
    const interiors = new Interiors(root, physics, erbil, () => GROUND, [tea], new MeshBasicMaterial());
    const door = erbil.toLocal(tea.door.lat, tea.door.lon);
    interiors.update(0.016, door.x, GROUND, door.z, 12);
    expect(interiors.doorNear(door.x, GROUND + 1, door.z)).toEqual({ id: tea.id, kind: 'enter' });
    expect(interiors.lockedDoorNear(door.x, GROUND + 1, door.z)).toBe(false);
    const blips: Array<{ x: number; z: number; kind: InteriorKind }> = [];
    interiors.openDoors(blips);
    expect(blips).toEqual([{ x: door.x, z: door.z, kind: 'teahouse' }]);
    expect(root.children.filter((o) => o.name.startsWith(`interior-patrons:${tea.id}`))).toHaveLength(
      new Set(tea.seats.map((s) => s.outfit)).size,
    );

    const inside = interiors.enterPose(tea.id);
    if (!inside) throw new Error('room not built');
    // The room sits under the street: it draws only while the player is in it.
    const drawn = (): boolean[] => root.children.filter((o) => o.name.includes(tea.id)).map((o) => o.visible);
    expect(drawn().length).toBeGreaterThan(1);
    expect(drawn().every((v) => !v)).toBe(true);
    interiors.update(0.016, inside.x, inside.y + 1, inside.z, 12);
    expect(drawn().every((v) => v)).toBe(true);
    interiors.update(0.016, door.x, GROUND, door.z, 12);
    expect(drawn().every((v) => !v)).toBe(true);
    expect(interiors.inside(inside.x, inside.y + 1, inside.z)).toBe(tea.id);
    const counter = interiors.spot(tea.id, 'counter');
    if (!counter) throw new Error('no counter');
    expect(interiors.spotNear(counter.x + 0.5, counter.y + 1, counter.z, 1.6)?.spot).toBe('counter');

    interiors.update(0.016, door.x, GROUND, door.z, 4);
    expect(interiors.doorNear(door.x, GROUND + 1, door.z)).toBeNull();
    expect(interiors.lockedDoorNear(door.x, GROUND + 1, door.z)).toBe(true);
    // The guest inside is never told the door is closed, and it opens again at 07:00.
    expect(interiors.lockedDoorNear(inside.x, inside.y + 1, inside.z)).toBe(false);
    interiors.update(0.016, door.x, GROUND, door.z, 7);
    expect(interiors.lockedDoorNear(door.x, GROUND + 1, door.z)).toBe(false);
    interiors.update(0.016, door.x, GROUND, door.z, 4);
    expect(interiors.doorNear(inside.x, inside.y + 1, inside.z)).toEqual({ id: tea.id, kind: 'exit' });
    blips.length = 0;
    interiors.openDoors(blips);
    expect(blips).toEqual([]);
    interiors.dispose();
    expect(root.children).toHaveLength(0);
  });
});

// Placed in Erbil: skipped while this city has the module off (src/content/cityModules.ts).
describe.skipIf(MODULES_OFF.has('museum'))('Citadel textile museum room', () => {
  const erbil = makeProjection({ lat: 36.1898, lon: 44.009 });
  const museum = ERBIL_INTERIORS.find((d) => d.kind === 'museum');
  if (!museum) throw new Error('no museum room');
  // erbil_citadel Blender frame (x east, y north) -> world: x = 40.95 + X, z = -160.93 - Y (sites/erbil_citadel.inside.md).
  const fromCitadel = (x: number, y: number): { x: number; z: number } => ({ x: 40.95 + x, z: -160.93 - y });
  const segDist = (p: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }): number => {
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / (vx * vx + vz * vz)));
    return Math.hypot(a.x + t * vx - p.x, a.z + t * vz - p.z);
  };

  it('opens its door on the lane in front of the courtyard house façade, facing out of the house', () => {
    const door = erbil.toLocal(museum.door.lat, museum.door.lon);
    // The house's west-north-west wall and the lane's centreline beside it (OSM 488846779 / 488847502).
    const wallA = fromCitadel(45.85, -117.37);
    const wallB = fromCitadel(50.66, -108.33);
    expect(segDist(door, wallA, wallB)).toBeGreaterThan(0.2);
    expect(segDist(door, wallA, wallB)).toBeLessThan(0.7);
    expect(segDist(door, fromCitadel(45.12, -114.88), fromCitadel(56.93, -95.96))).toBeLessThan(2.5);
    // Walking out of the door leads away from the house's middle.
    const house = fromCitadel(60, -115);
    const h = (museum.door.heading * Math.PI) / 180;
    const out = { x: Math.sin(h), z: -Math.cos(h) };
    expect(out.x * (door.x - house.x) + out.z * (door.z - house.z)).toBeGreaterThan(0);
  });

  it('may stand in the Citadel quiet zone only because it is a museum, and keeps weapons off in the room', () => {
    const zones = landmarkZones(LANDMARKS, (lat, lon) => erbil.toLocal(lat, lon));
    const noWeapons = zones.map((z) => ({ x: z.x, z: z.z, r: z.r }));
    const door = erbil.toLocal(museum.door.lat, museum.door.lon);
    const h = (museum.door.heading * Math.PI) / 180;
    const back = { x: door.x - Math.sin(h) * museum.size.d, z: door.z + Math.cos(h) * museum.size.d };
    expect(museum.quietZoneOk).toBe(true);
    expect(insideZone(noWeapons, door.x, door.z)).toBe(true);
    expect(insideZone(noWeapons, back.x, back.z)).toBe(true);
    expect(InteriorSchema.safeParse(museum).success).toBe(true);
    for (const def of ERBIL_INTERIORS.filter((d) => d.kind !== 'museum')) {
      expect(def.quietZoneOk).toBe(false);
      expect(InteriorSchema.safeParse({ ...def, quietZoneOk: true }).success).toBe(false);
    }
  });

  it('keeps museum hours 09-17 and opens with the shops (the closed prompt shows the shop time)', () => {
    expect(interiorOpen(museum, 8.99)).toBe(false);
    expect(interiorOpen(museum, 9)).toBe(true);
    expect(interiorOpen(museum, 16.99)).toBe(true);
    expect(interiorOpen(museum, 17)).toBe(false);
    expect(interiorOpen(museum, 21)).toBe(false);
    expect(MUSEUM_HOURS.opensAt).toBe(SHOP_HOURS.opensAt);
  });

  it('builds the room with its plaque spots on open floor', () => {
    const { colliders } = createInteriorMesh(museum);
    const covers = (c: (typeof colliders)[number], x: number, y: number, z: number): boolean =>
      Math.abs(x - c.x) < c.hx && Math.abs(y - c.y) < c.hy && Math.abs(z - c.z) < c.hz;
    expect(museum.spots.map((s) => s.name)).toEqual(['plaque1', 'plaque2', 'plaque3']);
    for (const s of [...museum.spots, ...museum.seats]) {
      for (const y of [0.3, 0.9, 1.5]) expect(colliders.some((c) => covers(c, s.x, y, s.z))).toBe(false);
    }
  });
});
