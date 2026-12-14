import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PAGES_PER_POET, POETS } from '../../../content/poemPages';
import { featureStore } from '../../../game/features/featureStore';
import { gameCommands } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { Badge } from '../Badge';
import { useFeatureStore } from '../useFeatureStore';
import '../features.css';

const SHOW_MS = 6500;

/** "Poem page found": the poet's name, century and one line about them. */
export function PageCard() {
  const { t, i18n } = useTranslation('features');
  const page = useFeatureStore((s) => s.page);
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (!page) return;
    gameCommands.uiSound('confirm');
    const timer = window.setTimeout(() => {
      setExpired(page.id);
      if (featureStore.getState().page === page) featureStore.setState({ page: null });
    }, SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [page]);
  if (!page || expired === page.id) return null;
  const poet = POETS.find((p) => p.id === page.poet);
  if (!poet) return null;
  const lang = i18n.language;
  return (
    <div className="feat-page-card" role="status" data-testid="page-card" key={page.id}>
      <span className="feat-badge on">
        <Badge id="page" size={26} />
      </span>
      <span className="feat-page-text">
        <span className="feat-toast-kind">
          {t('page.found')} ·{' '}
          {t('page.count', { n: formatNumber(page.found, lang), total: formatNumber(PAGES_PER_POET, lang) })}
        </span>
        <strong>
          {t(`poet.${poet.id}.name`)}{' '}
          <span className="feat-years">{t('poet.century', { n: formatNumber(poet.century, lang) })}</span>
        </strong>
        <span>{t(`poet.${poet.id}.line`)}</span>
      </span>
    </div>
  );
}
