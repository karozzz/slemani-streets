import { describe, expect, it } from 'vitest';
import type { AccountNotice } from '../../src/game/state/GameStore';
import {
  AVATAR_TONES,
  avatarTone,
  canSignIn,
  initials,
  noticeView,
  syncView,
} from '../../src/ui/onboarding/account/helpers';
import {
  contactEmail,
  formatLegalDate,
  LEGAL_EFFECTIVE_DATE,
  legalSections,
  parseLegalBody,
} from '../../src/ui/onboarding/account/legal';
import en from '../../public/locales/en/common.json';
import ckb from '../../public/locales/ckb/common.json';
import ar from '../../public/locales/ar/common.json';

describe('initials', () => {
  it('uses the first letters of the first two words', () => {
    expect(initials('Dilan Ahmad Rashid', null)).toBe('DA');
    expect(initials('dilan', null)).toBe('D');
  });
  it('works for Arabic script and falls back to the email', () => {
    expect(initials('دیلان ئەحمەد', null)).toBe('دئ');
    expect(initials(null, 'sara.k@example.com')).toBe('SK');
    expect(initials('  ', null)).toBe('?');
  });
});

describe('avatarTone', () => {
  it('is stable and within the palette', () => {
    expect(avatarTone('a@b.c')).toBe(avatarTone('a@b.c'));
    for (const seed of ['', 'x', 'dilan@example.com', 'سارا']) {
      const tone = avatarTone(seed);
      expect(tone).toBeGreaterThanOrEqual(0);
      expect(tone).toBeLessThan(AVATAR_TONES);
    }
  });
});

const NOTICES: readonly AccountNotice[] = [
  'signedIn',
  'signedOut',
  'cancelled',
  'failed',
  'unavailable',
  'offline',
  'cloudDown',
  'deleted',
  'erased',
  'imported',
];

function lookup(tree: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], tree);
}

describe('notices', () => {
  it('map every notice to a translated message in every language', () => {
    for (const n of NOTICES) {
      const { key } = noticeView(n);
      for (const tree of [en, ckb, ar]) expect(typeof lookup(tree, key), `${n} ${key}`).toBe('string');
    }
  });
  it('treat failures as warnings and successes as success', () => {
    expect(noticeView('failed').tone).toBe('warn');
    expect(noticeView('cloudDown').tone).toBe('warn');
    expect(noticeView('deleted').tone).toBe('success');
    expect(noticeView('cancelled').tone).toBe('info');
  });
});

describe('sync and sign-in availability', () => {
  it('reads the sync state', () => {
    expect(syncView({ state: 'saving', at: null })).toBe('saving');
    expect(syncView({ state: 'error', at: 5 })).toBe('error');
    expect(syncView({ state: 'saved', at: 5 })).toBe('saved');
    expect(syncView({ state: 'saved', at: null })).toBe('idle');
    expect(syncView({ state: 'local', at: null })).toBe('idle');
  });
  it('allows sign-in only when accounts are ready', () => {
    expect(canSignIn('ready')).toBe(true);
    for (const s of ['none', 'offline', 'error'] as const) expect(canSignIn(s)).toBe(false);
  });
});

describe('legal text', () => {
  it('has numbered sections plus contact, each with a title and body in every language', () => {
    for (const doc of ['privacy', 'terms'] as const) {
      const sections = legalSections(doc);
      expect(sections.at(-1)).toBe('contact');
      for (const tree of [en, ckb, ar]) {
        for (const id of sections) {
          const base = `legal.${doc}.${id}`;
          expect(typeof lookup(tree, `${base}.title`), base).toBe('string');
          if (id === 'contact') {
            expect(typeof lookup(tree, `${base}.bodyEmail`)).toBe('string');
            expect(typeof lookup(tree, `${base}.bodyNoEmail`)).toBe('string');
          } else expect(typeof lookup(tree, `${base}.body`), base).toBe('string');
        }
      }
    }
  });
  it('has an ISO effective date', () => {
    expect(LEGAL_EFFECTIVE_DATE).toBe('2026-11-08');
    expect(formatLegalDate(LEGAL_EFFECTIVE_DATE, 'en')).toContain('2026');
  });
  it('splits paragraphs and bullet lists', () => {
    const blocks = parseLegalBody('One\nstill one\n\nIntro:\n\n- a\n- b\n\n\n');
    expect(blocks).toEqual([
      { kind: 'p', text: 'One still one' },
      { kind: 'p', text: 'Intro:' },
      { kind: 'ul', items: ['a', 'b'] },
    ]);
  });
  it('accepts only a plausible contact address', () => {
    expect(contactEmail('privacy@example.com')).toBe('privacy@example.com');
    expect(contactEmail('  hi@example.org ')).toBe('hi@example.org');
    expect(contactEmail('')).toBeNull();
    expect(contactEmail('not an email')).toBeNull();
    expect(contactEmail(undefined)).toBeNull();
  });
});
