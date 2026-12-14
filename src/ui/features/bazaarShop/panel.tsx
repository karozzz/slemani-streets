import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SHOP_CARRY_MAX, SHOP_GOODS, type ShopGood, type ShopGoodId } from '../../../content/bazaarShop';
import { bazaarShopCommands, type BazaarShopView } from '../../../game/features/modules/bazaarShop';
import { gameCommands } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { PanelFrame } from '../FeatureUi';
// The food stall's purchase list, same look and targets.
import '../food/food.css';

/** The bazaar shop's counter: four goods with price and effect; the shopkeeper answers each sale. */
export default function BazaarShopPanel() {
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const [view, setView] = useState(() => bazaarShopCommands.view());
  const [line, setLine] = useState(view.closed ? 'bazaarShop.refuse.closed' : 'bazaarShop.hello');

  const buy = (id: ShopGoodId): void => {
    const r = bazaarShopCommands.buy(id);
    if (!r) return;
    setView(bazaarShopCommands.view());
    gameCommands.uiSound(r.ok ? 'confirm' : 'error');
    setLine(r.ok ? 'bazaarShop.thanks' : `bazaarShop.refuse.${r.reason}`);
  };

  const effect = (good: ShopGood, v: BazaarShopView): string =>
    good.id === 'spices' || good.id === 'tea_pack'
      ? t('bazaarShop.held', { v: formatNumber(v.held[good.id], lang), max: formatNumber(SHOP_CARRY_MAX, lang) })
      : t('food.heal', { v: formatNumber(good.health, lang) });

  const title = bazaarShopCommands.roomKey ? t(bazaarShopCommands.roomKey, { ns: 'common' }) : t('bazaarShop.invite');
  return (
    <PanelFrame title={title} testId="bazaar-shop-panel">
      <p className="food-status">
        <span>{t('food.health', { v: formatNumber(Math.round(view.health), lang) })}</span>
        <span>{t('food.cash', { v: formatNumber(view.cash, lang) })}</span>
      </p>
      <ul className="food-menu">
        {SHOP_GOODS.map((good) => (
          <li key={good.id}>
            <button
              type="button"
              className="food-item"
              data-testid={`shop-buy-${good.id}`}
              disabled={view.closed}
              onClick={() => buy(good.id)}
            >
              <span className="food-name">{t(good.nameKey)}</span>
              <span className="food-heal">{effect(good, view)}</span>
              <span className="food-price">{t('food.price', { price: formatNumber(good.price, lang) })}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="food-line" role="status" aria-live="polite" data-testid="bazaar-shop-line">
        {t(line)}
      </p>
    </PanelFrame>
  );
}
