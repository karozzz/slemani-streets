import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { virtualControls } from '../../engine/input/VirtualControls';
import { featureCommands } from '../../game/features/featureStore';
import { gameCommands } from '../../game/state/GameStore';
import { FollowChip } from '../features/followAd/FollowChip';
import { useGameStore } from '../hooks/useGameStore';
import { canFullscreen, isFullscreen, toggleFullscreen } from '../screens/screenMode';

/** Small inline icons (no icon font or CDN). */
const ICONS = {
  settings:
    'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm8.6 2.1-1.9-.4a7 7 0 0 0-.7-1.7l1.1-1.6-1.9-1.9-1.6 1.1a7 7 0 0 0-1.7-.7L13.5 3.4h-3l-.4 1.9a7 7 0 0 0-1.7.7L6.8 4.9 4.9 6.8 6 8.4a7 7 0 0 0-.7 1.7l-1.9.4v3l1.9.4a7 7 0 0 0 .7 1.7l-1.1 1.6 1.9 1.9 1.6-1.1a7 7 0 0 0 1.7.7l.4 1.9h3l.4-1.9a7 7 0 0 0 1.7-.7l1.6 1.1 1.9-1.9-1.1-1.6a7 7 0 0 0 .7-1.7l1.9-.4Z',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 2.2 6 2v11.6l-6-2V6.2Z',
  fly: 'M2 13l9-3V4.5a1.5 1.5 0 0 1 3 0V10l9 3v2l-9-2v4.5l2.5 2V21L12 20l-4.5 1v-1.5l2.5-2V13l-9 2Z',
  land: 'M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm-7 18a7 7 0 0 1 14 0Z',
  eye: 'M12 6C6.5 6 3 12 3 12s3.5 6 9 6 9-6 9-6-3.5-6-9-6Zm0 9.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z',
  reset: 'M12 5V2L7 6l5 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7Z',
  fullscreen: 'M4 4h6v2H6v4H4V4Zm10 0h6v6h-2V6h-4V4ZM4 14h2v4h4v2H4v-6Zm14 0h2v6h-6v-2h4v-4Z',
  exitFullscreen: 'M8 4h2v6H4V8h4V4Zm6 0h2v4h4v2h-6V4ZM4 14h6v6H8v-4H4v-2Zm10 0h6v2h-4v4h-2v-6Z',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm0 3v13h8V5H8Zm3 14.5h2v1h-2Z',
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Fullscreen on / off where the browser allows it (not on iPhone Safari or in the installed app); also asks for a
 * landscape lock. A refused request leaves the button as it was. */
function FullscreenButton() {
  const { t } = useTranslation('features');
  const [on, setOn] = useState(isFullscreen);
  useEffect(() => {
    const sync = (): void => setOn(isFullscreen());
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);
  const label = t(on ? 'screen.exitFullscreen' : 'screen.fullscreen');
  return (
    <button
      type="button"
      data-testid="fullscreen-toggle"
      title={label}
      aria-label={label}
      aria-pressed={on}
      onClick={() => void toggleFullscreen()}
    >
      <Icon name={on ? 'exitFullscreen' : 'fullscreen'} />
    </button>
  );
}

/** Compact icon bar (top end): follow, settings, map, camera view, fly, and reset while driving. */
export function TopBar() {
  const { t } = useTranslation();
  const mode = useGameStore((s) => s.mode);
  const view = useGameStore((s) => s.settings.view);
  // Flying off is fast travel: not mid-mission or while wanted (the game explains with a toast).
  const flyBlocked = useGameStore((s) => s.flyBlock !== null && s.mode !== 'fly');
  const [fullscreen] = useState(canFullscreen);
  return (
    <nav className="top-bar" aria-label={t('settings.title')}>
      <FollowChip compact />
      {mode === 'drive' && (
        <button
          type="button"
          title={t('touch.reset')}
          aria-label={t('touch.reset')}
          onClick={() => (virtualControls.reset = true)}
        >
          <Icon name="reset" />
        </button>
      )}
      {mode === 'foot' && (
        <button
          type="button"
          data-testid="view-toggle"
          title={t(view === 'first' ? 'settings.viewThird' : 'settings.viewFirst')}
          aria-label={t(view === 'first' ? 'settings.viewThird' : 'settings.viewFirst')}
          aria-pressed={view === 'first'}
          onClick={() => (virtualControls.toggleView = true)}
        >
          <Icon name="eye" />
        </button>
      )}
      <button
        type="button"
        data-testid="mode-toggle"
        aria-disabled={flyBlocked}
        className={flyBlocked ? 'blocked' : undefined}
        title={mode === 'fly' ? t('mode.land') : t('mode.fly')}
        aria-label={mode === 'fly' ? t('mode.land') : t('mode.fly')}
        onClick={() => (virtualControls.toggleMode = true)}
      >
        <Icon name={mode === 'fly' ? 'land' : 'fly'} />
      </button>
      <button
        type="button"
        data-testid="open-map"
        title={t('map.open')}
        aria-label={t('map.open')}
        onClick={() => gameCommands.setMapOpen(true)}
      >
        <Icon name="map" />
      </button>
      <button
        type="button"
        data-testid="open-phone"
        title={t('phone.title', { ns: 'features' })}
        aria-label={t('phone.title', { ns: 'features' })}
        onClick={() => featureCommands.setPhoneOpen(true)}
      >
        <Icon name="phone" />
      </button>
      {fullscreen && <FullscreenButton />}
      <button
        type="button"
        data-testid="open-settings"
        title={t('settings.title')}
        aria-label={t('settings.title')}
        onClick={() => gameCommands.setSettingsOpen(true)}
      >
        <Icon name="settings" />
      </button>
    </nav>
  );
}
