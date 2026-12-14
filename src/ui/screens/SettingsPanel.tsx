import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from 'zustand';
import { gameCommands } from '../../game/state/GameStore';
import type { Settings } from '../../game/state/Settings';
import { COLOUR_BLIND_MODES, UI_SCALE_MAX, UI_SCALE_MIN, clampUiScale } from '../../game/a11y';
import { useGameStore, useIsTouch } from '../hooks/useGameStore';
import { SkipMissionButton } from '../hud/MissionHud';
import { LANGUAGES, formatNumber } from '../i18n';
import { ProgressTab } from '../features/progress/ProgressTab';
import { featureCommands } from '../../game/features/featureStore';
import { Dialog, FdButton } from '../onboarding/primitives';
import {
  KEY_GROUPS,
  PAUSE_TABS,
  TOUCH_ACTIONS,
  getLastTab,
  nextTabIndex,
  setLastTab,
  type PauseTab,
} from './pauseTabs';
import { installStore, promptInstall } from './screenMode';
import {
  PAD_GLYPHS,
  bindingsFrom,
  findConflicts,
  keyLabel,
  rebound,
  type KeyAction,
} from '../../engine/input/bindings';
import { handleArrowKey, startGamepadNav } from '../onboarding/nav';
import { useInputDevice } from '../onboarding/useInputDevice';
import { replayTips, tipsProfileId } from '../onboarding/tips/logic';
import { useReturnFocus } from '../hooks/useReturnFocus';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="settings-row">
      <span className="settings-label">{label}</span>
      <div className="settings-control">{children}</div>
    </div>
  );
}

/** Segmented choice (radio-like buttons). */
function Choice<T extends string>({
  value,
  options,
  onChange,
  testId,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
  testId?: string;
}) {
  return (
    <div className="segmented" role="radiogroup" data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          data-value={o.value}
          className={o.value === value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** "18:30" in the language's digits. */
function formatClock(hours: number, lang: string): string {
  const total = Math.round(hours * 60) % (24 * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const two = (n: number): string => (n < 10 ? formatNumber(0, lang) : '') + formatNumber(n, lang);
  return `${two(h)}:${two(m)}`;
}

function Toggle({
  on,
  onChange,
  label,
  testId,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`switch${on ? ' on' : ''}`}
      onClick={() => onChange(!on)}
    >
      <span />
    </button>
  );
}

/** Abandon the running mission; the first tap asks, the second one does it. */
function AbandonButton() {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  return (
    <button
      type="button"
      className={`settings-abandon${confirm ? ' confirm' : ''}`}
      data-testid="pause-abandon"
      onClick={() => {
        if (confirm) gameCommands.abandonMission();
        else setConfirm(true);
      }}
      onBlur={() => setConfirm(false)}
    >
      {t(confirm ? 'pause.abandonConfirm' : 'pause.abandon')}
    </button>
  );
}

function MissionCard() {
  const { t, i18n } = useTranslation();
  const o = useGameStore((st) => st.objective);
  const story = useGameStore((st) => st.storyMission);
  return (
    <section className="pause-mission" data-testid="abandon-mission" aria-label={t('pause.mission')}>
      <span className="settings-label">{t('pause.mission')}</span>
      {o && (
        <>
          <strong className="pause-mission-title">
            {o.chapter !== null && `${t('story.chapter', { n: formatNumber(o.chapter, i18n.language) })} · `}
            {t(o.titleKey)}
          </strong>
          <span className="pause-mission-text">{t(o.textKey, { who: o.whoKey ? t(o.whoKey) : '' })}</span>
        </>
      )}
      <div className="pause-mission-actions">
        {story && <SkipMissionButton className="settings-abandon" />}
        <AbandonButton />
      </div>
    </section>
  );
}

/** "Install the game" where the browser offers it; on iPhones a line on Add to Home Screen instead (G07). */
function InstallRow() {
  const { t } = useTranslation('features');
  const offer = useStore(installStore, (st) => st.offer);
  if (offer === 'none') return null;
  return (
    <Row label={t('screen.installLabel')}>
      {offer === 'prompt' ? (
        <button
          type="button"
          className="settings-logout"
          data-testid="pause-install"
          onClick={() => void promptInstall()}
        >
          {t('screen.install')}
        </button>
      ) : (
        <span className="settings-hint" data-testid="pause-install-ios">
          {t('screen.installIos')}
        </span>
      )}
    </Row>
  );
}

function KeyCaps({ keys }: { keys: readonly string[] }) {
  const { t } = useTranslation();
  const label = (k: string): string => (k === 'RMB' ? t('controls.key.rmb') : k === 'LMB' ? t('controls.key.lmb') : k);
  return (
    <span className="keycaps">
      {keys.map((k, i) => (
        <kbd key={`${k}${i}`} dir="ltr" lang={k === 'RMB' || k === 'LMB' ? undefined : 'en'}>
          {label(k)}
        </kbd>
      ))}
    </span>
  );
}

/** Hold / Toggle for one held action. */
function ModeChoice({
  value,
  onChange,
  testId,
}: {
  value: Settings['sprintMode'];
  onChange: (v: Settings['sprintMode']) => void;
  testId: string;
}) {
  const { t } = useTranslation('features');
  return (
    <Choice
      testId={testId}
      value={value}
      options={[
        { value: 'hold', label: t('comfort.hold') },
        { value: 'toggle', label: t('comfort.toggle') },
      ]}
      onChange={onChange}
    />
  );
}

/** A labelled switch with its one-line hint under it. */
function HintToggle({
  label,
  hint,
  on,
  onChange,
  testId,
}: {
  label: string;
  hint: string;
  on: boolean;
  onChange: (v: boolean) => void;
  testId: string;
}) {
  return (
    <Row label={label}>
      <Toggle on={on} label={label} testId={testId} onChange={onChange} />
      <span className="settings-hint">{hint}</span>
    </Row>
  );
}

/** Comfort and accessibility (G19): look, hold or toggle, hand, aim help, text size, reduced violence. */
function ComfortBlock({ s, set, touch }: { s: Settings; set: (p: Partial<Settings>) => void; touch: boolean }) {
  const { t } = useTranslation('features');
  const tipsProfile = useGameStore((g) => tipsProfileId(g.account));
  const canBuzz = touch && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  return (
    <section className="keys-group" aria-labelledby="comfort-title" data-testid="settings-comfort">
      <h3 id="comfort-title">{t('comfort.title')}</h3>
      <HintToggle
        label={t('comfort.invertLook')}
        hint={t('comfort.invertLookHint')}
        on={s.invertLook}
        testId="settings-invert-look"
        onChange={(invertLook) => set({ invertLook })}
      />
      {!touch && (
        <Row label={t('comfort.sprintMode')}>
          <ModeChoice
            testId="settings-sprint-mode"
            value={s.sprintMode}
            onChange={(sprintMode) => set({ sprintMode })}
          />
        </Row>
      )}
      {!touch && (
        <Row label={t('comfort.aimMode')}>
          <ModeChoice testId="settings-aim-mode" value={s.aimMode} onChange={(aimMode) => set({ aimMode })} />
        </Row>
      )}
      <Row label={t('comfort.crouchMode')}>
        <ModeChoice testId="settings-crouch-mode" value={s.crouchMode} onChange={(crouchMode) => set({ crouchMode })} />
        <span className="settings-hint">{t('comfort.modeHint')}</span>
      </Row>
      {touch && (
        <HintToggle
          label={t('comfort.leftHanded')}
          hint={t('comfort.leftHandedHint')}
          on={s.leftHanded}
          testId="settings-left-handed"
          onChange={(leftHanded) => set({ leftHanded })}
        />
      )}
      {canBuzz && (
        <HintToggle
          label={t('comfort.haptics')}
          hint={t('comfort.hapticsHint')}
          on={s.haptics}
          testId="settings-haptics"
          onChange={(haptics) => set({ haptics })}
        />
      )}
      <Row label={t('comfort.aimAssist')}>
        <Choice
          testId="settings-aim-assist"
          value={s.aimAssist}
          options={(['off', 'low', 'normal'] as const).map((v) => ({
            value: v,
            label: t(`comfort.aimAssist${v.charAt(0).toUpperCase()}${v.slice(1)}`),
          }))}
          onChange={(aimAssist) => set({ aimAssist })}
        />
        <span className="settings-hint">{t('comfort.aimAssistHint')}</span>
      </Row>
      {touch && (
        <HintToggle
          label={t('comfort.autoFire')}
          hint={t('comfort.autoFireHint')}
          on={s.autoFire}
          testId="settings-auto-fire"
          onChange={(autoFire) => set({ autoFire })}
        />
      )}
      <HintToggle
        label={t('comfort.cameraShake')}
        hint={t('comfort.cameraShakeHint')}
        on={s.cameraShake}
        testId="settings-camera-shake"
        onChange={(cameraShake) => set({ cameraShake })}
      />
      <HintToggle
        label={t('comfort.showTips')}
        hint={t('comfort.showTipsHint')}
        on={s.showTips}
        testId="settings-show-tips"
        onChange={(showTips) => set({ showTips })}
      />
      <Row label={t('comfort.replayTips')}>
        <button type="button" data-testid="settings-replay-tips" onClick={() => replayTips(tipsProfile)}>
          {t('comfort.replayTipsAction')}
        </button>
        <span className="settings-hint">{t('comfort.replayTipsHint')}</span>
      </Row>
      <HintToggle
        label={t('comfort.largeText')}
        hint={t('comfort.largeTextHint')}
        on={s.largeText}
        testId="settings-large-text"
        onChange={(largeText) => set({ largeText })}
      />
      <HintToggle
        label={t('comfort.reducedViolence')}
        hint={t('comfort.reducedViolenceHint')}
        on={s.reducedViolence}
        testId="settings-reduced-violence"
        onChange={(reducedViolence) => set({ reducedViolence })}
      />
    </section>
  );
}

/** Translation suffix (`controls.action.`) of a rebindable action's own name. */
/** Accessibility: text size, contrast, colour-blind palette, captions, camera auto-centre, reduced flashing. */
function AccessibilityBlock({ s, set }: { s: Settings; set: (p: Partial<Settings>) => void }) {
  const { t, i18n } = useTranslation('features');
  const cap = (v: string): string => v.charAt(0).toUpperCase() + v.slice(1);
  return (
    <section className="keys-group" aria-labelledby="a11y-title" data-testid="settings-a11y">
      <h3 id="a11y-title">{t('a11y.title')}</h3>
      <Row label={t('a11y.uiScale')}>
        <input
          type="range"
          min={UI_SCALE_MIN}
          max={UI_SCALE_MAX}
          step={0.05}
          value={s.uiScale}
          aria-label={t('a11y.uiScale')}
          aria-valuetext={`${formatNumber(Math.round(s.uiScale * 100), i18n.language)}%`}
          data-testid="settings-ui-scale"
          onChange={(e) => set({ uiScale: clampUiScale(Number(e.target.value)) })}
        />
        <span className="settings-hint">{`${formatNumber(Math.round(s.uiScale * 100), i18n.language)}%`}</span>
      </Row>
      <HintToggle
        label={t('a11y.highContrast')}
        hint={t('a11y.highContrastHint')}
        on={s.highContrast}
        testId="settings-high-contrast"
        onChange={(highContrast) => set({ highContrast })}
      />
      <Row label={t('a11y.colourBlind')}>
        <Choice
          testId="settings-colour-blind"
          value={s.colourBlind}
          options={COLOUR_BLIND_MODES.map((v) => ({ value: v, label: t(`a11y.colourBlind${cap(v)}`) }))}
          onChange={(colourBlind) => set({ colourBlind })}
        />
        <span className="settings-hint">{t('a11y.colourBlindHint')}</span>
      </Row>
      <HintToggle
        label={t('a11y.subtitles')}
        hint={t('a11y.subtitlesHint')}
        on={s.subtitles}
        testId="settings-subtitles"
        onChange={(subtitles) => set({ subtitles })}
      />
      <Row label={t('a11y.subtitleSize')}>
        <Choice
          testId="settings-subtitle-size"
          value={s.subtitleSize}
          options={(['small', 'medium', 'large'] as const).map((v) => ({ value: v, label: t(`a11y.size${cap(v)}`) }))}
          onChange={(subtitleSize) => set({ subtitleSize })}
        />
      </Row>
      <HintToggle
        label={t('a11y.cameraAutoCentre')}
        hint={t('a11y.cameraAutoCentreHint')}
        on={s.cameraAutoCentre}
        testId="settings-camera-auto-centre"
        onChange={(cameraAutoCentre) => set({ cameraAutoCentre })}
      />
      <HintToggle
        label={t('a11y.reduceFlashing')}
        hint={t('a11y.reduceFlashingHint')}
        on={s.reduceFlashing}
        testId="settings-reduce-flashing"
        onChange={(reduceFlashing) => set({ reduceFlashing })}
      />
    </section>
  );
}

function actionLabel(a: KeyAction): string {
  return a === 'usePlace' ? 'enterPlace' : a;
}

/** Next key press (capture phase, so the game and the menu never see it) rebinds; Escape cancels. */
function useKeyCapture(action: KeyAction | null, done: (code: string | null) => void): void {
  useEffect(() => {
    if (!action) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopImmediatePropagation();
      done(e.code === 'Escape' ? null : e.code);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [action, done]);
}

function ControlsTab({ touch, set, s }: { touch: boolean; set: (p: Partial<Settings>) => void; s: Settings }) {
  const { t } = useTranslation();
  const sensitivity = s.sensitivity;
  const pad = useInputDevice() === 'gamepad';
  const [listening, setListening] = useState<KeyAction | null>(null);
  const bindings = bindingsFrom(s.keys);
  const conflicts = findConflicts(bindings);
  const keys = s.keys;
  const done = useCallback(
    (code: string | null): void => {
      if (listening && code) set({ keys: rebound(keys, listening, code) });
      setListening(null);
    },
    [listening, keys, set],
  );
  useKeyCapture(listening, done);
  return (
    <>
      {touch ? (
        <section className="keys-group">
          <h3>{t('controls.groupTouch')}</h3>
          <ul className="touch-list">
            {TOUCH_ACTIONS.map((a) => (
              <li key={a}>{t(`controls.action.${a}`)}</li>
            ))}
          </ul>
        </section>
      ) : (
        KEY_GROUPS.map((g) => (
          <section key={g.id} className="keys-group">
            <h3>{t(`controls.group${g.id === 'foot' ? 'Foot' : g.id === 'drive' ? 'Drive' : 'General'}`)}</h3>
            <dl className="keys-table">
              {g.rows.map((r) => {
                const bind = r.bind;
                const clash = bind ? conflicts[bind] : undefined;
                return (
                  <div key={r.action} className="keys-row">
                    <dt>
                      {bind && pad ? (
                        <span className="keycaps">
                          <kbd className="pad-glyph" dir="ltr" lang="en">
                            {PAD_GLYPHS[bind]}
                          </kbd>
                        </span>
                      ) : (
                        <KeyCaps keys={bind ? bindings[bind].map(keyLabel) : r.keys} />
                      )}
                    </dt>
                    <dd>
                      {t(`controls.action.${r.action}`)}
                      {bind && (
                        <button
                          type="button"
                          className="keys-rebind"
                          data-testid={`rebind-${r.action}`}
                          aria-label={t('controls.rebind', { action: t(`controls.action.${r.action}`) })}
                          aria-pressed={listening === bind}
                          onClick={() => setListening(listening === bind ? null : bind)}
                        >
                          {listening === bind ? t('controls.pressKey') : t('controls.change')}
                        </button>
                      )}
                      {clash && (
                        <span className="keys-conflict" role="alert">
                          {clash === 'reserved'
                            ? t('controls.reserved')
                            : t('controls.conflict', { action: t(`controls.action.${actionLabel(clash)}`) })}
                        </span>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))
      )}
      {!touch && (
        <Row label={t('controls.resetKeys')}>
          <button
            type="button"
            data-testid="keys-reset"
            disabled={Object.keys(keys).length === 0}
            onClick={() => set({ keys: {} })}
          >
            {t('controls.reset')}
          </button>
        </Row>
      )}
      <Row label={t('settings.sensitivity')}>
        <input
          type="range"
          min={0.3}
          max={3}
          step={0.1}
          value={sensitivity}
          aria-label={t('settings.sensitivity')}
          onChange={(e) => set({ sensitivity: Number(e.target.value) })}
        />
      </Row>
      <ComfortBlock s={s} set={set} touch={touch} />
      <AccessibilityBlock s={s} set={set} />
    </>
  );
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.getClientRects().length > 0);
}

/** Pause menu: Game, My Slemani (features), Display, Sound and Controls tabs. */
export function SettingsPanel() {
  useReturnFocus();
  const { t, i18n } = useTranslation();
  const s = useGameStore((st) => st.settings);
  const account = useGameStore((st) => st.account);
  const missionActive = useGameStore((st) => st.missionActive);
  const session = useGameStore((st) => st.session);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const touch = useIsTouch();
  const [tab, setTab] = useState<PauseTab>(getLastTab);
  const panelRef = useRef<HTMLDivElement>(null);
  const resumeRef = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const set = (patch: Partial<Settings>): void => gameCommands.updateSettings(patch);
  const rtl = i18n.dir() === 'rtl';

  useEffect(() => {
    resumeRef.current?.focus();
  }, []);
  // The title screen's front door already turns the pad into keys; in play the pause menu does it itself.
  useEffect(() => (session === 'title' ? undefined : startGamepadNav(() => true)), [session]);

  const choose = (next: PauseTab): void => {
    setLastTab(next);
    setTab(next);
  };

  const onTabKey = (e: ReactKeyboardEvent, index: number): void => {
    const next = nextTabIndex(index, PAUSE_TABS.length, e.key, rtl);
    if (next === null) return;
    e.preventDefault();
    const target = PAUSE_TABS[next];
    if (!target) return;
    choose(target);
    tabRefs.current[next]?.focus();
  };

  const onPanelKey = (e: ReactKeyboardEvent): void => {
    if (!panelRef.current) return;
    // Tabs step with their own arrow keys; everywhere else Up/Down (and the pad's d-pad) move between controls.
    if (!e.defaultPrevented && e.key !== 'Tab' && handleArrowKey(panelRef.current, e.nativeEvent)) return;
    if (e.key !== 'Tab') return;
    const items = focusables(panelRef.current);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !panelRef.current.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !panelRef.current.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  };

  const openMap = (): void => {
    gameCommands.setSettingsOpen(false);
    gameCommands.setMapOpen(true);
  };

  return (
    <div
      className="settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={session === 'title' ? t('front.settings') : t('pause.title')}
      data-testid="settings"
      onKeyDown={onPanelKey}
    >
      <div className="settings-panel" ref={panelRef}>
        <header className="settings-head">
          <h2>{session === 'title' ? t('front.settings') : t('pause.title')}</h2>
          <button
            type="button"
            className="settings-close"
            data-testid="settings-close"
            ref={resumeRef}
            onClick={() => gameCommands.setSettingsOpen(false)}
          >
            {session === 'title' ? t('front.back') : t('settings.resume')}
          </button>
        </header>
        <div className="pause-tabs" role="tablist" aria-label={t('pause.title')}>
          {PAUSE_TABS.map((id, i) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`pause-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="pause-tabpanel"
              tabIndex={tab === id ? 0 : -1}
              data-testid={`pause-tab-${id}`}
              className={tab === id ? 'on' : ''}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              onClick={() => choose(id)}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              {t(`pause.tab${id.charAt(0).toUpperCase()}${id.slice(1)}`)}
            </button>
          ))}
        </div>
        <div className="pause-body" role="tabpanel" id="pause-tabpanel" aria-labelledby={`pause-tab-${tab}`}>
          {tab === 'game' && (
            <>
              {missionActive && session === 'playing' && <MissionCard />}
              {session === 'playing' && (
                <Row label={t('settings.storyMissions')}>
                  <Toggle
                    on={s.storyMissions}
                    label={t('settings.storyMissions')}
                    testId="settings-story-missions"
                    onChange={(storyMissions) => set({ storyMissions })}
                  />
                  {!s.storyMissions && <span className="settings-hint">{t('settings.storyMissionsHint')}</span>}
                </Row>
              )}
              {session === 'playing' && (
                <Row label={t('map.title')}>
                  <button type="button" className="settings-logout" data-testid="pause-open-map" onClick={openMap}>
                    {t('map.open')}
                  </button>
                </Row>
              )}
              {session === 'playing' && (
                <Row label={t('photo.title', { ns: 'features' })}>
                  <button
                    type="button"
                    className="settings-logout"
                    data-testid="pause-photo-mode"
                    onClick={() => {
                      gameCommands.setSettingsOpen(false);
                      featureCommands.enterPhoto();
                    }}
                  >
                    {t('photo.open', { ns: 'features' })}
                  </button>
                </Row>
              )}
              {session === 'playing' && (
                <Row label={t('front.quitToTitle')}>
                  <button
                    type="button"
                    className="settings-logout"
                    data-testid="quit-to-title"
                    onClick={() => setConfirmQuit(true)}
                  >
                    {t('front.quitToTitle')}
                  </button>
                </Row>
              )}
              <InstallRow />
              <Row label={t('lang.label')}>
                <Choice
                  testId="settings-language"
                  value={i18n.language}
                  options={LANGUAGES.map((l) => ({ value: l, label: t(`lang.${l}`) }))}
                  onChange={(l) => void i18n.changeLanguage(l)}
                />
              </Row>
              {account && (
                <Row label={account.email ?? t('account.local')}>
                  <span className="settings-name">{account.characterName}</span>
                  {account.online && (
                    <button type="button" className="settings-logout" onClick={() => gameCommands.signOut()}>
                      {t('account.logout')}
                    </button>
                  )}
                </Row>
              )}
            </>
          )}
          {tab === 'display' && (
            <>
              <Row label={t('settings.quality')}>
                <Choice
                  value={s.quality}
                  options={(['auto', 'high', 'medium', 'low'] as const).map((q) => ({
                    value: q,
                    label: q === 'auto' ? t('settings.auto') : t(`tier.${q}`),
                  }))}
                  onChange={(quality) => set({ quality })}
                />
              </Row>
              <Row label={t('settings.resolution')}>
                <Choice
                  testId="settings-resolution"
                  value={s.resolution}
                  options={(['auto', '100', '85', '70'] as const).map((v) => ({
                    value: v,
                    label:
                      v === 'auto'
                        ? t('settings.auto')
                        : t('settings.resolution_pct', { value: formatNumber(Number(v), i18n.language) }),
                  }))}
                  onChange={(resolution) => set({ resolution })}
                />
              </Row>
              <Row label={t('settings.shadows')}>
                <Toggle
                  on={s.shadows === 'auto'}
                  label={t('settings.shadows')}
                  onChange={(on) => set({ shadows: on ? 'auto' : 'off' })}
                />
              </Row>
              <Row label={t('settings.crowd')}>
                <Choice
                  testId="settings-crowd"
                  value={s.crowd}
                  options={(['low', 'medium', 'full'] as const).map((v) => ({
                    value: v,
                    label: t(`settings.crowd_${v}`),
                  }))}
                  onChange={(crowd) => set({ crowd })}
                />
              </Row>
              <Row label={t('settings.drawDistance')}>
                <Choice
                  testId="settings-draw-distance"
                  value={s.drawDistance}
                  options={(['near', 'normal', 'far'] as const).map((v) => ({
                    value: v,
                    label: t(`settings.drawDistance_${v}`),
                  }))}
                  onChange={(drawDistance) => set({ drawDistance })}
                />
              </Row>
              <Row label={t('settings.fps')}>
                <Choice
                  value={s.fpsLimit}
                  options={(['auto', '30', '60'] as const).map((v) => ({
                    value: v,
                    label: v === 'auto' ? t('settings.auto') : t(`settings.fps_${v}`),
                  }))}
                  onChange={(fpsLimit) => set({ fpsLimit })}
                />
              </Row>
              {touch && (
                <Row label={t('settings.phone_graphics')}>
                  <Choice
                    value={s.phoneGraphics === 'sharp' ? 'sharp' : 'saver'}
                    options={[
                      { value: 'sharp', label: t('settings.phone_sharp') },
                      { value: 'saver', label: t('settings.phone_saver') },
                    ]}
                    onChange={(phoneGraphics) => set({ phoneGraphics })}
                  />
                </Row>
              )}
              <Row label={t('settings.view')}>
                <Choice
                  testId="settings-view"
                  value={s.view}
                  options={[
                    { value: 'third', label: t('settings.viewThird') },
                    { value: 'first', label: t('settings.viewFirst') },
                  ]}
                  onChange={(view) => set({ view })}
                />
              </Row>
              <Row label={t('settings.daySpeed')}>
                <Choice
                  testId="settings-day-speed"
                  value={s.daySpeed}
                  options={(['slow', 'normal', 'fast'] as const).map((v) => ({
                    value: v,
                    label: t(`settings.daySpeed${v.charAt(0).toUpperCase()}${v.slice(1)}`),
                  }))}
                  onChange={(daySpeed) => set({ daySpeed })}
                />
              </Row>
              <Row label={t('settings.freezeTime')}>
                <Toggle
                  on={s.timeFrozen}
                  label={t('settings.freezeTime')}
                  onChange={(on) => set(on ? { timeFrozen: true } : { timeFrozen: false })}
                />
                {s.timeFrozen && (
                  <>
                    <input
                      type="range"
                      min={0}
                      max={23.75}
                      step={0.25}
                      value={s.frozenHour}
                      aria-label={t('settings.timeOfDay')}
                      data-testid="settings-hour"
                      onChange={(e) => set({ timeFrozen: true, frozenHour: Number(e.target.value) })}
                    />
                    <span className="settings-name" dir="ltr">
                      {formatClock(s.frozenHour, i18n.language)}
                    </span>
                  </>
                )}
              </Row>
              <Row label={t('settings.debug')}>
                <Toggle
                  on={s.debug}
                  label={t('settings.debug')}
                  onChange={(debug) => set(debug ? { debug } : { debug, showStats: false })}
                />
              </Row>
              {s.debug && (
                <Row label={t('settings.stats')}>
                  <Toggle on={s.showStats} label={t('settings.stats')} onChange={(showStats) => set({ showStats })} />
                </Row>
              )}
            </>
          )}
          {tab === 'sound' && (
            <>
              <Row label={t('settings.sound')}>
                <Toggle on={!s.muted} label={t('settings.sound')} onChange={(on) => set({ muted: !on })} />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={s.volume}
                  aria-label={t('settings.volume')}
                  onChange={(e) => set({ volume: Number(e.target.value) })}
                />
              </Row>
              <Row label={t('comfort.sfxVolume', { ns: 'features' })}>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={s.sfxVolume}
                  data-testid="settings-sfx-volume"
                  aria-label={t('comfort.sfxVolume', { ns: 'features' })}
                  onChange={(e) => set({ sfxVolume: Number(e.target.value) })}
                />
              </Row>
              <Row label={t('comfort.ambienceVolume', { ns: 'features' })}>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={s.ambienceVolume}
                  data-testid="settings-ambience-volume"
                  aria-label={t('comfort.ambienceVolume', { ns: 'features' })}
                  onChange={(e) => set({ ambienceVolume: Number(e.target.value) })}
                />
              </Row>
              <Row label={t('settings.voices')}>
                <Toggle on={s.voices} label={t('settings.voices')} onChange={(voices) => set({ voices })} />
              </Row>
              <Row label={t('settings.voice_volume')}>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={s.voiceVolume}
                  aria-label={t('settings.voice_volume')}
                  onChange={(e) => set({ voiceVolume: Number(e.target.value) })}
                />
              </Row>
            </>
          )}
          {tab === 'progress' && <ProgressTab />}
          {tab === 'controls' && <ControlsTab touch={touch} set={set} s={s} />}
        </div>
      </div>
      {confirmQuit && (
        <div className="fd-root">
          <Dialog
            title={t('front.quitConfirm.title')}
            testId="quit-confirm"
            onCancel={() => setConfirmQuit(false)}
            actions={
              <>
                <FdButton variant="ghost" sound="back" data-autofocus onClick={() => setConfirmQuit(false)}>
                  {t('front.confirmNew.cancel')}
                </FdButton>
                <FdButton
                  variant="primary"
                  sound="confirm"
                  data-testid="quit-confirm-yes"
                  onClick={() => {
                    setConfirmQuit(false);
                    gameCommands.quitToTitle();
                  }}
                >
                  {t('front.quitConfirm.confirm')}
                </FdButton>
              </>
            }
          >
            <p>{t('front.quitConfirm.body')}</p>
          </Dialog>
        </div>
      )}
    </div>
  );
}
