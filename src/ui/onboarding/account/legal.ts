/**
 * Privacy Policy and Terms (in the game and as the static /privacy and /terms pages). The text lives in the
 * `legal.*` locale keys; this file holds the structure, the effective date and the contact rule.
 */
export type LegalDoc = 'privacy' | 'terms';

/** The date both documents took effect; change it whenever the wording changes. */
export const LEGAL_EFFECTIVE_DATE = '2026-11-08';

const COUNTS: Readonly<Record<LegalDoc, number>> = { privacy: 10, terms: 7 };

/** Numbered sections `s1…sN`, then the contact section. */
export function legalSections(doc: LegalDoc): readonly string[] {
  return [...Array.from({ length: COUNTS[doc] }, (_, i) => `s${i + 1}`), 'contact'];
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** The operator's public contact address from `VITE_CONTACT_EMAIL`, or null when it is unset or not an address. */
export function contactEmail(raw: unknown = import.meta.env.VITE_CONTACT_EMAIL): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  return EMAIL.test(value) ? value : null;
}

export type LegalBlock =
  { readonly kind: 'p'; readonly text: string } | { readonly kind: 'ul'; readonly items: readonly string[] };

/** Splits a locale text into paragraphs and bullet lists: blank lines separate blocks, lines starting "- " are bullets. */
export function parseLegalBody(text: string): readonly LegalBlock[] {
  const blocks: LegalBlock[] = [];
  for (const chunk of text.split(/\n{2,}/)) {
    const lines = chunk
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;
    if (lines.every((l) => l.startsWith('- '))) {
      blocks.push({ kind: 'ul', items: lines.map((l) => l.slice(2).trim()) });
    } else {
      blocks.push({ kind: 'p', text: lines.join(' ') });
    }
  }
  return blocks;
}

const CKB_MONTHS = [
  'کانوونی دووەم',
  'شوبات',
  'ئازار',
  'نیسان',
  'ئایار',
  'حوزەیران',
  'تەممووز',
  'ئاب',
  'ئەیلوول',
  'تشرینی یەکەم',
  'تشرینی دووەم',
  'کانوونی یەکەم',
] as const;

/** "11 October 2026" in the player's language (Sorani month names are spelled out; the browser has none for it). */
export function formatLegalDate(iso: string, lang: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const [, year, month, day] = match;
  if (lang === 'ckb') {
    const digits = new Intl.NumberFormat('ar-IQ', { numberingSystem: 'arab', useGrouping: false });
    return `${digits.format(Number(day))} ${CKB_MONTHS[Number(month) - 1] ?? ''} ${digits.format(Number(year))}`;
  }
  try {
    return new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(Date.parse(`${iso}T12:00:00Z`));
  } catch {
    return iso;
  }
}
