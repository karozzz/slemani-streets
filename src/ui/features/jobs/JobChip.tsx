import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { featureStore } from '../../../game/features/featureStore';
import { formatNumber } from '../../i18n';
import { useFeatureStore } from '../useFeatureStore';
import '../features.css';

const SHOW_MS = 7000;

function clock(seconds: number, lang: string): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${formatNumber(m, lang)}:${s < 10 ? formatNumber(0, lang) : ''}${formatNumber(s, lang)}`;
}

/** The running side job (title, goal, distance, timer) and the latest job line (fare's words, payout, why it ended). */
export function JobChip() {
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const job = useFeatureStore((s) => s.job);
  const note = useFeatureStore((s) => s.jobNote);
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => {
      setExpired(note.id);
      if (featureStore.getState().jobNote === note) featureStore.setState({ jobNote: null });
    }, SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [note]);
  const isPay = note?.key.startsWith('job.paid.') === true;
  const isLine = note?.key.startsWith('job.taxi.') === true;
  return (
    <>
      {job && (
        <div className={`feat-chip feat-job ${job.kind}`} role="status" data-testid="job-chip">
          <b>{t(`job.title.${job.kind}`)}</b>
          <strong>
            {t(job.goalKey, {
              place: job.placeKey ? t(job.placeKey, { ns: 'common' }) : '',
              n: formatNumber(job.step, lang),
              total: formatNumber(job.total, lang),
            })}
          </strong>
          {job.distance > 0 && <span>{t('event.distance', { v: formatNumber(job.distance, lang) })}</span>}
          {job.timeLeft !== null && <span data-testid="job-timer">{clock(job.timeLeft, lang)}</span>}
        </div>
      )}
      {note && expired !== note.id && (
        <div
          className={`feat-chip feat-job-note${isPay ? ' pay' : ''}${isLine ? ' line' : ''}`}
          role="status"
          data-testid="job-note"
          key={note.id}
        >
          <em>
            {t(note.key, {
              amount: t('unit.cash', { v: formatNumber(note.amount, lang) }),
              extra: t('unit.cash', { v: formatNumber(note.extra, lang) }),
              level: formatNumber(note.amount, lang),
            })}
          </em>
          {note.bonus > 0 && (
            <span data-testid="job-streak">
              {t('job.streak', {
                n: formatNumber(note.streak, lang),
                bonus: t('unit.cash', { v: formatNumber(note.bonus, lang) }),
              })}
            </span>
          )}
        </div>
      )}
    </>
  );
}
