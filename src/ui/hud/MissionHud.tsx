import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { speech } from '../../engine/audio/Speech';
import { VOICE_OVERRIDE_PREFIX } from '../../engine/audio/voiceLines';
import { STORY } from '../../content/missions';
import { CHAPTER_CARD_MS, gameCommands } from '../../game/state/GameStore';
import { formatNumber } from '../i18n';
import { useGameStore, useIsTouch } from '../hooks/useGameStore';
import { stackPop, type GainPop } from '../../content/feedbackFx';
import { cashChange, countUpValue, formatCashDelta } from './hudFeedback';

const CASH_POP_MS = 1400;
const COUNT_UP_MS = 650;

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The latest change of `value` as a floating popup; quick gains of one sign stack into one growing popup. */
function useGainPop(value: number | null): GainPop | null {
  const baseline = useRef<number | null>(null);
  const [pop, setPop] = useState<GainPop | null>(null);
  useEffect(() => {
    const delta = cashChange(baseline.current, value);
    baseline.current = value;
    if (delta === null) return;
    const show = setTimeout(() => setPop((p) => stackPop(p, delta, performance.now())), 0);
    return () => clearTimeout(show);
  }, [value]);
  useEffect(() => {
    if (!pop) return;
    const hide = setTimeout(() => setPop(null), CASH_POP_MS);
    return () => clearTimeout(hide);
  }, [pop]);
  return pop;
}

/** Cash amount: counts up/down to new values (rAF writes the text node directly) and floats a +/- delta. */
function CashDisplay({ cash, lng }: { cash: number | null; lng: string }) {
  const { t } = useTranslation();
  const amount = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  const counted = useRef(false);
  const pop = useGainPop(cash);
  const currency = t('hud.currency');

  useLayoutEffect(() => {
    const el = amount.current;
    if (!el || cash === null) return;
    const from = shown.current;
    if (!counted.current || prefersReducedMotion() || from === cash) {
      counted.current = true;
      shown.current = cash;
      el.textContent = formatNumber(cash, lng);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const value = countUpValue(from, cash, (now - start) / COUNT_UP_MS);
      shown.current = value;
      el.textContent = formatNumber(value, lng);
      if (value !== cash) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [cash, lng]);

  return (
    <span className="cash" data-testid="cash">
      <span ref={amount} /> {currency}
      {pop && (
        <span key={`${pop.id}:${pop.delta}`} className={`cash-pop ${pop.delta < 0 ? 'down' : 'up'}`} aria-hidden="true">
          {formatCashDelta(pop.delta, lng, currency)}
        </span>
      )}
    </span>
  );
}

/** Level badge, XP bar and money (top start). */
export function StatusChip() {
  const { t, i18n } = useTranslation();
  const level = useGameStore((s) => s.level);
  const xp = useGameStore((s) => s.xpProgress);
  const cash = useGameStore((s) => (s.combat ? s.combat.cash : null));
  const xpPop = useGainPop(useGameStore((s) => s.xpTotal));
  // Keyed on the level-up toast, not the level, so a save loading (1 -> saved level) does not pulse.
  const levelUpId = useGameStore((s) => (s.toast && s.toast.level > 0 ? s.toast.id : 0));
  const [pulseId, setPulseId] = useState(0);
  if (levelUpId > 0 && levelUpId !== pulseId) setPulseId(levelUpId);
  const lng = i18n.language;
  return (
    <div className="status-chip" data-testid="status">
      {/* Remounts per level-up so the pulse plays once (the toast says it in words). */}
      <span
        key={pulseId}
        className={pulseId > 0 ? 'level-badge pulse' : 'level-badge'}
        title={t('hud.level', { level: formatNumber(level, lng) })}
      >
        {formatNumber(level, lng)}
      </span>
      {xpPop && xpPop.delta > 0 && (
        <span key={`${xpPop.id}:${xpPop.delta}`} className="xp-pop" aria-hidden="true">
          +{formatNumber(xpPop.delta, lng)} {t('hud.xp')}
        </span>
      )}
      <span className="status-main">
        <CashDisplay cash={cash} lng={lng} />
        <span className="xp-bar" role="meter" aria-label={t('hud.xp')} aria-valuenow={Math.round(xp * 100)}>
          <span style={{ transform: `scaleX(${xp})` }} />
        </span>
      </span>
    </div>
  );
}

function PhoneIcon() {
  return (
    <svg className="dialogue-phone" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
      <path
        fill="currentColor"
        d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.6a1 1 0 0 1-.25 1z"
      />
    </svg>
  );
}

/** Speaker name + line; click / F / E continues. Lines are read aloud when voices are on. */
export function DialogueBox() {
  const { t, i18n } = useTranslation();
  const d = useGameStore((s) => s.dialogue);
  const playerName = useGameStore((s) => s.account?.characterName ?? '');
  const voices = useGameStore((s) => s.settings.voices);
  const touch = useIsTouch();
  const text = d ? t(d.lineKey, { name: playerName }) : '';
  const speaker = d?.speaker ?? null;
  const lineKey = d?.lineKey ?? null;
  const index = d?.index ?? 0;
  const voice = d?.voice ?? null;
  const pitch = d?.pitch ?? 1;
  const lang = i18n.language;
  useEffect(() => {
    if (speaker === null || lineKey === null || !voices) {
      speech.stop();
      return;
    }
    const spoken = i18n.getResource(lang, 'common', VOICE_OVERRIDE_PREFIX + lineKey);
    const own = i18n.getResource(lang, 'common', lineKey);
    const template = typeof spoken === 'string' ? spoken : typeof own === 'string' ? own : text;
    speech.speak({ key: lineKey, template, text, lang, voice, pitch });
  }, [speaker, lineKey, index, text, voice, pitch, lang, voices, i18n]);
  useEffect(() => () => speech.stop(), []);
  if (!d) return null;
  const name = d.nameKey ? t(d.nameKey) : playerName;
  return (
    <button
      type="button"
      className="dialogue"
      data-remote={d.remote ? 'true' : undefined}
      data-testid="dialogue"
      onClick={() => gameCommands.advanceDialogue()}
    >
      <span className="dialogue-name">
        {d.remote && <PhoneIcon />}
        {name}
        {d.remote && <span className="dialogue-call">{t('dialogue.phone')}</span>}
      </span>
      <span className="dialogue-text">{text}</span>
      <span className="dialogue-next">
        {touch ? t('dialogue.tap') : t('dialogue.next')} {formatNumber(d.index + 1, i18n.language)}/
        {formatNumber(d.total, i18n.language)}
      </span>
    </button>
  );
}

/**
 * Skips a story chapter (for players who would rather roam): the first tap asks, the second one skips. Shown on the
 * objective banner and in the pause menu.
 */
export function SkipMissionButton({ className }: { className: string }) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    // An unanswered "tap again" goes back to its first state.
    const reset = setTimeout(() => setConfirm(false), 4000);
    return () => clearTimeout(reset);
  }, [confirm]);
  return (
    <button
      type="button"
      className={`${className}${confirm ? ' confirm' : ''}`}
      data-testid="skip-mission"
      onClick={() => {
        if (confirm) {
          setConfirm(false);
          gameCommands.skipMission();
        } else setConfirm(true);
      }}
      onBlur={() => setConfirm(false)}
    >
      {t(confirm ? 'mission.skipConfirm' : 'mission.skip')}
    </button>
  );
}

/** During a story conversation the objective banner is away: Skip stands on its own above the dialogue. */
export function DialogueSkip() {
  const talking = useGameStore((s) => s.dialogue !== null);
  const story = useGameStore((s) => s.storyMission);
  const banner = useGameStore((s) => s.objective !== null);
  if (!talking || !story || banner) return null;
  return <SkipMissionButton className="objective-skip dialogue-skip" />;
}

/** Current job or story step: title, objective, enemies left, heat goal, timer and what you carry. */
export function ObjectiveBanner() {
  const { t, i18n } = useTranslation();
  const o = useGameStore((s) => s.objective);
  const touch = useIsTouch();
  if (!o) return null;
  const lng = i18n.language;
  const secs = o.timeLeft === null ? null : Math.ceil(o.timeLeft);
  const chapter = o.chapter !== null ? t('story.chapter', { n: formatNumber(o.chapter, lng) }) : null;
  return (
    <div className={`objective${secs !== null && secs <= 20 ? ' urgent' : ''}`} data-testid="objective" role="status">
      <span className="objective-title">
        {chapter && <span className="objective-chapter">{chapter} · </span>}
        {t(o.titleKey)}
      </span>
      <span className="objective-text">{t(o.textKey, { who: o.whoKey ? t(o.whoKey) : '' })}</span>
      {o.enemiesLeft !== null && (
        <span className="objective-enemies" data-testid="enemies-left">
          {t('mission.hud.enemies', { crew: t('crew.short'), n: formatNumber(o.enemiesLeft, lng) })}
        </span>
      )}
      {o.carHint && (
        <span className="objective-carry">{t(touch ? 'mission.hud.carHintTouch' : 'mission.hud.carHint')}</span>
      )}
      {o.heatGoal && <span className="objective-carry">{t('mission.hud.heatGoal')}</span>}
      {o.carryKey && <span className="objective-carry">{t('hud.carrying', { item: t(o.carryKey) })}</span>}
      {secs !== null && (
        <span className="objective-timer">
          {formatNumber(Math.floor(secs / 60), lng)}:{formatNumber(secs % 60, lng).padStart(2, formatNumber(0, lng))}
        </span>
      )}
      {o.chapter !== null && <SkipMissionButton className="objective-skip" />}
    </div>
  );
}

/** "Chapter 3 · Hama's Taxi" under the story title, fading out after a few seconds; chapter 0 is the end card. */
export function ChapterCard() {
  const { t, i18n } = useTranslation();
  const card = useGameStore((s) => s.chapterCard);
  const [visible, setVisible] = useState<number | null>(null);
  useEffect(() => {
    if (!card) return;
    const show = setTimeout(() => setVisible(card.id), 0);
    const hide = setTimeout(() => setVisible((v) => (v === card.id ? null : v)), CHAPTER_CARD_MS);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [card]);
  if (!card || visible !== card.id) return null;
  return (
    <div className="chapter-card" role="status" data-testid="chapter-card">
      <span className="chapter-story">{t(STORY.titleKey)}</span>
      {card.chapter > 0 && (
        <span className="chapter-number">{t('story.chapter', { n: formatNumber(card.chapter, i18n.language) })}</span>
      )}
      <span className="chapter-title">{t(card.titleKey)}</span>
    </div>
  );
}

/** A failed mission: retry from the last checkpoint (F on foot, or this button). */
export function RetryBanner() {
  const { t, i18n } = useTranslation();
  const retry = useGameStore((s) => s.retry);
  const touch = useIsTouch();
  if (!retry) return null;
  return (
    <button
      type="button"
      className="retry-banner"
      data-testid="mission-retry"
      onClick={() => gameCommands.retryMission()}
    >
      <span className="retry-title">{t(retry.titleKey)}</span>
      <span className="retry-action">
        {touch ? t('mission.hud.retryTap') : t('mission.hud.retryKey')} ·{' '}
        {formatNumber(Math.ceil(retry.timeLeft), i18n.language)}
      </span>
    </button>
  );
}

/** Job started / paid / failed and level-up notices (4 s each). */
export function Toasts() {
  const { t, i18n } = useTranslation();
  const toast = useGameStore((s) => s.toast);
  const [visible, setVisible] = useState<number | null>(null);
  useEffect(() => {
    if (!toast) return;
    const show = setTimeout(() => setVisible(toast.id), 0);
    const hide = setTimeout(() => setVisible((v) => (v === toast.id ? null : v)), 4200);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [toast]);
  if (!toast || visible !== toast.id) return null;
  const lng = i18n.language;
  return (
    <div className={`toast ${toast.kind === 'failedDown' ? 'failed' : toast.kind}`} role="status" data-testid="toast">
      <span className="toast-kind">{t(`toast.${toast.kind}`)}</span>
      {toast.titleKey && <span className="toast-title">{t(toast.titleKey)}</span>}
      {(toast.kind === 'complete' || toast.kind === 'chapter') && (
        <span className="toast-reward">
          +{formatNumber(toast.cash, lng)} {t('hud.currency')} ·{' '}
          {t('hud.xpGain', { value: formatNumber(toast.xp, lng) })}
        </span>
      )}
      {toast.level > 0 && (
        <span className="toast-level">{t('toast.levelUp', { level: formatNumber(toast.level, lng) })}</span>
      )}
    </div>
  );
}

/** Quick black flash when going through a door. */
export function Blink() {
  const blink = useGameStore((s) => s.blink);
  if (blink === 0) return null;
  return <div key={blink} className="blink" aria-hidden="true" />;
}
