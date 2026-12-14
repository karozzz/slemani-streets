import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { carStatus } from '../../game/features/modules/carCondition';
import { formatNumber } from '../i18n';
import { useGameStore } from '../hooks/useGameStore';
import '../features/carCondition/carCondition.css';

const SEGMENTS = 4;

export function Speedometer() {
  const { t, i18n } = useTranslation();
  const speed = useGameStore((s) => s.speedKmh);
  const gear = useGameStore((s) => s.gear);
  const gearLabel = gear < 0 ? t('hud.reverse') : gear === 0 ? t('hud.neutral') : formatNumber(gear, i18n.language);
  return (
    <div className="speedo" data-testid="speedo">
      <span className="speedo-value" data-testid="speed">
        {formatNumber(Math.round(speed), i18n.language)}
      </span>
      <span className="speedo-unit">{t('hud.speed')}</span>
      <span className="speedo-gear">
        {t('hud.gear')} {gearLabel}
      </span>
      <ConditionGauge />
    </div>
  );
}

/** Backlog G09: the car's condition as four wrench segments (one per 25 points), blinking once it limps. */
function ConditionGauge() {
  const { t, i18n } = useTranslation('features');
  const condition = useStore(carStatus, (s) => s.condition);
  const stage = useStore(carStatus, (s) => s.stage);
  const lit = Math.ceil(condition / (100 / SEGMENTS));
  return (
    <span
      className="car-gauge"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={condition}
      aria-label={t('carCondition.gauge', { n: formatNumber(condition, i18n.language) })}
      data-testid="car-condition"
      data-condition={condition}
      data-stage={stage}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M10.6 1.2a4 4 0 0 0-4.9 5.1L1.3 10.7a1.5 1.5 0 0 0 2.1 2.1l4.4-4.4a4 4 0 0 0 5.1-4.9l-2.3 2.3-2-.4-.4-2z" />
      </svg>
      {Array.from({ length: SEGMENTS }, (_, i) => (
        <i key={i} className={i < lit ? 'on' : ''} />
      ))}
    </span>
  );
}
