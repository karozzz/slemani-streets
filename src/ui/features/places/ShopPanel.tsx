import { useEffect, useMemo, useReducer, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_CHARACTER } from '../../../content/character';
import { outfitLockLevel, shopPrice, shopResult, type ShopKind } from '../../../content/shops';
import { featureCommands } from '../../../game/features/featureStore';
import { gameCommands } from '../../../game/state/GameStore';
import { useGameStore } from '../../hooks/useGameStore';
import { formatNumber } from '../../i18n';
import { AppearancePanel, ClothingPanel } from '../../onboarding/studio/panels';
import { studioReducer } from '../../onboarding/studio/model';
import './shop.css';
import { useReturnFocus } from '../../hooks/useReturnFocus';

/**
 * Tailor / barber (FEATURE_GAP #10): the studio's clothing or hair panel over the still world, the camera facing the
 * player. Every change previews on the player; Buy pays the difference, Leave puts the old look back.
 */
export function ShopPanel({ kind }: { kind: ShopKind }) {
  useReturnFocus();
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const cash = useGameStore((s) => s.combat?.cash ?? 0);
  // The look on entry (read once; the world stands still while the shop is open).
  const [before, setBefore] = useState(() => featureCommands.currentLook() ?? DEFAULT_CHARACTER);
  const [state, dispatch] = useReducer(studioReducer, before, (c) => ({ character: c, history: [], lastEdit: null }));
  const [note, setNote] = useState<'bought' | 'poor' | null>(null);
  const result = useMemo(() => shopResult(kind, before, state.character), [kind, before, state.character]);
  const price = shopPrice(kind, before, result);
  const level = useGameStore((s) => s.level);
  const lockedAt = outfitLockLevel(level, before, result);

  useEffect(() => {
    featureCommands.previewLook(result);
  }, [result]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      featureCommands.setShopOpen(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const buy = (): void => {
    if (featureCommands.buyLook(result, price)) {
      gameCommands.uiSound('confirm');
      setBefore(result);
      dispatch({ type: 'replace', character: result });
      setNote('bought');
    } else {
      gameCommands.uiSound('error');
      setNote('poor');
    }
  };

  return (
    <aside
      className="shop-panel"
      role="dialog"
      aria-modal="true"
      aria-label={t(`shop.${kind}.title`)}
      data-testid="shop"
    >
      <header className="shop-head">
        <h2>{t(`shop.${kind}.title`)}</h2>
        <p>{t(`shop.${kind}.hello`)}</p>
      </header>
      <div className="shop-body">
        {kind === 'tailor' ? (
          <ClothingPanel character={state.character} dispatch={dispatch} />
        ) : (
          <AppearancePanel character={state.character} dispatch={dispatch} />
        )}
      </div>
      <footer className="shop-foot">
        <p className="shop-price" data-testid="shop-price">
          {price > 0
            ? t('shop.price', { v: formatNumber(price, lang), cash: formatNumber(cash, lang) })
            : t('shop.noChange')}
        </p>
        {lockedAt > 0 && (
          <p className="shop-note poor" role="status" data-testid="shop-locked">
            {t('shop.locked', { level: formatNumber(lockedAt, lang) })}
          </p>
        )}
        {note && (
          <p className={`shop-note ${note}`} role="status">
            {t(note === 'bought' ? `shop.${kind}.thanks` : 'shop.poor')}
          </p>
        )}
        <div className="shop-buttons">
          <button
            type="button"
            className="shop-leave"
            data-testid="shop-leave"
            onClick={() => featureCommands.setShopOpen(null)}
          >
            {t('shop.leave')}
          </button>
          <button
            type="button"
            className="shop-undo"
            disabled={state.history.length === 0}
            onClick={() => dispatch({ type: 'undo' })}
          >
            {t('shop.undo')}
          </button>
          <button
            type="button"
            className="shop-buy"
            data-testid="shop-buy"
            disabled={price === 0 || lockedAt > 0}
            onClick={buy}
          >
            {t('shop.buy')}
          </button>
        </div>
      </footer>
    </aside>
  );
}
