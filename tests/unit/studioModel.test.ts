import { describe, expect, it } from 'vitest';
import {
  CLOTH_COLORS,
  CharacterSchema,
  DEFAULT_CHARACTER,
  PLAYER_OUTFITS,
  SKIN_TONE_COUNT,
  type Character,
} from '../../src/content/character';
import { HAIR_OPTIONS, LOOKS, OUTFIT_CARDS, STUDIO_TABS, STUDIO_TUNING } from '../../src/content/studio';
import {
  checkName,
  coversHair,
  defaultCharacter,
  defaultOutfit,
  hairStylesOf,
  hasSlot,
  initialState,
  isOneColour,
  lookOf,
  nameMessageKey,
  outfitsOf,
  popHistory,
  previewOf,
  pushHistory,
  randomCharacter,
  studioReducer,
  switchLook,
  withOutfit,
  type Rng,
  type StudioState,
} from '../../src/ui/onboarding/studio/model';

/** Small deterministic generator (mulberry32). */
function seeded(seed: number): Rng {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const man: Character = { ...DEFAULT_CHARACTER, name: 'Karwan' };

describe('studio content', () => {
  it('has one card per outfit and every look has outfits', () => {
    expect(OUTFIT_CARDS.map((c) => c.outfit).sort()).toEqual([...PLAYER_OUTFITS].sort());
    for (const look of LOOKS) expect(outfitsOf(look).length).toBeGreaterThan(0);
  });

  it('matches the outfit prefix and the one-colour / covered-hair rules of the player look', () => {
    for (const card of OUTFIT_CARDS) {
      expect(card.outfit.startsWith(card.look === 'man' ? 'm_' : 'f_')).toBe(true);
      expect(card.slots.includes('bottom')).toBe(!card.oneColour);
    }
    expect(OUTFIT_CARDS.filter((c) => c.coversHair).map((c) => c.outfit)).toEqual([
      'f_modern_hijab',
      'f_abaya',
      'f_coat',
    ]);
    expect(OUTFIT_CARDS.filter((c) => c.oneColour).map((c) => c.outfit)).toEqual([
      'm_rank_choxa',
      'f_abaya',
      'm_rank_choxa_stripe',
    ]);
  });

  it('offers hair styles that exist, and men never get long hair', () => {
    expect(hairStylesOf('man')).not.toContain('long');
    expect(hairStylesOf('woman')[0]).toBe('long');
    for (const look of LOOKS) expect(HAIR_OPTIONS[look].length).toBeGreaterThan(0);
  });

  it('defines three tabs', () => {
    expect(STUDIO_TABS.map((t) => t.id)).toEqual(['identity', 'appearance', 'clothing']);
  });
});

describe('looks and outfits', () => {
  it('finds the look and the default outfit of a look', () => {
    expect(lookOf('m_rank_choxa')).toBe('man');
    expect(lookOf('f_kras')).toBe('woman');
    expect(defaultOutfit('man')).toBe('m_modern_casual');
    expect(defaultOutfit('woman')).toBe('f_modern');
  });

  it('knows which outfits cover hair and which are one colour', () => {
    expect(coversHair('f_modern_hijab')).toBe(true);
    expect(coversHair('f_abaya')).toBe(true);
    expect(coversHair('f_kras')).toBe(false);
    expect(isOneColour('m_rank_choxa')).toBe(true);
    expect(isOneColour('m_formal')).toBe(false);
    expect(hasSlot('m_rank_choxa', 'bottom')).toBe(false);
    expect(hasSlot('m_rank_choxa', 'shoes')).toBe(true);
  });

  it('switching look keeps skin and colours, picks the default outfit and a valid hair style', () => {
    const base: Character = {
      ...man,
      outfit: 'm_formal',
      hair: 'elder',
      moustache: true,
      skin: 3,
      top: 5,
      bottom: 6,
      shoes: 7,
      hairColor: 4,
    };
    const woman = switchLook(base, 'woman');
    expect(woman.outfit).toBe('f_modern');
    expect(woman.hair).toBe('long');
    expect(woman.moustache).toBe(false);
    expect([woman.skin, woman.top, woman.bottom, woman.shoes, woman.hairColor, woman.name]).toEqual([
      3,
      5,
      6,
      7,
      4,
      'Karwan',
    ]);
    expect(CharacterSchema.safeParse(woman).success).toBe(true);

    const back = switchLook({ ...woman, hair: 'short' }, 'man');
    expect(back.outfit).toBe('m_modern_casual');
    expect(back.hair).toBe('short');
    expect(CharacterSchema.safeParse(back).success).toBe(true);
    expect(switchLook(base, 'man')).toBe(base);
  });

  it('putting a man into an outfit of the same look keeps his moustache; a woman never has one', () => {
    expect(withOutfit({ ...man, moustache: true }, 'm_tracksuit').moustache).toBe(true);
    expect(withOutfit({ ...man, moustache: true }, 'f_kras').moustache).toBe(false);
    expect(withOutfit({ ...man, hair: 'none' }, 'f_modern').hair).toBe('long');
  });

  it('builds the default character of each look', () => {
    for (const look of LOOKS) {
      const c = defaultCharacter(look, 'Shna');
      expect(lookOf(c.outfit)).toBe(look);
      expect(CharacterSchema.safeParse(c).success).toBe(true);
    }
  });
});

describe('randomCharacter', () => {
  it('stays inside the look and always passes the schema', () => {
    const rng = seeded(7);
    for (const look of LOOKS) {
      for (let i = 0; i < 400; i++) {
        const c = randomCharacter(look, 'Karwan', rng);
        expect(CharacterSchema.safeParse(c).success).toBe(true);
        expect(lookOf(c.outfit)).toBe(look);
        expect(hairStylesOf(look)).toContain(c.hair);
        if (look === 'woman') expect(c.moustache).toBe(false);
      }
    }
  });

  it('reaches every outfit of a look and the extremes of the rng', () => {
    const seen = new Set<string>();
    const rng = seeded(11);
    for (let i = 0; i < 300; i++) seen.add(randomCharacter('woman', 'Shna', rng).outfit);
    expect([...seen].sort()).toEqual(
      outfitsOf('woman')
        .map((o) => o.outfit)
        .sort(),
    );
    const low = randomCharacter('man', 'Karwan', () => 0);
    const high = randomCharacter('man', 'Karwan', () => 0.999999);
    expect([low.skin, low.top]).toEqual([0, 0]);
    expect([high.skin, high.top]).toEqual([SKIN_TONE_COUNT - 1, CLOTH_COLORS.length - 1]);
  });

  it('keeps an empty name without throwing', () => {
    expect(randomCharacter('woman', '', seeded(2)).name).toBe('');
  });

  it('is deterministic for a seed', () => {
    expect(randomCharacter('man', 'A1', seeded(3))).toEqual(randomCharacter('man', 'A1', seeded(3)));
  });
});

describe('checkName', () => {
  it('accepts ordinary Kurdish, Arabic and Latin names', () => {
    for (const name of ['Karwan', 'شنا', 'کاروان', 'Mam Rahim', "O'Neil-2"]) {
      expect(checkName(name)).toEqual({ ok: true, name });
    }
    expect(checkName('  Shna  ')).toEqual({ ok: true, name: 'Shna' });
  });

  it('explains what is wrong', () => {
    expect(checkName('')).toEqual({ ok: false, reason: 'empty' });
    expect(checkName('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(checkName('A')).toEqual({ ok: false, reason: 'tooShort' });
    expect(checkName('A'.repeat(21))).toEqual({ ok: false, reason: 'tooLong' });
    expect(checkName('Kar<wan>')).toEqual({ ok: false, reason: 'badChars' });
    expect(checkName('Karwan!')).toEqual({ ok: false, reason: 'badChars' });
    expect(checkName('f.u.c.k')).toEqual({ ok: false, reason: 'blocked' });
    expect(checkName('Admin')).toEqual({ ok: false, reason: 'blocked' });
  });

  it('maps problems to translation keys', () => {
    expect(nameMessageKey('blocked')).toBe('studio.nameProblem.blocked');
    expect(nameMessageKey('empty')).toBe('studio.nameProblem.empty');
  });

  it('previews with the default name until the typed one is valid', () => {
    expect(previewOf({ ...man, name: '' }).name).toBe(DEFAULT_CHARACTER.name);
    expect(previewOf({ ...man, name: 'x' }).name).toBe(DEFAULT_CHARACTER.name);
    expect(previewOf({ ...man, name: ' Shna ' }).name).toBe('Shna');
  });
});

describe('history', () => {
  it('pushes newest last and caps the length, dropping the oldest', () => {
    let h: Character[] = [];
    for (let i = 0; i < 60; i++)
      h = pushHistory(h, { ...man, top: i % CLOTH_COLORS.length, shoes: Math.floor(i / 12) });
    expect(h).toHaveLength(STUDIO_TUNING.historyCap);
    expect(pushHistory([man], { ...man, top: 1 }, 1)).toEqual([{ ...man, top: 1 }]);
  });

  it('pops the newest entry; empty gives null', () => {
    expect(popHistory([])).toBeNull();
    const a = { ...man, top: 1 };
    const b = { ...man, top: 2 };
    const popped = popHistory([a, b]);
    expect(popped?.character).toBe(b);
    expect(popped?.history).toEqual([a]);
  });
});

describe('studioReducer', () => {
  const start = (): StudioState => initialState();

  it('starts with the default man and no name', () => {
    const s = start();
    expect(s.character.name).toBe('');
    expect(s.history).toEqual([]);
  });

  it('typing a name is not an undo step', () => {
    const s = studioReducer(start(), { type: 'name', name: 'Karwan' });
    expect(s.character.name).toBe('Karwan');
    expect(s.history).toEqual([]);
  });

  it('records one undo step per change and ignores no-ops', () => {
    let s = studioReducer(start(), { type: 'outfit', outfit: 'm_formal' });
    expect(s.history).toHaveLength(1);
    s = studioReducer(s, { type: 'outfit', outfit: 'm_formal' });
    expect(s.history).toHaveLength(1);
    s = studioReducer(s, { type: 'look', look: 'woman' });
    expect(s.history).toHaveLength(2);
    expect(s.character.outfit).toBe('f_modern');
  });

  it('merges quick changes to the same control into one step but not to another', () => {
    let s = studioReducer(start(), { type: 'patch', patch: { top: 5 }, key: 'top', at: 1000 });
    s = studioReducer(s, { type: 'patch', patch: { top: 6 }, key: 'top', at: 1300 });
    s = studioReducer(s, { type: 'patch', patch: { top: 7 }, key: 'top', at: 1600 });
    expect(s.history).toHaveLength(1);
    s = studioReducer(s, { type: 'patch', patch: { shoes: 3 }, key: 'shoes', at: 1700 });
    expect(s.history).toHaveLength(2);
    s = studioReducer(s, { type: 'patch', patch: { shoes: 4 }, key: 'shoes', at: 1700 + STUDIO_TUNING.coalesceMs + 1 });
    expect(s.history).toHaveLength(3);
  });

  it('undo restores the previous look and keeps the typed name', () => {
    let s = studioReducer(start(), { type: 'name', name: 'Karwan' });
    s = studioReducer(s, { type: 'patch', patch: { skin: 4 }, key: 'skin', at: 0 });
    s = studioReducer(s, { type: 'name', name: 'Shna' });
    s = studioReducer(s, { type: 'undo' });
    expect(s.character.skin).toBe(DEFAULT_CHARACTER.skin);
    expect(s.character.name).toBe('Shna');
    expect(s.history).toHaveLength(0);
    expect(studioReducer(s, { type: 'undo' })).toBe(s);
  });

  it('replace (randomize, reset) keeps the name and can be undone', () => {
    let s = studioReducer(start(), { type: 'name', name: 'Karwan' });
    const random = randomCharacter('man', 'ignored', seeded(5));
    s = studioReducer(s, { type: 'replace', character: random });
    expect(s.character.name).toBe('Karwan');
    expect(s.character.outfit).toBe(random.outfit);
    s = studioReducer(s, { type: 'undo' });
    expect(s.character.outfit).toBe(DEFAULT_CHARACTER.outfit);
  });
});
