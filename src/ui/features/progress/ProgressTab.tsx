import { useTranslation } from 'react-i18next';
import { MILESTONES, STAT_DEFS } from '../../../content/features';
import { milestoneShown, statShown } from '../../../game/features/moduleRegistry';

/** Rows whose feature module is not in this build stay hidden (a stat nobody writes, a milestone nobody reaches). */
const STATS_SHOWN = STAT_DEFS.filter((d) => statShown(d));
const MILESTONES_SHOWN = MILESTONES.filter((m) => milestoneShown(m));
import { PAGES_PER_POET, POETS } from '../../../content/poemPages';
import { formatNumber } from '../../i18n';
import { Badge } from '../Badge';
import { formatStat } from '../format';
import { useFeatureStore } from '../useFeatureStore';
import '../features.css';

/** Pause menu "My Slemani" tab: lifetime stats and Slemani Milestones (ADR-036). */
export function ProgressTab() {
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const stats = useFeatureStore((s) => s.stats);
  const unlocked = useFeatureStore((s) => s.milestones);
  const minutes = useFeatureStore((s) => s.playMinutes);
  const pages = useFeatureStore((s) => s.pages);
  const done = new Set(unlocked);
  const hours = Math.floor(minutes / 60);
  const playTime = `${formatNumber(hours, lang)}:${formatNumber(minutes % 60, lang).padStart(2, formatNumber(0, lang))}`;
  return (
    <div className="feat-progress" data-testid="progress-tab">
      <section aria-labelledby="feat-stats-h">
        <h3 id="feat-stats-h" className="feat-h">
          {t('progress.stats')}
        </h3>
        <dl className="feat-stats">
          <div className="feat-stat">
            <dt>{t('progress.playTime')}</dt>
            <dd>{playTime}</dd>
          </div>
          {STATS_SHOWN.map((d) => (
            <div className="feat-stat" key={d.id} data-stat={d.id}>
              <dt>{t(`stats.${d.id}`)}</dt>
              <dd>{formatStat(stats[d.id] ?? 0, d.format, lang, (k, o) => t(k, o))}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section aria-labelledby="feat-album-h">
        <h3 id="feat-album-h" className="feat-h">
          {t('progress.album')} <span className="feat-count">{t('progress.albumHint')}</span>
        </h3>
        <ul className="feat-album">
          {POETS.map((p) => {
            const n = pages[p.id] ?? 0;
            return (
              <li key={p.id} className={n > 0 ? 'on' : ''} data-poet={p.id} data-pages={n}>
                <strong>{n > 0 ? t(`poet.${p.id}.name`) : t('progress.unknownPoet')}</strong>
                <span
                  className="feat-pips"
                  aria-label={t('page.count', { n: formatNumber(n, lang), total: formatNumber(PAGES_PER_POET, lang) })}
                >
                  {Array.from({ length: PAGES_PER_POET }, (_, i) => (
                    <i key={i} className={i < n ? 'on' : ''} />
                  ))}
                </span>
                {n > 0 && <span className="feat-album-line">{t(`poet.${p.id}.line`)}</span>}
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-labelledby="feat-ms-h">
        <h3 id="feat-ms-h" className="feat-h">
          {t('progress.milestones')}{' '}
          <span className="feat-count">
            {t('progress.unlocked', {
              done: formatNumber(MILESTONES_SHOWN.filter((m) => done.has(m.id)).length, lang),
              total: formatNumber(MILESTONES_SHOWN.length, lang),
            })}
          </span>
        </h3>
        <ul className="feat-milestones">
          {MILESTONES_SHOWN.map((m) => {
            const on = done.has(m.id);
            return (
              <li key={m.id} className={on ? 'on' : ''} data-milestone={m.id} data-unlocked={on}>
                <span className="feat-badge">
                  <Badge id={m.badge} />
                </span>
                <span className="feat-ms-text">
                  <strong>{t(`milestone.${m.id}.title`)}</strong>
                  <span>{t(`milestone.${m.id}.text`)}</span>
                </span>
                {!on && <span className="feat-locked">{t('progress.locked')}</span>}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
