import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BRAND_INTRO, brandIntroSeconds } from '../../../content/brandIntro';

const SEEN_KEY = 'shar.brand.seen';
const MODIFIER_KEYS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);

function readSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Storage blocked: the full card simply shows again next time.
  }
}

/**
 * "Made by Outlier Devs" studio card (ADR-032), with its makers as equals side by side: full screen over the loading splash while the city loads behind it; the
 * wordmark draws itself in, then everything crossfades away. Any click, tap or key skips it (the site link opens in
 * a new tab without skipping). Reduced motion: a plain fade.
 */
export function BrandIntro({ onDone, gameReady }: { readonly onDone: () => void; readonly gameReady: boolean }) {
  const { t } = useTranslation();
  const [seconds] = useState(() => brandIntroSeconds(BRAND_INTRO, readSeen()));
  const [skipped, setLeaving] = useState(false);
  // The card never holds the player back: it goes as soon as the game is ready (the owner: "open super fast").
  const leaving = skipped || gameReady;
  useEffect(() => {
    markSeen();
    const leave = window.setTimeout(() => setLeaving(true), seconds * 1000);
    return () => window.clearTimeout(leave);
  }, [seconds]);

  useEffect(() => {
    if (!leaving) return undefined;
    const end = window.setTimeout(onDone, BRAND_INTRO.fade * 1000);
    return () => window.clearTimeout(end);
  }, [leaving, onDone]);

  useEffect(() => {
    // Capture phase, and the key is swallowed: the title may already sit behind the card with its first button
    // focused, and the key (or gamepad A, which nav.ts sends as Enter) that skips the card must not also press it.
    // Tab, modifiers and Enter on the site link pass through; F-keys still reach the browser.
    const passes = (e: KeyboardEvent): boolean =>
      e.key === 'Tab' ||
      MODIFIER_KEYS.has(e.key) ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.key === 'Enter' && e.target instanceof Element && e.target.closest('.fd-brand-site') !== null);
    const swallow = (e: KeyboardEvent): void => {
      e.stopPropagation();
      if (!/^F\d+$/.test(e.key)) e.preventDefault();
    };
    const onDown = (e: KeyboardEvent): void => {
      if (passes(e)) return;
      swallow(e);
      setLeaving(true);
    };
    const onUp = (e: KeyboardEvent): void => {
      if (!passes(e)) swallow(e);
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
    };
  }, []);

  return (
    <div
      className={`fd-brand${leaving ? ' leaving' : ''}${seconds < BRAND_INTRO.full ? ' short' : ''}`}
      style={{ ['--fd-brand-fade' as string]: `${BRAND_INTRO.fade}s` }}
      role="region"
      aria-label={`${t('brand.madeBy')} ${BRAND_INTRO.studio}: ${BRAND_INTRO.makers.map((m) => m.name).join(', ')}`}
      data-testid="brand-intro"
      onPointerDown={() => setLeaving(true)}
    >
      <div className="fd-brand-glow" aria-hidden="true" />
      <div className="fd-brand-stack" dir="ltr">
        <p className="fd-brand-made" dir="auto">
          {t('brand.madeBy')}
        </p>
        <svg className="fd-brand-word" viewBox="0 0 1240 170" role="img" aria-label={BRAND_INTRO.studio}>
          <text x="620" y="132" textAnchor="middle" className="fd-brand-stroke">
            {BRAND_INTRO.studio}
          </text>
          <text x="620" y="132" textAnchor="middle" className="fd-brand-fill">
            {BRAND_INTRO.studio}
          </text>
        </svg>
        <ul className="fd-brand-makers">
          {BRAND_INTRO.makers.map((maker) => (
            <li key={maker.name} className="fd-brand-maker">
              <span className="fd-brand-maker-name">{maker.name}</span>
              <a
                className="fd-brand-site"
                href={maker.siteUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="brand-link"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {maker.site}
              </a>
            </li>
          ))}
        </ul>
      </div>
      <p className="fd-brand-hint" aria-hidden="true">
        {t('brand.skipHint')}
      </p>
    </div>
  );
}
