import { PromptKey } from '../../hud/PromptKey';
import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { listCommands, listView } from '../../../game/features/modules/dayList';
import { useIsTouch } from '../../hooks/useGameStore';
import { formatNumber } from '../../i18n';
import './list.css';

/** The list chip under the heat meter: "Welcome to Slemani 2/6" or "Today 1/3"; opens the sheet (also J, D-pad left). */
export default function ListChip() {
  const { t, i18n } = useTranslation('features');
  const view = useStore(listView);
  const touch = useIsTouch();
  if (view.rows.length === 0) return null;
  const count = `${formatNumber(view.done, i18n.language)}/${formatNumber(view.rows.length, i18n.language)}`;
  const title = t(view.mode === 'welcome' ? 'list.welcomeTitle' : 'list.todayTitle');
  const finished = view.done === view.rows.length;
  return (
    <button
      type="button"
      className={`list-chip${finished ? ' is-done' : ''}`}
      data-testid="list-chip"
      aria-label={t('list.chipLabel', { title, count })}
      onClick={() => listCommands.open()}
    >
      <span className="list-chip-icon" aria-hidden="true" />
      <span className="list-chip-title">{title}</span>
      <span className="list-chip-count">{count}</span>
      {!touch && <PromptKey action="list" className="list-chip-key" />}
    </button>
  );
}
