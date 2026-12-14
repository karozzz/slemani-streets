import { useTranslation } from 'react-i18next';
import { useGameStore } from '../hooks/useGameStore';

/** Fast-travel cover: goes dark at once, shows the destination and streaming progress, then fades back in. */
export function TravelOverlay() {
  const { t } = useTranslation();
  const travel = useGameStore((s) => s.travel);
  const progress = useGameStore((s) => s.travelProgress);
  const label = useGameStore((s) => s.travelLabel);
  const active = travel !== 'idle';
  return (
    <div
      className={`travel-overlay${active ? ' active' : ''}`}
      role="status"
      aria-hidden={!active}
      data-testid={active ? 'travel-overlay' : undefined}
    >
      <p className="travel-title">{t('map.travelling')}</p>
      <p className="travel-dest">{label ? t(label) : t('map.pickedPoint')}</p>
      <div className="travel-bar" aria-hidden="true">
        <div style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} />
      </div>
    </div>
  );
}
