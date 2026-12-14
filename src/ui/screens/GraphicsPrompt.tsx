import { useTranslation } from 'react-i18next';
import { gameCommands } from '../../game/state/GameStore';
import { useGameStore, useIsTouch } from '../hooks/useGameStore';

/** Asks a phone player once whether the game may use the phone's full graphics power (settings.phoneGraphics). */
export function GraphicsPrompt() {
  const { t } = useTranslation();
  const touch = useIsTouch();
  const ask = useGameStore((s) => s.settings.phoneGraphics === 'ask');
  // A tier forced by the URL (`?tier=`, probes and e2e) overrides phone graphics, so there is nothing to ask.
  if (!touch || !ask || new URLSearchParams(location.search).has('tier')) return null;
  return (
    <div className="gfx-prompt" role="dialog" aria-modal="true" aria-labelledby="gfx-prompt-title">
      <h2 id="gfx-prompt-title">{t('gfx_prompt.title')}</h2>
      <p>{t('gfx_prompt.body')}</p>
      <div className="gfx-prompt-actions">
        <button type="button" onClick={() => gameCommands.updateSettings({ phoneGraphics: 'saver' })}>
          {t('gfx_prompt.deny')}
        </button>
        <button
          type="button"
          className="primary"
          autoFocus
          onClick={() => gameCommands.updateSettings({ phoneGraphics: 'sharp' })}
        >
          {t('gfx_prompt.allow')}
        </button>
      </div>
    </div>
  );
}
