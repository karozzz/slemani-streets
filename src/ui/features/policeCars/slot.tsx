import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { policeCarsHud } from '../../../game/features/modules/policeCars';
import './policeCars.css';

/** "Police car nearby" for screen readers (the radar shows the chevrons), and the one-time line-of-sight tip. */
export default function PoliceCarsSlot() {
  const { t } = useTranslation('features');
  const near = useStore(policeCarsHud, (s) => s.near);
  const tip = useStore(policeCarsHud, (s) => s.tip);
  return (
    <>
      <p className="police-cars-sr" role="status" data-testid="police-car-near">
        {near ? t('policeCars.near') : ''}
      </p>
      {tip && (
        <p className="police-cars-tip" role="status" data-testid="police-car-tip">
          {t('policeCars.tip')}
        </p>
      )}
    </>
  );
}
