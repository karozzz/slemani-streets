import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { gameCommands } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { useGameStore } from '../../hooks/useGameStore';
import { FdButton } from '../primitives';
import { useInputDevice } from '../useInputDevice';

const SKIP_KEYS: ReadonlySet<string> = new Set(['Enter', 'NumpadEnter', 'Space', 'Escape']);
const NAMED_CHAPTERS = 8;

/**
 * The start of the game (ADR-030): cinematic bars over the establishing shot, the chapter card, and then a warm
 * line while the camera comes down to the player. Skippable at any moment (Enter, Space, Esc or the button).
 * With `intro === null` (Continue from the title) only the bars and Skip show during the short glide.
 */
export function IntroOverlay() {
  const { t, i18n } = useTranslation();
  const intro = useGameStore((s) => s.intro);
  const device = useInputDevice();
  const skipped = useRef(false);

  useEffect(() => {
    skipped.current = false;
    const onKey = (e: KeyboardEvent): void => {
      if (e.repeat || !SKIP_KEYS.has(e.code)) return;
      e.preventDefault();
      if (skipped.current) return;
      skipped.current = true;
      gameCommands.skipIntro();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const stage = intro?.stage ?? null;
  const chapter = intro?.chapter ?? 1;
  const ordinalKey = chapter >= 1 && chapter <= NAMED_CHAPTERS ? `intro.chapter${chapter}` : null;
  return (
    <div className="fd-intro" data-testid="intro" data-stage={stage ?? 'glide'}>
      <div className="fd-intro-bar fd-intro-bar-top" aria-hidden="true" />
      <div className="fd-intro-bar fd-intro-bar-bottom" aria-hidden="true" />
      {intro && (
        <div className={`fd-intro-card${stage === 'arrive' ? ' is-leaving' : ''}`} aria-live="polite">
          <p className="fd-intro-kicker">
            {ordinalKey ? t(ordinalKey) : t('intro.chapterN', { n: formatNumber(chapter, i18n.language) })}
          </p>
          <h2 className="fd-intro-title">{t(intro.titleKey)}</h2>
          <div className="fd-intro-rule" aria-hidden="true">
            <span className="fd-intro-gold" />
            <span className="fd-intro-tricolor">
              <i />
              <i />
              <i />
            </span>
          </div>
          <p className="fd-intro-place">{t('intro.location')}</p>
        </div>
      )}
      {stage === 'arrive' && (
        <p className="fd-intro-subtitle" role="status">
          {t('intro.arrive')}
        </p>
      )}
      <div className="fd-intro-skip">
        {device !== 'touch' && (
          <span className="fd-intro-hints" dir="ltr" aria-hidden="true">
            {device === 'gamepad' ? (
              <kbd className="fd-chip">A</kbd>
            ) : (
              <>
                <kbd className="fd-chip">{t('tips.chip.enter')}</kbd>
                <kbd className="fd-chip">{t('tips.chip.esc')}</kbd>
              </>
            )}
          </span>
        )}
        <FdButton
          variant="ghost"
          sound="back"
          className="fd-intro-skip-btn"
          data-testid="intro-skip"
          onClick={() => {
            if (skipped.current) return;
            skipped.current = true;
            gameCommands.skipIntro();
          }}
        >
          {t('intro.skip')}
          <svg
            className="fd-intro-chevron"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d="m9 6 6 6-6 6" />
          </svg>
        </FdButton>
      </div>
    </div>
  );
}
