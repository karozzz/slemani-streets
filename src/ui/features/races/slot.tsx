import { useEffect } from 'react';
import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { raceCommands, raceHud } from '../../../game/features/modules/races';
import { featureStore } from '../../../game/features/featureStore';
import { gameStore } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { raceClock } from './clock';
import '../features.css';
import './races.css';

const RESULT_MS = 9000;

/** The running time trial (countdown, checkpoint count, clock) and the result card after it. */
export default function RaceSlot() {
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const hud = useStore(raceHud);
  const running = hud.route !== null;

  useEffect(() => {
    if (!running) return;
    // Escape ends the run instead of pausing, like the other activities' Escape. On `document` while bubbling: an
    // open dialog's capture handler on `window` has already taken its own Escape, and this runs before the pause
    // menu's `window` listener, which must not see it.
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'Escape' || e.repeat) return;
      const g = gameStore.getState();
      // Photo mode's own Escape (exit photo) listens on `window` behind this one: leave it that key.
      if (g.session !== 'playing' || g.settingsOpen || g.mapOpen || featureStore.getState().photoMode) return;
      e.preventDefault();
      e.stopPropagation();
      raceCommands.stop();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [running]);

  const result = hud.result;
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => {
      if (raceHud.getState().result === result) raceHud.setState({ result: null });
    }, RESULT_MS);
    return () => window.clearTimeout(timer);
  }, [result]);

  if (hud.route) {
    const go = hud.phase === 'running' && hud.tenths < 10;
    return (
      <div className="feat-chip race-chip" role="status" data-testid="race-chip">
        <b>{t(`races.route.${hud.route}`)}</b>
        {hud.phase === 'countdown' ? (
          <strong className="race-count" aria-live="assertive">
            {formatNumber(hud.countdown, lang)}
          </strong>
        ) : (
          <>
            <strong className="race-count">{go ? t('races.go') : raceClock(hud.tenths, lang)}</strong>
            <span>
              {t('races.checkpoint', { n: formatNumber(hud.checkpoint, lang), total: formatNumber(hud.total, lang) })}
            </span>
          </>
        )}
      </div>
    );
  }
  if (!result) return null;
  const medalKey = ['races.medal.none', 'races.medal.bronze', 'races.medal.silver', 'races.medal.gold'][result.medal];
  return (
    <div className={`feat-chip race-chip race-result m${result.medal}`} role="status" data-testid="race-result">
      <b>{t(`races.route.${result.route}`)}</b>
      <strong>{raceClock(Math.round(result.cs / 10), lang)}</strong>
      <span>{t(medalKey ?? 'races.medal.none')}</span>
      <span>
        {result.newBest
          ? t('races.newBest')
          : t('races.best', { time: raceClock(Math.round(result.bestCs / 10), lang) })}
      </span>
      {result.cash > 0 && <em>{t('unit.cash', { v: formatNumber(result.cash, lang) })}</em>}
      <button
        type="button"
        className="race-retry"
        data-testid="race-retry"
        onClick={() => {
          raceHud.setState({ result: null });
          raceCommands.retry(result.route);
        }}
      >
        {t('races.retry')}
      </button>
    </div>
  );
}
