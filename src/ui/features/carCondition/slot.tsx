import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { carStatus } from '../../../game/features/modules/carCondition';
import './carCondition.css';

/** The roadside patch running: a labelled progress bar (G09). */
export default function PatchProgress() {
  const { t } = useTranslation('features');
  const patching = useStore(carStatus, (s) => s.patching);
  if (patching === null) return null;
  return (
    <div className="car-patch" role="status" data-testid="car-patch">
      <span>{t('carCondition.patching')}</span>
      <progress max={1} value={patching} aria-label={t('carCondition.patching')} />
    </div>
  );
}
