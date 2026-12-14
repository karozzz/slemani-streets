import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { gameCommands, type SaveSummary } from '../../game/state/GameStore';
import { useGameStore } from '../hooks/useGameStore';
import { formatNumber, LANGUAGES } from '../i18n';
import { formatAgo, formatDuration } from './format';
import { openPage } from './frontStore';
import { FdButton, Logo, uiSound, useArrowNav } from './primitives';
import { GAME_VERSION } from '../../content/credits';

function stagger(i: number): CSSProperties {
  return { '--i': i } as CSSProperties;
}

function ContinueCard({ save }: { readonly save: SaveSummary }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [now] = useState(() => Date.now());
  const chapter =
    save.chapter !== null && save.chapterTitleKey !== null
      ? t('front.chapterOf', { n: formatNumber(save.chapter, lang), title: t(save.chapterTitleKey) })
      : t('front.storyComplete');
  return (
    <span className="fd-menu-card" data-testid="continue-card">
      <bdi className="fd-menu-who">{save.characterName}</bdi>
      <span className="fd-menu-chapter">{chapter}</span>
      <span className="fd-menu-stats">
        <span>{t('front.played', { time: formatDuration(save.playSeconds, t, lang) })}</span>
        {save.savedAt !== null && <span>{t('front.lastSaved', { ago: formatAgo(save.savedAt, now, t, lang) })}</span>}
      </span>
    </span>
  );
}

function LanguageChip() {
  const { t, i18n } = useTranslation();
  return (
    <div className="fd-lang" role="radiogroup" aria-label={t('lang.label')} data-testid="title-language">
      {LANGUAGES.map((l) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={i18n.language === l}
          lang={l}
          data-value={l}
          className={i18n.language === l ? 'on' : ''}
          onClick={() => {
            uiSound('select');
            void i18n.changeLanguage(l);
          }}
        >
          {t(`lang.${l}`)}
        </button>
      ))}
    </div>
  );
}

/**
 * The main menu over the live flyover. `inert` while a page, dialog or the settings panel is on top; when that
 * closes, focus returns to the item that opened it.
 */
export function TitleScreen({ covered }: { readonly covered: boolean }) {
  const { t } = useTranslation();
  const save = useGameStore((s) => s.save);
  const settingsOpen = useGameStore((s) => s.settingsOpen);
  const { ref: rootRef, onKeyDown: onArrowKey } = useArrowNav();
  const opener = useRef<HTMLElement | null>(null);
  const wasCovered = useRef(false);
  const hasSave = save !== null;
  const covering = covered || settingsOpen;

  // Declared first: effects run in order, and the opener must win over the menu's default focus below.
  useEffect(() => {
    // Back to the menu item that opened the page or settings, unless the page already gave focus back to its opener
    // (the account chip opens pages too, and it is not a menu item).
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (wasCovered.current && !covering && lost && opener.current?.isConnected)
      opener.current.focus({ preventScroll: true });
    if (!covering) opener.current = null;
    wasCovered.current = covering;
  }, [covering]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || covering) return;
    // Only when nothing has focus: a page that closes gives focus back to its opener (e.g. the account chip).
    const focused = document.activeElement;
    if (!focused || focused === document.body)
      root.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
  }, [hasSave, covering, rootRef]);

  useEffect(() => {
    if (!settingsOpen) return undefined;
    const frame = requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[data-testid="settings-close"]')?.focus({ preventScroll: true }),
    );
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      uiSound('back');
      gameCommands.setSettingsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKey);
    };
  }, [settingsOpen]);

  const remember = (e: { currentTarget: HTMLElement }): void => {
    opener.current = e.currentTarget;
  };
  const startNew = (e: { currentTarget: HTMLElement }): void => {
    remember(e);
    if (save) openPage('confirmNew');
    else gameCommands.newGame();
  };

  return (
    <div
      ref={rootRef}
      className="fd-title"
      data-testid="title"
      inert={covering}
      aria-hidden={covering ? true : undefined}
      onKeyDown={(e) => {
        onArrowKey(e);
        if (e.key === 'Escape') e.preventDefault();
      }}
    >
      <div className="fd-title-scrim" aria-hidden="true" />
      <main className="fd-title-main">
        <div className="fd-rise" style={stagger(0)}>
          <Logo />
        </div>
        <nav className="fd-menu" aria-label={t('front.menu')}>
          {save && (
            <div className="fd-rise" style={stagger(1)}>
              <FdButton
                variant="menu"
                className="is-primary has-card"
                sound="confirm"
                data-autofocus
                data-testid="menu-continue"
                onClick={() => gameCommands.continueGame()}
              >
                <span className="fd-menu-title">{t('front.continue')}</span>
                <ContinueCard save={save} />
              </FdButton>
            </div>
          )}
          <div className="fd-rise" style={stagger(2)}>
            <FdButton
              variant="menu"
              className={save ? undefined : 'is-primary'}
              sound="select"
              data-autofocus={save ? undefined : true}
              data-testid="menu-new"
              onClick={startNew}
            >
              <span className="fd-menu-title">{t('front.newGame')}</span>
            </FdButton>
          </div>
          <div className="fd-rise" style={stagger(3)}>
            <FdButton
              variant="menu"
              data-testid="menu-settings"
              onClick={(e) => {
                remember(e);
                gameCommands.setSettingsOpen(true);
              }}
            >
              <span className="fd-menu-title">{t('front.settings')}</span>
            </FdButton>
          </div>
          <div className="fd-rise" style={stagger(4)}>
            <FdButton
              variant="menu"
              data-testid="menu-credits"
              onClick={(e) => {
                remember(e);
                openPage('credits');
              }}
            >
              <span className="fd-menu-title">{t('front.credits')}</span>
            </FdButton>
          </div>
        </nav>
      </main>
      <footer className="fd-title-foot">
        <span className="fd-version">{t('front.version', { version: GAME_VERSION })}</span>
        <LanguageChip />
      </footer>
    </div>
  );
}
