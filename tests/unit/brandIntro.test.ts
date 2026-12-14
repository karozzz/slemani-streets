import { describe, expect, it } from 'vitest';
import { BRAND_INTRO, brandIntroSeconds } from '../../src/content/brandIntro';

describe('brand intro timing', () => {
  it('plays the full card first, the short one after in firstVisit mode', () => {
    const intro = { ...BRAND_INTRO, mode: 'firstVisit' as const };
    expect(brandIntroSeconds(intro, false)).toBe(intro.full);
    expect(brandIntroSeconds(intro, true)).toBe(intro.short);
  });

  it('always plays the full card in always mode', () => {
    const intro = { ...BRAND_INTRO, mode: 'always' as const };
    expect(brandIntroSeconds(intro, true)).toBe(intro.full);
  });

  it("stays within a few seconds and links to every maker's site over https", () => {
    expect(BRAND_INTRO.full).toBeLessThanOrEqual(4);
    expect(BRAND_INTRO.short).toBeLessThan(BRAND_INTRO.full);
    for (const maker of BRAND_INTRO.makers) {
      expect(new URL(maker.siteUrl).protocol).toBe('https:');
      expect(maker.siteUrl).toContain(maker.site);
    }
  });

  it('lists the makers as equals, in alphabetical order', () => {
    const names = BRAND_INTRO.makers.map((m) => m.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
  });
});
