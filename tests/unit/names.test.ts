import { describe, expect, it } from 'vitest';
import { CharacterSchema, DEFAULT_CHARACTER } from '../../src/content/character';
import { NAME_BLOCKLIST, NAME_RULES, isNameAllowed, normalizeName } from '../../src/content/names';

describe('normalizeName', () => {
  it('lowercases, folds Latin diacritics and drops separators and zero-width characters', () => {
    expect(normalizeName("  Ré.zan_O'Neil-X ")).toBe('rezanoneilx');
    expect(normalizeName('A​s‍o')).toBe('aso');
    expect(normalizeName('Şîlan')).toBe('silan');
  });

  it('undoes common leetspeak', () => {
    expect(normalizeName('H4m@ 5$7 013')).toBe('hamasstoie');
    expect(normalizeName('0134 57@$')).toBe('oieastas');
  });

  it('merges Arabic-script letter variants and strips harakat and tatweel', () => {
    expect(normalizeName('يي')).toBe('یی');
    expect(normalizeName('كک')).toBe('کک');
    expect(normalizeName('ةەه')).toBe('ههه');
    expect(normalizeName('مُحَمَّد')).toBe('محمد');
    expect(normalizeName('كـــلب')).toBe('کلب');
  });
});

describe('isNameAllowed', () => {
  it('lets ordinary Kurdish, Arabic and English names through', () => {
    for (const name of [
      'Karwan',
      'Shilan',
      'Hama',
      'Aso',
      'Rezan',
      'Dilshad',
      'Scunthorpe',
      'Nasrin',
      'Assad',
      'Hancock',
      'Essex',
      'Pakistan',
      'کاروان',
      'شیلان',
      'هەڵۆ',
      'محمد',
      'ئاسۆ',
      'ڕێزان',
    ]) {
      expect(isNameAllowed(name), name).toBe(true);
    }
  });

  it('blocks listed words in any case, with separators and leetspeak', () => {
    for (const name of [
      'Fuck',
      'f.u.c.k',
      'F_u-C k',
      'fuck123',
      'b1tch',
      'a$$hole',
      'xX_Hitler_Xx',
      'ADMIN',
      'Mod erator',
    ]) {
      expect(isNameAllowed(name), name).toBe(false);
    }
  });

  it('blocks Sorani and Arabic entries across script variants and diacritics', () => {
    for (const name of [
      'قەحبە',
      'قحبة',
      'قحبه',
      'سەگباب',
      'سەگ باب',
      'كسمك',
      'كـسـمك',
      'منيوك',
      'منیوک',
      'سكس',
      'ابن الكلب',
    ]) {
      expect(isNameAllowed(name), name).toBe(false);
    }
  });

  it('does not flag names whose joined words merely contain a listed word across the gap', () => {
    for (const name of [
      'Ahmad Mina',
      'Hamad Minawi',
      'Anas Lutfi',
      'Yunus Lutfi',
      'Abbas Lutfi',
      'Nigerian',
      'Niger',
      'Hassan',
      'Mohammad',
      'Allah Karam',
      'Sergei',
      'Сергей',
      'Олена',
      'Μαρία',
      'Kirmanj',
      'کرمانج',
      'ڕێبین',
      'ئەڵماس',
      'هۆشیار',
      'دڵشاد',
      'عبد الله',
      'إسماعيل',
      'جندي',
      'مُحَمَّد',
      'Nguyễn',
      'Beşîr',
    ]) {
      expect(isNameAllowed(name), name).toBe(true);
    }
  });

  it('blocks split-up words that start or end at a word boundary', () => {
    for (const name of ['f u c k', 'fu ckoff', 'xfu ck', 'mother fucker', 'کوڕی سەگ', 'كس امك']) {
      expect(isNameAllowed(name), name).toBe(false);
    }
  });

  it('blocks look-alike Cyrillic and Greek letters, repeated letters, 1-for-l and 8-for-b', () => {
    for (const name of ['fuсk', 'аdmin', 'ѕlut', 'hіtler', 'Fuuuuck', 'Hiiitler', 'bu11shit', '8itch', 'βitch']) {
      expect(isNameAllowed(name), name).toBe(false);
    }
  });

  it('blocks Sorani entries written with plain letters instead of ڕ ێ ۆ ڵ, and Arabic alef wasla', () => {
    for (const name of ['کیرم', 'گوخور', 'کوری سەگ', 'ٱبن الكلب']) {
      expect(isNameAllowed(name), name).toBe(false);
    }
  });

  it('rejects zalgo text (marks piled on letters) but not real harakat', () => {
    expect(isNameAllowed(`A${'\u0301\u0302\u0303\u0304'}so`)).toBe(false);
    expect(isNameAllowed('مُحَمَّد')).toBe(true);
    expect(isNameAllowed('Nguyễn')).toBe(true);
  });

  it('keeps the list modest and free of fragments short enough to hit real names', () => {
    expect(NAME_BLOCKLIST.length).toBeGreaterThanOrEqual(40);
    expect(NAME_BLOCKLIST.length).toBeLessThanOrEqual(80);
    expect(new Set(NAME_BLOCKLIST.map(normalizeName)).size).toBe(NAME_BLOCKLIST.length);
    for (const entry of NAME_BLOCKLIST) expect(normalizeName(entry).length, entry).toBeGreaterThanOrEqual(3);
  });

  it('matches the CharacterSchema name limits', () => {
    const name = CharacterSchema.shape.name;
    expect(name.safeParse('a'.repeat(NAME_RULES.min)).success).toBe(true);
    expect(name.safeParse('a'.repeat(NAME_RULES.min - 1)).success).toBe(false);
    expect(name.safeParse('a'.repeat(NAME_RULES.max)).success).toBe(true);
    expect(name.safeParse('a'.repeat(NAME_RULES.max + 1)).success).toBe(false);
  });
});

describe('character names with a zero-width non-joiner', () => {
  it('accepts the ZWNJ that Kurdish keyboards type inside words', () => {
    expect(CharacterSchema.safeParse({ ...DEFAULT_CHARACTER, name: 'نەو‌رۆز' }).success).toBe(true);
    expect(CharacterSchema.safeParse({ ...DEFAULT_CHARACTER, name: 'ab​cd' }).success).toBe(false);
  });
});
