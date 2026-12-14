import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { formatAgo, formatDuration, isolate } from '../../src/ui/onboarding/format';

const icuHasArabicDigits = new Intl.NumberFormat('ar-IQ', { numberingSystem: 'arab' }).format(1) === '١';

/** Echoes the key and its options, so the tests see which message and which (formatted) numbers were chosen. */
const t = ((key: string, options?: Record<string, unknown>) =>
  options ? `${key} ${JSON.stringify(options)}` : key) as unknown as TFunction;

const NOW = Date.UTC(2026, 9, 11, 12, 0, 0);
const DAY = 86_400_000;

describe('front door formatting', () => {
  it('reads a missing save time as never saved', () => {
    expect(formatAgo(null, NOW, t, 'en')).toBe('time.never');
  });

  it('counts minutes, hours and days, then shows a date', () => {
    expect(formatAgo(NOW - 30_000, NOW, t, 'en')).toBe('time.justNow');
    expect(formatAgo(NOW - 5 * 60_000, NOW, t, 'en')).toBe('time.minutesAgo {"n":"5"}');
    expect(formatAgo(NOW - 3 * 3_600_000, NOW, t, 'en')).toBe('time.hoursAgo {"n":"3"}');
    expect(formatAgo(NOW - 2 * DAY, NOW, t, 'en')).toBe('time.daysAgo {"n":"2"}');
    expect(formatAgo(NOW - 40 * DAY, NOW, t, 'en')).toMatch(/2026/);
  });

  it.skipIf(!icuHasArabicDigits)('writes old save dates with Eastern Arabic digits in Arabic and Sorani', () => {
    for (const lang of ['ar', 'ckb']) {
      const text = formatAgo(NOW - 40 * DAY, NOW, t, lang);
      expect(text).toMatch(/[٠-٩]/);
      expect(text).not.toMatch(/[0-9]/);
    }
  });

  it('formats play time in hours and minutes', () => {
    expect(formatDuration(30, t, 'en')).toBe('time.underMinute');
    expect(formatDuration(12 * 60, t, 'en')).toBe('time.m {"m":"12"}');
    expect(formatDuration(5400, t, 'en')).toBe('time.hm {"h":"1","m":"30"}');
  });

  it('isolates names so they keep their own direction inside a sentence', () => {
    expect(isolate('Karwan!')).toBe('⁨Karwan!⁩');
  });
});
