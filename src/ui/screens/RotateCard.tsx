import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { screenHold } from '../../game/state/screenHold';
import { useFeatureStore } from '../features/useFeatureStore';
import { useGameStore } from '../hooks/useGameStore';
import { canFullscreen, holdScreenAwake, needsRotate, toggleFullscreen } from './screenMode';

function subscribeViewport(cb: () => void): () => void {
  const coarse = matchMedia('(pointer: coarse)');
  window.addEventListener('resize', cb);
  coarse.addEventListener('change', cb);
  return () => {
    window.removeEventListener('resize', cb);
    coarse.removeEventListener('change', cb);
  };
}

/** True while the viewport is an upright phone. */
export function useNeedsRotate(): boolean {
  return useSyncExternalStore(subscribeViewport, () =>
    needsRotate(window.innerWidth, window.innerHeight, matchMedia('(pointer: coarse)').matches),
  );
}

/**
 * While playing (mounted with the HUD): keeps the screen awake, and on an upright phone covers play with a card asking
 * to turn the phone; the game waits behind it (`screenHold`). Rendered into `body`, above every HUD piece. Menus
 * (pause, map, phone, feature panels) work upright, so the card steps aside while one is open.
 */
export function RotateCard() {
  const { t } = useTranslation('features');
  const upright = useNeedsRotate();
  const menu = useGameStore((s) => s.settingsOpen || s.mapOpen);
  const featureMenu = useFeatureStore((s) => s.phoneOpen || s.panel !== null || s.dominoesOpen);
  const rotate = upright && !menu && !featureMenu;
  const [fullscreen] = useState(canFullscreen);
  useEffect(() => holdScreenAwake(), []);
  useEffect(() => {
    screenHold.setState({ rotate });
    return () => screenHold.setState({ rotate: false });
  }, [rotate]);
  if (!rotate) return null;
  return createPortal(
    <div
      className="rotate-card"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="rotate-card-title"
      data-testid="rotate-card"
    >
      <svg className="rotate-icon" viewBox="0 0 64 64" aria-hidden="true">
        <rect x="22" y="8" width="20" height="36" rx="4" />
        <path d="M14 48a20 20 0 0 0 30 8M44 56l1-7-7 1" />
      </svg>
      <p id="rotate-card-title">{t('screen.rotate')}</p>
      {fullscreen && (
        <button type="button" className="rotate-fullscreen" onClick={() => void toggleFullscreen()}>
          {t('screen.fullscreen')}
        </button>
      )}
    </div>,
    document.body,
  );
}
