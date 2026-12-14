import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFeatureStore } from '../useFeatureStore';
import '../features.css';

const SHOW_MS = 4000;

/** A module's `host.notify` line (a level perk, the car failing) for a few seconds. */
export function NoticeChip() {
  const { t } = useTranslation('features');
  const notice = useFeatureStore((s) => s.notice);
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setExpired(notice.id), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice || expired === notice.id) return null;
  return (
    <div className="feat-chip" role="status" data-testid="notice-chip" key={notice.id}>
      <span>{t(notice.key, notice.params)}</span>
    </div>
  );
}
