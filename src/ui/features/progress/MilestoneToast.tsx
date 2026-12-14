import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MILESTONES } from '../../../content/features';
import { featureStore } from '../../../game/features/featureStore';
import { gameCommands } from '../../../game/state/GameStore';
import { Badge } from '../Badge';
import { useFeatureStore } from '../useFeatureStore';
import '../features.css';

const SHOW_MS = 4200;

/** A milestone unlock card that slides in at the side for a few seconds. */
export function MilestoneToast() {
  const { t } = useTranslation('features');
  const unlock = useFeatureStore((s) => s.unlock);
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (!unlock) return;
    gameCommands.uiSound('confirm');
    const timer = window.setTimeout(() => {
      setExpired(unlock.id);
      // Shown once: a remount (Quit to title → Continue) must not replay it.
      if (featureStore.getState().unlock === unlock) featureStore.setState({ unlock: null });
    }, SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [unlock]);
  if (!unlock || expired === unlock.id) return null;
  const m = MILESTONES.find((x) => x.id === unlock.milestone);
  if (!m) return null;
  return (
    <div className="feat-toast" role="status" data-testid="milestone-toast" key={unlock.id}>
      <span className="feat-badge on">
        <Badge id={m.badge} size={28} />
      </span>
      <span className="feat-toast-text">
        <span className="feat-toast-kind">{t('milestone.toast')}</span>
        <strong>{t(`milestone.${m.id}.title`)}</strong>
      </span>
    </div>
  );
}
