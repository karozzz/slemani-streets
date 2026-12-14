import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FOOD_ITEMS, FOOD_TUNING, type FoodItemId } from '../../../content/food';
import { foodCommands } from '../../../game/features/modules/food';
import { gameCommands } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { PanelFrame } from '../FeatureUi';
import './food.css';

type Phase = { kind: 'menu' } | { kind: 'eating'; item: FoodItemId } | { kind: 'said'; key: string };

/** A food stall (G01): three dishes with price and health; eating takes a moment, then the seller speaks. */
export default function FoodPanel() {
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const [view, setView] = useState(() => foodCommands.view());
  const [phase, setPhase] = useState<Phase>(() =>
    view.closed ? { kind: 'said', key: 'food.refuse.closed' } : { kind: 'menu' },
  );

  useEffect(() => {
    if (phase.kind !== 'eating') return;
    const id = setTimeout(() => {
      setView(foodCommands.view());
      setPhase({ kind: 'said', key: 'food.thanks' });
    }, FOOD_TUNING.eatSeconds * 1000);
    return () => clearTimeout(id);
  }, [phase]);

  const buy = (id: FoodItemId): void => {
    const r = foodCommands.buy(id);
    if (!r) return;
    setView(foodCommands.view());
    if (r.ok) {
      gameCommands.uiSound('confirm');
      setPhase({ kind: 'eating', item: id });
    } else {
      gameCommands.uiSound('error');
      setPhase({ kind: 'said', key: `food.refuse.${r.reason}` });
    }
  };

  const eating = phase.kind === 'eating';
  return (
    <PanelFrame
      title={foodCommands.roomKey ? t(foodCommands.roomKey, { ns: 'common' }) : t('food.title')}
      testId="food-panel"
    >
      <p className="food-status">
        <span>{t('food.health', { v: formatNumber(Math.round(view.health), lang) })}</span>
        <span>{t('food.cash', { v: formatNumber(view.cash, lang) })}</span>
      </p>
      <ul className="food-menu">
        {FOOD_ITEMS.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="food-item"
              data-testid={`food-buy-${item.id}`}
              disabled={eating || view.closed}
              onClick={() => buy(item.id)}
            >
              <span className="food-name">{t(item.nameKey)}</span>
              <span className="food-heal">
                {item.health >= view.maxHealth
                  ? t('food.healFull')
                  : t('food.heal', { v: formatNumber(item.health, lang) })}
              </span>
              <span className="food-price">{t('food.price', { price: formatNumber(item.price, lang) })}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="food-line" role="status" aria-live="polite" data-testid="food-line">
        {eating ? (
          <span className="food-eating">{t('food.eating')}</span>
        ) : phase.kind === 'said' ? (
          t(phase.key)
        ) : (
          t('food.hello')
        )}
      </p>
    </PanelFrame>
  );
}
