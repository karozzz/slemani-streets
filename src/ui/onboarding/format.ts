import type { TFunction } from 'i18next';
import { formatNumber } from '../i18n';
import { formatLegalDate } from './account/legal';

/** YYYY-MM-DD of an instant in the player's own time zone. */
function localIsoDate(at: number): string {
  const d = new Date(at);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Wraps text the player or Google supplied (a character or account name) in Unicode isolates, so a Latin name inside
 * a Sorani / Arabic sentence (or the reverse) keeps its own direction and does not drag punctuation around.
 */
export function isolate(text: string): string {
  return `\u2068${text}\u2069`;
}

/** "3 h 05 min" / "12 min" / "under a minute" for play time (translated, local digits). */
export function formatDuration(seconds: number, t: TFunction, lang: string): string {
  const total = Math.max(0, Math.floor(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h > 0) return t('time.hm', { h: formatNumber(h, lang), m: formatNumber(m, lang) });
  if (m > 0) return t('time.m', { m: formatNumber(m, lang) });
  return t('time.underMinute');
}

/** "just now" / "5 min ago" / "3 h ago" / "2 days ago" / a date, for the last save. */
export function formatAgo(at: number | null, now: number, t: TFunction, lang: string): string {
  if (at === null) return t('time.never');
  const s = Math.max(0, (now - at) / 1000);
  if (s < 60) return t('time.justNow');
  if (s < 3600) return t('time.minutesAgo', { n: formatNumber(Math.floor(s / 60), lang) });
  if (s < 86400) return t('time.hoursAgo', { n: formatNumber(Math.floor(s / 3600), lang) });
  if (s < 86400 * 14) return t('time.daysAgo', { n: formatNumber(Math.floor(s / 86400), lang) });
  // Browsers have no Sorani dates: an unknown locale falls back silently to another language's month names.
  if (lang === 'ckb') return formatLegalDate(localIsoDate(at), lang);
  try {
    // Same digits as `formatNumber`: browsers default Arabic dates to Latin digits.
    return new Intl.DateTimeFormat(lang === 'ckb' ? 'ckb-IQ' : lang, {
      dateStyle: 'medium',
      numberingSystem: lang === 'en' ? 'latn' : 'arab',
    }).format(at);
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}
