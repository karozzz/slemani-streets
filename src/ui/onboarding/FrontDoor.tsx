import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { gameCommands, gameStore } from '../../game/state/GameStore';
import { useGameStore } from '../hooks/useGameStore';
import { FollowChip } from '../features/followAd/FollowChip';
import { AccountChip } from './account/AccountChip';
import { BrandIntro } from './brand/BrandIntro';
import { AccountPage } from './account/AccountPage';
import { ImportDialog } from './account/ImportDialog';
import { LegalPage } from './account/LegalPage';
import { NoticeToast } from './account/NoticeToast';
import { SignInPage } from './account/SignInPage';
import { CreditsPage } from './CreditsPage';
import { IntroOverlay } from './intro/IntroOverlay';
import { closePage, currentPage, frontStore, resetPages } from './frontStore';
import { startGamepadNav } from './nav';
import { Dialog, FdButton } from './primitives';
import { Splash } from './Splash';
import { Studio } from './studio/Studio';
import { TitleScreen } from './TitleScreen';
import { TutorialTips } from './tips/TutorialTips';

const SPLASH_FADE_MS = 450;

/** Keeps the splash mounted for its fade-out after `active` ends, so the title never appears over a blank screen. */
function useSplashPresence(active: boolean, fade: boolean): { mounted: boolean; leaving: boolean } {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (active) return undefined;
    const timer = window.setTimeout(() => setExpired(true), SPLASH_FADE_MS);
    return () => {
      window.clearTimeout(timer);
      setExpired(false);
    };
  }, [active]);
  return { mounted: active || (fade && !expired), leaving: !active };
}

/**
 * Everything before (and at) the start of play (ADR-032): splash with honest progress, title over the flyover with
 * its pages, account screens, character studio, intro, and the black curtain for cuts. Gameplay HUD is not here.
 */
export function FrontDoor() {
  const { t } = useTranslation();
  const curtain = useGameStore((s) => s.curtain);
  const phase = useGameStore((s) => s.phase);
  const session = useGameStore((s) => s.session);
  const errorKey = useGameStore((s) => s.errorKey);
  const page = useSyncExternalStore(frontStore.subscribe, () => currentPage());
  const splash = useSplashPresence(
    errorKey === null && (phase === 'boot' || phase === 'loading' || session === 'checking'),
    session === 'title',
  );
  const onTitle = phase === 'ready' && session === 'title';
  // The studio card plays once per page load, over the splash, while loading carries on behind it. Probes skip it
  // unless the front door is on (`?probe&front`).
  const [brand, setBrand] = useState(() => {
    const q = new URLSearchParams(location.search);
    return !q.has('probe') || q.has('front');
  });
  const endBrand = useCallback(() => setBrand(false), []);
  useEffect(() => {
    if (session !== 'title') resetPages();
  }, [session]);
  useEffect(
    () =>
      startGamepadNav(() => {
        const { session, phase, settingsOpen, mapOpen } = gameStore.getState();
        return phase !== 'ready' || session !== 'playing' || settingsOpen || mapOpen;
      }),
    [],
  );
  return (
    <div className="fd-root">
      {onTitle && <TitleScreen covered={page !== 'menu'} />}
      {(onTitle || phase === 'boot' || phase === 'loading') && (
        <div className="fd-top-end">
          <FollowChip />
          {onTitle && <AccountChip />}
        </div>
      )}
      {onTitle && page === 'credits' && <CreditsPage onBack={closePage} />}
      {onTitle && page === 'account' && <AccountPage />}
      {onTitle && page === 'signin' && <SignInPage />}
      {onTitle && (page === 'privacy' || page === 'terms') && <LegalPage doc={page} />}
      {onTitle && page === 'confirmNew' && (
        <Dialog
          title={t('front.confirmNew.title')}
          testId="confirm-new"
          onCancel={closePage}
          actions={
            <>
              <FdButton
                variant="ghost"
                sound="back"
                data-autofocus
                data-testid="confirm-new-cancel"
                onClick={closePage}
              >
                {t('front.confirmNew.cancel')}
              </FdButton>
              <FdButton
                variant="primary"
                sound="confirm"
                data-testid="confirm-new-start"
                onClick={() => {
                  closePage();
                  gameCommands.newGame();
                }}
              >
                {t('front.confirmNew.confirm')}
              </FdButton>
            </>
          }
        >
          <p>{t('front.confirmNew.body')}</p>
        </Dialog>
      )}
      {phase === 'ready' && session === 'create' && <Studio />}
      {phase === 'ready' && session === 'intro' && <IntroOverlay />}
      {phase === 'ready' && session === 'playing' && <TutorialTips />}
      {splash.mounted && <Splash leaving={splash.leaving} />}
      {brand && errorKey === null && (
        <BrandIntro onDone={endBrand} gameReady={phase === 'ready' && session !== 'checking'} />
      )}
      {(session === 'title' || session === 'checking') && <NoticeToast />}
      <ImportDialog />
      <div className={`fd-curtain${curtain ? ' on' : ''}`} aria-hidden="true" data-testid="curtain" />
    </div>
  );
}
