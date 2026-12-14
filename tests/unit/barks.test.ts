import { describe, expect, it } from 'vitest';
import { BARKS } from '../../src/content/barks';
import { Cooldowns, complainer, greetLine, greetTarget, teaDirection } from '../../src/game/features/barks';
import type { NearPerson } from '../../src/game/systems/WalkerCrowd';
import en from '../../src/ui/features/barks/strings/barks.en.json';
import ckb from '../../src/ui/features/barks/strings/barks.ckb.json';
import ar from '../../src/ui/features/barks/strings/barks.ar.json';

const person = (over: Partial<NearPerson> = {}): NearPerson => ({
  uid: 1,
  x: 0,
  y: 0,
  z: -2,
  child: false,
  follower: false,
  calm: true,
  scared: false,
  shop: false,
  ...over,
});

/** Cycles through 0, 0.1 … so every pool entry gets drawn. */
const sweep = (): (() => number) => {
  let i = 0;
  return () => (i++ % 10) / 10;
};

const lookup = (bundle: unknown, key: string): unknown =>
  key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], bundle);

describe('barks', () => {
  it('picks lines by context', () => {
    const base = { hour: 13, shopkeeper: false, bazaar: false, tea: null };
    const lines = (ctx: typeof base | Parameters<typeof greetLine>[0]): Set<string> => {
      const r = sweep();
      return new Set(Array.from({ length: 40 }, () => greetLine(ctx, BARKS, r)));
    };
    expect([...lines({ ...base, shopkeeper: true })].every((k) => k.startsWith('barks.shop.'))).toBe(true);
    expect([...lines(base)].every((k) => k.startsWith('barks.any.'))).toBe(true);
    const morning = lines({ ...base, hour: 8 });
    expect([...morning].some((k) => k.startsWith('barks.morning.'))).toBe(true);
    expect([...morning].some((k) => k.startsWith('barks.evening.'))).toBe(false);
    expect([...lines({ ...base, hour: 19, bazaar: true })].some((k) => k.startsWith('barks.bazaar.'))).toBe(true);
    expect([...lines({ ...base, tea: 'left' })].some((k) => k.startsWith('barks.tea.'))).toBe(true);
  });

  it('points to the tea spot relative to the player', () => {
    expect(teaDirection(0, 0, 0, 0, -10)).toBe('ahead');
    expect(teaDirection(0, 0, 0, 0, 10)).toBe('behind');
    expect(teaDirection(0, 0, 0, 10, 0)).toBe('right');
    expect(teaDirection(0, 0, Math.PI / 2, 0, 10)).toBe('left');
  });

  it('greets calm adults in front, never children, followers or someone on cooldown', () => {
    const cd = new Cooldowns();
    const g = (list: NearPerson[]): number => greetTarget(list, list.length, 0, 0, 0, 3, 0.5, cd, 0);
    expect(g([person()])).toBe(0);
    expect(g([person({ child: true })])).toBe(-1);
    expect(g([person({ follower: true })])).toBe(-1);
    expect(g([person({ calm: false })])).toBe(-1);
    expect(g([person({ z: 2 })])).toBe(-1);
    expect(g([person({ child: true, z: -1 }), person({ uid: 2 })])).toBe(1);
    cd.start(1, 0, 60);
    expect(g([person()])).toBe(-1);
    expect(greetTarget([person()], 1, 0, 0, 0, 3, 0.5, cd, 61)).toBe(0);
    expect(complainer([person({ child: true }), person({ scared: true }), person({ calm: false })], 3)).toBe(2);
  });

  it('has every line in all three languages', () => {
    const keys = [
      ...Object.values(BARKS.lines).flat(),
      'barks.dir.ahead',
      'barks.dir.behind',
      'barks.dir.left',
      'barks.dir.right',
    ];
    for (const bundle of [en, ckb, ar]) for (const k of keys) expect(typeof lookup(bundle, k), k).toBe('string');
  });
});
