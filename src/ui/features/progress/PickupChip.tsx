import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PICKUP_RULES } from '../../../content/pickups';
import { featureStore } from '../../../game/features/featureStore';
import { gameCommands } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { useFeatureStore } from '../useFeatureStore';
import '../features.css';

const SHOW_MS = 2400;

/** Short chip when a pickup is taken: "Glass of tea · +25 health" (tea adds a warm word). */
export function PickupChip() {
  const { t, i18n } = useTranslation('features');
  const pickup = useFeatureStore((s) => s.pickup);
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (!pickup) return;
    gameCommands.uiSound('select');
    const timer = window.setTimeout(() => {
      setExpired(pickup.id);
      if (featureStore.getState().pickup === pickup) featureStore.setState({ pickup: null });
    }, SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [pickup]);
  if (!pickup || expired === pickup.id) return null;
  const rule = PICKUP_RULES[pickup.kind];
  const lang = i18n.language;
  const gain =
    rule.armor > 0
      ? t('pickup.armor', { v: formatNumber(rule.armor, lang) })
      : t('pickup.health', { v: formatNumber(rule.health, lang) });
  return (
    <div className={`feat-chip ${pickup.kind}`} role="status" data-testid="pickup-chip" key={pickup.id}>
      <strong>{t(`pickup.${pickup.kind}`)}</strong>
      <span>{gain}</span>
      {pickup.kind === 'tea' && <em>{t('pickup.teaLine')}</em>}
    </div>
  );
}
