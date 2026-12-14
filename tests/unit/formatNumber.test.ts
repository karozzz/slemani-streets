import { afterEach, describe, expect, it, vi } from 'vitest';

const EASTERN_ARABIC_DIGITS = /[٠-٩]/;
const icuHasArabicDigits = new Intl.NumberFormat('ar-IQ', { numberingSystem: 'arab' }).format(1) === '١';

async function freshFormatNumber(): Promise<(value: number, lang: string, digits?: number) => string> {
  vi.resetModules();
  return (await import('../../src/ui/i18n')).formatNumber;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('formatNumber', () => {
  it('uses Latin digits and comma grouping for English', async () => {
    const formatNumber = await freshFormatNumber();
    expect(formatNumber(4087, 'en')).toBe('4,087');
  });

  it.skipIf(!icuHasArabicDigits)('uses Eastern Arabic digits for Sorani and Arabic', async () => {
    const formatNumber = await freshFormatNumber();
    for (const lang of ['ckb', 'ar']) {
      const text = formatNumber(4087, lang);
      expect(text).toMatch(EASTERN_ARABIC_DIGITS);
      expect(text).not.toMatch(/[0-9]/);
      expect(text).toBe('٤٬٠٨٧');
    }
  });

  it('honours the number of fraction digits', async () => {
    const formatNumber = await freshFormatNumber();
    expect(formatNumber(1.25, 'en', 1)).toBe('1.3');
    expect(formatNumber(2, 'en', 1)).toBe('2.0');
    if (icuHasArabicDigits) {
      expect(formatNumber(2.5, 'ckb', 1)).toMatch(/^٢[.٫]٥$/);
    }
  });

  it('treats region-tagged and unknown language codes like their base language or English', async () => {
    const formatNumber = await freshFormatNumber();
    expect(formatNumber(4087, 'en-US')).toBe('4,087');
    expect(formatNumber(4087, 'fr')).toBe('4,087');
  });

  it('reuses one formatter per language and precision', async () => {
    const construct = vi.spyOn(Intl, 'NumberFormat');
    const formatNumber = await freshFormatNumber();
    for (let i = 0; i < 50; i++) {
      formatNumber(i, 'en');
      formatNumber(i, 'ckb');
      formatNumber(i, 'ar', 1);
    }
    expect(construct).toHaveBeenCalledTimes(3);
  });
});
