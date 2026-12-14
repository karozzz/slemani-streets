import { useEffect } from 'react';
import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { DAY_LIST } from '../../../content/dayList';
import { keyBindings } from '../../../engine/input/bindings';
import { STAT_DEFS } from '../../../content/features';
import { featureCommands } from '../../../game/features/featureStore';
import { listCommands, listView, type ListRow } from '../../../game/features/modules/dayList';
import { formatNumber } from '../../i18n';
import { PanelFrame } from '../FeatureUi';
import { formatStat } from '../format';
import './list.css';

/** Welcome list / Today's list (G05): rows with progress, "Show me", the reward and the days-in-a-row count. */
export default function ListPanel() {
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const view = useStore(listView);

  useEffect(() => {
    // The list key (J unless rebound) opens the sheet through the game; while it is open the game ignores feature
    // keys, so the same key closes it here.
    const onKey = (e: KeyboardEvent): void => {
      if (!keyBindings.list.includes(e.code) || e.repeat) return;
      e.preventDefault();
      featureCommands.closePanel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const amount = (r: ListRow, v: number): string => {
    const format = STAT_DEFS.find((d) => d.id === r.stat)?.format ?? 'count';
    return formatStat(v, format === 'km' ? 'km' : 'count', lang, t);
  };
  const welcome = view.mode === 'welcome';
  const finished = view.done === view.rows.length;

  return (
    <PanelFrame title={t(welcome ? 'list.welcomeTitle' : 'list.todayTitle')} testId="list-panel">
      <p className="list-lead">
        {welcome
          ? t('list.welcomeLead', { v: formatNumber(DAY_LIST.welcomeReward, lang) })
          : t('list.todayLead', { v: formatNumber(DAY_LIST.allDoneBonus, lang) })}
      </p>
      <ol className="list-rows">
        {view.rows.map((r) => (
          <li key={r.id} className={`list-row${r.done ? ' is-done' : ''}`} data-testid={`list-row-${r.id}`}>
            <span className="list-mark" aria-hidden="true" />
            <span className="list-text">
              <span className="list-task">{t(`list.task.${r.id}`)}</span>
              <span className="list-meta">
                {r.done
                  ? t('list.done')
                  : r.amount > 1
                    ? t('list.progress', { v: amount(r, r.progress), of: amount(r, r.amount) })
                    : t('list.todo')}
                {r.reward > 0 && ` · ${t('list.reward', { v: formatNumber(r.reward, lang) })}`}
              </span>
            </span>
            {r.showMe && !r.done && (
              <button
                type="button"
                className="list-show"
                data-testid={`list-show-${r.id}`}
                onClick={() => r.showMe && listCommands.showMe(r.showMe)}
              >
                {t('list.showMe')}
              </button>
            )}
          </li>
        ))}
      </ol>
      {!welcome && (
        <p className="list-foot" role="status">
          {finished && <span>{t('list.allDone')}</span>}
          {view.streak > 0 && <span>{t('list.streak', { n: formatNumber(view.streak, lang) })}</span>}
        </p>
      )}
    </PanelFrame>
  );
}
