import { describe, expect, it, vi } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { NEW_PROGRESS } from '../../src/content/character';
import type { InteriorKind, SpotName } from '../../src/content/interiors';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import createMuseum, { MUSEUM_FIRST_VISIT_XP } from '../../src/game/features/modules/museum';
import { kilimCell } from '../../src/game/factories/createInteriorMesh';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { gameHost } from './helpers/gameHost';

const world = (over: Partial<FeatureWorld> = {}): FeatureWorld => ({
  mode: 'foot',
  x: 0,
  y: 0,
  z: 0,
  carSpeed: 0,
  heat: 0,
  escapes: 0,
  knockedOut: false,
  travelling: false,
  missionActive: false,
  indoors: true,
  hour: 12,
  speed: 0,
  yaw: 0,
  ...over,
});

function hubFor(progress: PlayerProgress, room: { kind: InteriorKind; spot: SpotName; nameKey: string } | null) {
  const notify = vi.fn();
  const hub = new FeatureHub(progress, [createMuseum()]);
  hub.bind(
    gameHost(
      {
        root: new Group(),
        humanMaterial: new MeshBasicMaterial(),
        toWorld: () => ({ x: 0, z: 0 }),
        toGeo: () => ({ lat: 0, lon: 0 }),
        pavement: () => null,
        settled: () => false,
        inCity: () => true,
        needs: () => ({ health: 100, maxHealth: 100, armor: 0, maxArmor: 100 }),
        heal: () => undefined,
        addArmor: () => undefined,
        addCash: () => undefined,
      },
      {
        addXp: (n) => void progress.addXp(n),
        level: () => progress.level,
        notify,
        interiorSpotNear: () => room,
      },
    ),
  );
  return { hub, notify };
}

describe('museum module', () => {
  it('gives the first-visit XP once per profile, and none in other rooms', () => {
    const progress = new PlayerProgress(NEW_PROGRESS);
    const tea = hubFor(progress, { kind: 'teahouse', spot: 'counter', nameKey: 'interior.erbil_chaikhana' });
    tea.hub.step(0.5, world());
    expect(progress.xp).toBe(0);

    const room = { kind: 'museum', spot: 'plaque1', nameKey: 'interior.citadel_textile_house' } as const;
    const first = hubFor(progress, room);
    first.hub.step(0.5, world({ indoors: false }));
    expect(progress.xp).toBe(0);
    first.hub.step(0.5, world());
    first.hub.step(0.5, world());
    expect(progress.xp).toBe(MUSEUM_FIRST_VISIT_XP);
    expect(first.notify).toHaveBeenCalledWith('museum.firstVisit', { xp: MUSEUM_FIRST_VISIT_XP });
    // A later session on the same profile (a fresh hub) pays nothing again.
    const again = hubFor(progress, room);
    again.hub.step(0.5, world());
    expect(progress.xp).toBe(MUSEUM_FIRST_VISIT_XP);
  });

  it('weaves a closed border and symmetric lozenges', () => {
    const nx = 25;
    const ny = 15;
    for (let i = 0; i < nx; i++) {
      expect(kilimCell(i, 0, nx, ny)).toBe(0);
      expect(kilimCell(i, ny - 1, nx, ny)).toBe(0);
      for (let j = 0; j < ny; j++) expect(kilimCell(i, j, nx, ny)).toBe(kilimCell(i, ny - 1 - j, nx, ny));
    }
    const field = new Set<number>();
    for (let i = 2; i < nx - 2; i++) for (let j = 2; j < ny - 2; j++) field.add(kilimCell(i, j, nx, ny));
    expect(field.size).toBeGreaterThanOrEqual(3);
  });
});
