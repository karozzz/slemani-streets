import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { featureStore } from '../../../game/features/featureStore';
import { gameCommands } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { useFeatureStore } from '../useFeatureStore';
import '../features.css';

const SHOW_MS = 6000;

/** What a street person says (name and line) for a few seconds; the errand goal with its live distance below. */
export function EventChip() {
  const { t, i18n } = useTranslation('features');
  const speech = useFeatureStore((s) => s.eventSpeech);
  const goal = useFeatureStore((s) => s.eventGoal);
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (!speech) return;
    gameCommands.uiSound('select');
    const timer = window.setTimeout(() => {
      setExpired(speech.id);
      if (featureStore.getState().eventSpeech === speech) featureStore.setState({ eventSpeech: null });
    }, SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [speech]);
  return (
    <>
      {speech && expired !== speech.id && (
        <div className="feat-chip feat-speech" role="status" data-testid="event-speech" key={speech.id}>
          {speech.nameKey && <strong>{t(speech.nameKey)}</strong>}
          <em>{t(speech.lineKey)}</em>
        </div>
      )}
      {goal && (
        <div className="feat-chip feat-goal" role="status" data-testid="event-goal">
          <strong>{t(goal.goalKey)}</strong>
          <span>{t('event.distance', { v: formatNumber(goal.distance, i18n.language) })}</span>
        </div>
      )}
    </>
  );
}
