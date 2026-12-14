import { Group, MeshBasicMaterial } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Jobs } from '../../src/game/features/Jobs';
import { gameHost } from './helpers/gameHost';

const payAt = (level: number, saved: { slice: unknown } = { slice: undefined }): number => {
  let cash = 0;
  const host = gameHost(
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
      addCash: (n) => void (cash += n),
    },
    { level: () => level },
  );
  const jobs = new Jobs(host, () => undefined, 1, {
    load: () => saved.slice,
    store: (s) => void (saved.slice = s),
  });
  jobs.paid(2000, 300, 'fare');
  jobs.dispose();
  return cash;
};

describe('job pay', () => {
  it('grows the fare 2 % a level up to 20 %, never the tip', () => {
    expect(payAt(1)).toBe(2300);
    expect(payAt(6)).toBe(2200 + 300);
    expect(payAt(30)).toBe(2400 + 300);
  });

  it('carries the streak over a reload through the save slice', () => {
    const saved: { slice: unknown } = { slice: undefined };
    expect(payAt(1, saved)).toBe(2300);
    // A fresh Jobs (a reload) reads streak 1 back; the second tipped fare earns the 5 % streak bonus.
    expect(payAt(1, saved)).toBe(2300 + 100);
    expect(saved.slice).toMatchObject({ streak: 2 });
  });
});
