import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { stopCard } from '../../../game/features/modules/policeStop';
import { formatNumber } from '../../i18n';
import './policeStop.css';

/**
 * The level-one stop (G15): the officers' call with what to do and how long is left, then the fine card. A status
 * region, so screen readers hear the call and the fine; the waiting meter is a native <meter> with its own label.
 */
export default function PoliceStopCard() {
  const { t, i18n } = useTranslation('features');
  const card = useStore(stopCard, (s) => s.card);
  if (card.kind === 'idle') return null;
  if (card.kind === 'fined') {
    return (
      <section className="police-stop police-stop--fined" role="status" data-testid="police-fined">
        <p className="police-stop__title">{t(card.amount > 0 ? 'policeStop.fined' : 'policeStop.warned')}</p>
        {card.amount > 0 && (
          <p className="police-stop__sub">
            {t('policeStop.finedSub', { amount: formatNumber(card.amount, i18n.language) })}
          </p>
        )}
      </section>
    );
  }
  return (
    <section className="police-stop" role="status" data-testid="police-stop" data-fifths={card.fifths}>
      <p className="police-stop__title">{t('policeStop.call')}</p>
      <p className="police-stop__sub">{t(card.inCar ? 'policeStop.holdCar' : 'policeStop.holdFoot')}</p>
      <meter className="police-stop__meter" min={0} max={5} value={card.fifths} aria-label={t('policeStop.waiting')} />
    </section>
  );
}
