import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { featureCommands } from '../../../game/features/featureStore';
import { JOB_KINDS } from '../../../content/jobs';
import { DAILY_GOAL, dailyJob, jobUnlockLevel, localDay } from '../../../content/progression';
import { useFeatureStore } from '../useFeatureStore';
import { gameCommands, tipEvents } from '../../../game/state/GameStore';
import { setLastTab } from '../../screens/pauseTabs';
import { formatNumber } from '../../i18n';
import { useGameStore } from '../../hooks/useGameStore';
import { phoneContacts, phoneMessages } from './phoneData';
import { currentDay, eventsOnDay } from '../../../game/features/cityCalendar';
import { RACE_ROUTES } from '../../../content/races';
import { FEATURE_MODULE_IDS } from '../../../game/features/moduleIds';
import { raceBests, raceCommands } from '../../../game/features/modules/races';
import { raceClock } from '../races/clock';
import { useStore } from 'zustand';
import './phone.css';
import { useReturnFocus } from '../../hooks/useReturnFocus';

type App = 'home' | 'messages' | 'contacts' | 'jobs' | 'races';

/** App icons: original line art (24 × 24, currentColor). */
const ICONS = {
  messages: 'M4 5h16v11H9l-5 4V5Zm4 4h8M8 12h5',
  contacts: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9a6 6 0 0 1 12 0M16 8h5M16 12h5M18 16h3',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14',
  camera: 'M4 8h3l1.5-2h7L17 8h3v11H4V8Zm8 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z',
  slemani: 'M3 20h18M5 20V10l4-3 4 3v10M13 20v-7l3-2 3 2v7M8 13h2M8 16h2',
  jobs: 'M5 16V11l2-5h10l2 5v5M5 16h14M5 16v3h3v-3M16 16v3h3v-3M8 11h8M10 4h4',
  races: 'M12 21a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm0-7 3-3M10 3h4M12 3v4',
  back: 'M15 5l-7 7 7 7',
} as const;

function Glyph({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

/** The phone (FEATURE_GAP #7): an original handset over the paused game with a few apps. */
export function Phone() {
  useReturnFocus();
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const cash = useGameStore((s) => s.combat?.cash ?? null);
  const job = useFeatureStore((s) => s.job);
  const [app, setApp] = useState<App>('home');
  const [calling, setCalling] = useState<string | null>(null);
  // Read once when the phone opens; the game is paused behind it, so nothing changes meanwhile.
  const [completed] = useState(() => featureCommands.completedMissions());
  const firstRef = useRef<HTMLButtonElement>(null);
  const level = useGameStore((s) => s.level);
  const day = localDay();
  const today = dailyJob(day);
  const jobDay = useFeatureStore((s) => s.jobDay);
  const doneToday = jobDay && jobDay.day === day ? jobDay.done : 0;
  const messages = phoneMessages(completed);
  const contacts = phoneContacts(completed);
  const bests = useStore(raceBests);

  useEffect(() => {
    firstRef.current?.focus();
  }, [app]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'Escape' && e.code !== 'KeyT') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === 'Escape' && app !== 'home') setApp('home');
      else featureCommands.setPhoneOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [app]);

  const close = (): void => featureCommands.setPhoneOpen(false);
  const open = (a: App): void => {
    gameCommands.uiSound('select');
    setCalling(null);
    setApp(a);
    if (a === 'jobs') tipEvents.jobsApp++;
    if (a === 'races') tipEvents.racesApp++;
  };
  const launch = (fn: () => void): void => {
    gameCommands.uiSound('select');
    close();
    fn();
  };

  let body: ReactNode;
  if (app === 'messages') {
    body = (
      <ul className="phone-list" data-testid="phone-messages">
        {messages.length === 0 && <li className="phone-empty">{t('phone.noMessages')}</li>}
        {messages.map((m) => (
          <li key={m.id} className={m.textKey === 'phone.msgNext' ? 'unread' : ''}>
            <strong>{t(m.fromKey, { ns: 'common' })}</strong>
            <span>{t(m.textKey, { title: t(m.titleKey, { ns: 'common' }) })}</span>
          </li>
        ))}
      </ul>
    );
  } else if (app === 'contacts') {
    body = (
      <ul className="phone-list" data-testid="phone-contacts">
        {contacts.map((c) => (
          <li key={c.id} className="phone-contact">
            <span className="phone-avatar" aria-hidden="true">
              {t(c.nameKey, { ns: 'common' }).slice(0, 1)}
            </span>
            <strong>{t(c.nameKey, { ns: 'common' })}</strong>
            <button type="button" onClick={() => setCalling(c.id)}>
              {t('phone.call')}
            </button>
            {calling === c.id && (
              <span className="phone-calling" role="status">
                {t('phone.busy', { name: t(c.nameKey, { ns: 'common' }) })}
              </span>
            )}
          </li>
        ))}
      </ul>
    );
  } else if (app === 'races') {
    const medals = ['races.medal.none', 'races.medal.bronze', 'races.medal.silver', 'races.medal.gold'];
    body = (
      <div className="phone-jobs" data-testid="phone-races">
        {RACE_ROUTES.map((r, i) => {
          const best = bests[r.id];
          return (
            <button
              key={r.id}
              type="button"
              ref={i === 0 ? firstRef : undefined}
              className="phone-job"
              data-testid={`race-start-${r.id}`}
              onClick={() => launch(() => raceCommands.start(r.id))}
            >
              <strong>{t(`races.route.${r.id}`)}</strong>
              <span>
                {best && best.cs > 0
                  ? t('races.best', { time: raceClock(Math.round(best.cs / 10), lang) })
                  : t('races.noBest')}
              </span>
              {best && best.medal > 0 && <em>{t(medals[best.medal] ?? 'races.medal.none')}</em>}
            </button>
          );
        })}
      </div>
    );
  } else if (app === 'jobs') {
    body = (
      <div className="phone-jobs" data-testid="phone-jobs">
        {job ? (
          <>
            <p role="status">{t(`job.title.${job.kind}`)}</p>
            <button
              type="button"
              ref={firstRef}
              className="phone-job-end"
              data-testid="job-end"
              onClick={() => launch(() => featureCommands.endJob())}
            >
              {t('job.end')}
            </button>
          </>
        ) : (
          <>
            <p className="phone-job-goal" data-testid="job-daily-goal">
              {t(doneToday >= DAILY_GOAL.jobs ? 'job.dailyGoal.done' : 'job.dailyGoal.todo', {
                done: formatNumber(Math.min(doneToday, DAILY_GOAL.jobs), lang),
                goal: formatNumber(DAILY_GOAL.jobs, lang),
                bonus: t('unit.cash', { v: formatNumber(DAILY_GOAL.bonus, lang) }),
              })}
            </p>
            {JOB_KINDS.map((kind, i) => {
              const need = jobUnlockLevel(kind);
              const locked = level < need;
              return (
                <button
                  key={kind}
                  type="button"
                  ref={i === 0 ? firstRef : undefined}
                  className={`phone-job ${kind}`}
                  data-testid={`job-start-${kind}`}
                  aria-disabled={locked}
                  onClick={() => launch(() => featureCommands.startJob(kind))}
                >
                  <strong>{t(`job.start.${kind}`)}</strong>
                  <span>{t(`job.about.${kind}`)}</span>
                  {locked ? (
                    <em>{t('job.locked', { level: formatNumber(need, lang) })}</em>
                  ) : (
                    kind === today && <em>{t('job.today')}</em>
                  )}
                </button>
              );
            })}
          </>
        )}
      </div>
    );
  } else {
    const apps: Array<{ id: string; icon: keyof typeof ICONS; run: () => void }> = [
      { id: 'messages', icon: 'messages', run: () => open('messages') },
      { id: 'contacts', icon: 'contacts', run: () => open('contacts') },
      { id: 'jobs', icon: 'jobs', run: () => open('jobs') },
      ...(FEATURE_MODULE_IDS.has('races') ? [{ id: 'races', icon: 'races' as const, run: () => open('races') }] : []),
      { id: 'map', icon: 'map', run: () => launch(() => gameCommands.setMapOpen(true)) },
      { id: 'camera', icon: 'camera', run: () => launch(() => featureCommands.enterPhoto()) },
      {
        id: 'slemani',
        icon: 'slemani',
        run: () =>
          launch(() => {
            setLastTab('progress');
            gameCommands.setSettingsOpen(true);
          }),
      },
    ];
    const onToday = eventsOnDay(currentDay());
    body = (
      <>
        <p className="phone-today" data-testid="phone-today">
          <strong>{t('city.today.title')}</strong>
          <span>{onToday.length > 0 ? onToday.map((e) => t(e.todayKey)).join(' ') : t('city.today.none')}</span>
        </p>
        <div className="phone-grid">
          {apps.map((a, i) => (
            <button
              key={a.id}
              ref={i === 0 ? firstRef : undefined}
              type="button"
              className="phone-app"
              data-testid={`phone-app-${a.id}`}
              onClick={a.run}
            >
              <span className={`phone-icon ${a.id}`}>
                <Glyph name={a.icon} />
              </span>
              <span>{t(a.id === 'races' ? 'races.app' : `phone.app.${a.id}`)}</span>
            </button>
          ))}
        </div>
      </>
    );
  }

  return (
    <div className="phone-scrim" onClick={close} data-testid="phone-scrim">
      <div
        className="phone"
        role="dialog"
        aria-modal="true"
        aria-label={t('phone.title')}
        data-testid="phone"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="phone-status">
          <span>{t('phone.carrier')}</span>
          {cash !== null && <span>{t('unit.cash', { v: formatNumber(cash, lang) })}</span>}
        </div>
        <div className="phone-head">
          {app !== 'home' ? (
            <button
              type="button"
              ref={firstRef}
              className="phone-back"
              aria-label={t('phone.back')}
              onClick={() => setApp('home')}
            >
              <Glyph name="back" />
            </button>
          ) : (
            <span className="phone-back-space" />
          )}
          <h2>{app === 'home' ? t('phone.title') : t(app === 'races' ? 'races.app' : `phone.app.${app}`)}</h2>
        </div>
        <div className="phone-body">{body}</div>
        <button
          type="button"
          className="phone-home"
          aria-label={t('phone.close')}
          data-testid="phone-close"
          onClick={close}
        />
      </div>
    </div>
  );
}
