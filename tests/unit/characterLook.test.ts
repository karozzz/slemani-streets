import { describe, expect, it } from 'vitest';
import {
  CharacterSchema,
  DEFAULT_CHARACTER,
  HAIR_STYLES,
  PLAYER_OUTFITS,
  baseOutfit,
  salvageCharacter,
} from '../../src/content/character';
import { HAIR_OPTIONS } from '../../src/content/studio';
import { characterLook } from '../../src/game/player/appearance';
import { createPedestrianGeometry } from '../../src/game/factories/createPedestrianGeometry';

const OLD_HAIR = ['short', 'long', 'none', 'elder'] as const;

describe('hair styles and saved characters', () => {
  it('keeps the four original ids first and in order (the list only grows at the end)', () => {
    expect(HAIR_STYLES.slice(0, 4)).toEqual(OLD_HAIR);
  });

  it.each(OLD_HAIR)('a character saved with the old hair id %s still parses and salvages', (hair) => {
    const saved = { ...DEFAULT_CHARACTER, hair };
    expect(CharacterSchema.parse(saved).hair).toBe(hair);
    expect(salvageCharacter(saved)?.hair).toBe(hair);
    expect(salvageCharacter({ ...saved, outfit: 'gone', skin: 99 })?.hair).toBe(hair);
  });

  it('falls back to the default hair when a saved id is unknown', () => {
    expect(salvageCharacter({ ...DEFAULT_CHARACTER, hair: 'mohawk' })?.hair).toBe(DEFAULT_CHARACTER.hair);
  });

  it('offers only known styles per look, men the short cuts and women the long ones', () => {
    for (const look of ['man', 'woman'] as const) {
      for (const o of HAIR_OPTIONS[look]) expect(HAIR_STYLES).toContain(o.style);
    }
    expect(HAIR_OPTIONS.woman.map((o) => o.style)).toEqual(['long', 'ponytail', 'bun', 'braid', 'bob']);
    expect(HAIR_OPTIONS.man.map((o) => o.style)).toEqual(['short', 'sidepart', 'full', 'buzz', 'elder', 'none']);
  });

  it('every style of every outfit builds a model through the character look', () => {
    for (const outfit of PLAYER_OUTFITS) {
      for (const hair of HAIR_STYLES) {
        const look = characterLook({ ...DEFAULT_CHARACTER, outfit, hair });
        const g = createPedestrianGeometry(baseOutfit(outfit), look);
        expect(g.getAttribute('position').count).toBeGreaterThan(1000);
      }
    }
  });
});
