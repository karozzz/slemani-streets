import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { featureCommands } from '../../../game/features/featureStore';
import { homeCommands } from '../../../game/features/modules/homes';
import { gameCommands } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { PanelFrame } from '../FeatureUi';
import './home.css';

/** A home's door (G13): buy it, or at your own door rest until morning / evening and choose it as the start. */
export default function HomePanel() {
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const [view, setView] = useState(() => homeCommands.view());
  const [note, setNote] = useState<string | null>(null);
  if (!view) return null;
  const { home } = view;
  const refresh = (): void => setView(homeCommands.view());

  const buy = (): void => {
    const r = homeCommands.buy();
    gameCommands.uiSound(r === 'ok' ? 'confirm' : 'error');
    setNote(r === 'ok' ? 'home.bought' : `home.refuse.${r}`);
    refresh();
  };
  const rest = (until: 'morning' | 'evening'): void => {
    if (!homeCommands.rest(until)) return;
    gameCommands.uiSound('confirm');
    featureCommands.closePanel();
  };

  return (
    <PanelFrame title={t(view.owned ? 'home.yours' : 'home.forSale')} testId="home-panel">
      <p className="home-name">{t(home.nameKey)}</p>
      {view.owned ? (
        <div className="home-actions">
          <button type="button" data-testid="home-rest-morning" onClick={() => rest('morning')}>
            {t('home.restMorning')}
          </button>
          <button type="button" data-testid="home-rest-evening" onClick={() => rest('evening')}>
            {t('home.restEvening')}
          </button>
          <button
            type="button"
            className="home-toggle"
            aria-pressed={view.startHere}
            data-testid="home-start-here"
            onClick={() => {
              homeCommands.toggleStart();
              refresh();
            }}
          >
            <span className="home-check" aria-hidden="true" />
            {t('home.startHere')}
          </button>
          <p className="home-hint" data-testid="home-pantry">
            {t('home.pantry', { n: formatNumber(view.pantry, lang), max: formatNumber(view.pantryMax, lang) })}
          </p>
          <button
            type="button"
            data-testid="home-stock"
            disabled={view.carried === 0 || view.pantry >= view.pantryMax}
            onClick={() => {
              homeCommands.stock();
              gameCommands.uiSound('confirm');
              refresh();
            }}
          >
            {t('home.stock')}
          </button>
          <p className="home-hint">{t('home.lieLowHint')}</p>
        </div>
      ) : (
        <div className="home-actions">
          <p className="home-price">
            {t('home.cash', { v: formatNumber(view.cash, lang) })}
            {home.level > 1 && ` · ${t('home.level', { n: formatNumber(home.level, lang) })}`}
          </p>
          <button type="button" data-testid="home-buy" disabled={view.buy === 'level'} onClick={buy}>
            {t('home.buy', { price: formatNumber(home.price, lang) })}
          </button>
        </div>
      )}
      {note && (
        <p className="home-note" role="status" data-testid="home-note">
          {t(note, { n: formatNumber(home.level, lang) })}
        </p>
      )}
    </PanelFrame>
  );
}
