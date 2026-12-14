import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from 'zustand';
import { TIP_TIMING, TIPS, type Tip } from '../../../content/frontDoor';
import { FEATURE_MODULE_IDS } from '../../../game/features/moduleIds';

import type { KeyAction } from '../../../engine/input/bindings';
import { raceHud } from '../../../game/features/modules/races';
import { gameStore, livePose, tipEvents } from '../../../game/state/GameStore';
import { PromptKey, promptKeyText } from '../../hud/PromptKey';
import { useGameStore } from '../../hooks/useGameStore';
import { useFeatureStore } from '../../features/useFeatureStore';
import { uiSound } from '../primitives';
import { useInputDevice } from '../useInputDevice';
import { TipIcon } from './icons';
import {
  loadDoneTips,
  newProgress,
  nextTip,
  promptNear,
  saveDoneTips,
  tipCompleted,
  tipDevice,
  tipsDisabledByUrl,
  tipsProfileId,
  TIPS_REPLAY_EVENT,
  type TipDevice,
  type TipProgress,
} from './logic';

/** The race tip only where races exist (the module may be off in this city). */
const CITY_TIPS: readonly Tip[] = TIPS.filter((t) => t.done !== 'race' || FEATURE_MODULE_IDS.has('races'));

/** A key cap: shown as is (`text`), looked up (`key`, in `ns`), or the action's bound key / pad button (`action`). */
interface Chip {
  readonly text?: string;
  readonly key?: string;
  readonly ns?: string;
  readonly action?: KeyAction;
}

/** The action whose bound key a tip's keyboard line names as `{{key}}`. */
const TIP_ACTIONS: Readonly<Record<string, KeyAction>> = {
  sprint: 'sprint',
  talk: 'interact',
  car: 'interact',
  greet: 'interact',
};

const KEYS: Readonly<Record<string, Readonly<Record<TipDevice, readonly Chip[]>>>> = {
  move: {
    keyboard: [{ text: 'W A S D' }, { text: '↑ ← ↓ →' }],
    touch: [{ key: 'tips.chip.leftStick' }],
  },
  look: { keyboard: [{ key: 'tips.chip.mouse' }], touch: [{ key: 'tips.chip.dragRight' }] },
  sprint: { keyboard: [{ action: 'sprint' }], touch: [{ key: 'touch.sprint' }] },
  map: { keyboard: [{ text: 'M' }], touch: [{ key: 'tips.chip.minimap' }] },
  talk: { keyboard: [{ action: 'interact' }], touch: [{ key: 'prompt.talk' }] },
  car: { keyboard: [{ action: 'interact' }], touch: [{ key: 'prompt.enter' }] },
  greet: { keyboard: [{ action: 'interact' }], touch: [{ key: 'barks.prompt', ns: 'features' }] },
  jobs: { keyboard: [{ text: 'T' }], touch: [{ key: 'tips.chip.phone' }] },
  race: { keyboard: [{ text: 'T' }], touch: [{ key: 'tips.chip.phone' }] },
  drive: {
    keyboard: [{ text: 'W A S D' }, { key: 'tips.chip.space' }],
    touch: [{ key: 'touch.gas' }, { key: 'touch.brake' }],
  },
};

const POLL_MS = 250;

/**
 * First-play controls coach (ADR-030): one tip at a time for the controls the player has not used yet, in the wording
 * of the device they use. A tip completes when the player does the thing (or taps "Got it"); done tips are
 * remembered in this browser. The card is the only element that takes pointer events.
 */
function Tips({ profile }: { readonly profile: string }) {
  const { t } = useTranslation();
  const device = useInputDevice();
  const mode = useGameStore((s) => s.mode);
  const gameBusy = useGameStore(
    (s) =>
      s.dialogue !== null ||
      s.chapterCard !== null ||
      s.mapOpen ||
      s.settingsOpen ||
      s.travel !== 'idle' ||
      s.retry !== null ||
      s.intro !== null ||
      !s.settings.showTips ||
      s.combat?.knockedOut === true,
  );
  const racing = useStore(raceHud, (r) => r.phase !== 'idle');
  const near = useGameStore((s) => promptNear(s.prompt, s.promptKey));
  // The phone, photo mode, a shop, a feature panel (food) or the dominoes table cover the game: no coach card over them.
  const covered = useFeatureStore(
    (s) => s.phoneOpen || s.photoMode || s.shopOpen !== null || s.panel !== null || s.dominoesOpen,
  );
  const busy = gameBusy || covered || racing;
  const [done, setDone] = useState<ReadonlySet<string>>(() => loadDoneTips(profile));
  const [current, setCurrent] = useState<Tip | null>(null);
  const [gapUntil, setGapUntil] = useState(0);
  const progress = useRef<TipProgress>(newProgress());
  const lookPixels = useRef(0);

  useEffect(() => {
    const onReplay = (): void => {
      setDone(new Set());
      setCurrent(null);
    };
    window.addEventListener(TIPS_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(TIPS_REPLAY_EVENT, onReplay);
  }, []);

  const finish = useCallback(
    (tip: Tip) => {
      setDone((prev) => {
        const next = new Set(prev).add(tip.id);
        saveDoneTips(profile, next);
        return next;
      });
      setCurrent(null);
      setGapUntil(performance.now() + TIP_TIMING.gap * 1000);
    },
    [profile],
  );

  useEffect(() => {
    if (current === null) return undefined;
    progress.current = newProgress();
    lookPixels.current = 0;
    const since = { ...tipEvents };
    const onMouse = (e: MouseEvent): void => {
      if (document.pointerLockElement) lookPixels.current += Math.abs(e.movementX) + Math.abs(e.movementY);
    };
    const last = new Map<number, { x: number; y: number }>();
    const onTouch = (e: TouchEvent): void => {
      for (const touch of Array.from(e.changedTouches)) {
        const before = last.get(touch.identifier);
        if (e.type === 'touchmove' && before && touch.clientX > window.innerWidth / 2) {
          lookPixels.current += Math.abs(touch.clientX - before.x) + Math.abs(touch.clientY - before.y);
        }
        if (e.type === 'touchend' || e.type === 'touchcancel') last.delete(touch.identifier);
        else last.set(touch.identifier, { x: touch.clientX, y: touch.clientY });
      }
    };
    const o = { passive: true } as const;
    window.addEventListener('mousemove', onMouse, o);
    window.addEventListener('touchstart', onTouch, o);
    window.addEventListener('touchmove', onTouch, o);
    window.addEventListener('touchend', onTouch, o);
    window.addEventListener('touchcancel', onTouch, o);
    let before = performance.now();
    const check = (): void => {
      const now = performance.now();
      const dt = (now - before) / 1000;
      before = now;
      const s = gameStore.getState();
      if (s.mode !== current.context) {
        if (current.done === 'enterCar' && s.mode === 'drive') finish(current);
        else setCurrent(null);
        return;
      }
      const sample = {
        mode: s.mode,
        speed: livePose.speed,
        mapOpen: s.mapOpen,
        talking: s.dialogue !== null,
        aiming: s.aiming,
        lookPixels: lookPixels.current,
        greets: tipEvents.greets - since.greets,
        jobsApp: tipEvents.jobsApp - since.jobsApp,
        racesApp: tipEvents.racesApp - since.racesApp,
        racing: raceHud.getState().phase !== 'idle',
      };
      if (tipCompleted(current.done, progress.current, sample, dt)) finish(current);
      // Walked away from the person or car: the tip goes until it is relevant again.
      else if (current.near !== undefined && promptNear(s.prompt, s.promptKey) !== current.near) setCurrent(null);
    };
    const timer = window.setInterval(check, POLL_MS);
    const unsubscribe = gameStore.subscribe(check);
    return () => {
      window.clearInterval(timer);
      unsubscribe();
      window.removeEventListener('mousemove', onMouse);
      window.removeEventListener('touchstart', onTouch);
      window.removeEventListener('touchmove', onTouch);
      window.removeEventListener('touchend', onTouch);
      window.removeEventListener('touchcancel', onTouch);
    };
  }, [current, finish]);

  const candidate = nextTip(CITY_TIPS, { mode, device, done, busy, near });
  useEffect(() => {
    if (current !== null || candidate === null) return undefined;
    const wait = Math.max(TIP_TIMING.firstDelay * 1000, gapUntil - performance.now());
    const timer = window.setTimeout(() => {
      setCurrent(candidate);
      uiSound('open');
    }, wait);
    return () => window.clearTimeout(timer);
  }, [current, candidate, gapUntil]);

  const view = tipDevice(device);
  const shown = current !== null && !busy ? current : null;
  /* One persistent live region announces only the tip's words (not its key caps or buttons); a region that appears
     already filled is often not read out at all. */
  const chips = shown ? (KEYS[shown.id]?.[view] ?? []) : [];
  const action = shown ? TIP_ACTIONS[shown.id] : undefined;
  const lineParams = action ? { key: promptKeyText(action, device === 'gamepad') } : {};
  return (
    <div className="fd-tip-layer">
      <p className="visually-hidden" role="status" aria-live="polite">
        {shown ? `${t(`tips.${shown.id}.title`)}. ${t(`tips.${shown.id}.${view}`, lineParams)}` : ''}
      </p>
      {shown && (
        <div className="fd-tip" data-testid="tip" data-tip={shown.id}>
          <span className="fd-tip-icon">
            <TipIcon name={shown.id} />
          </span>
          <div className="fd-tip-body">
            <p className="fd-tip-title">{t(`tips.${shown.id}.title`)}</p>
            <p className="fd-tip-text">{t(`tips.${shown.id}.${view}`, lineParams)}</p>
            <div className="fd-tip-actions">
              <div className="fd-tip-chips" dir="ltr">
                {chips.map((chip) =>
                  chip.action ? (
                    <PromptKey key={chip.action} action={chip.action} className="fd-chip" />
                  ) : (
                    <kbd key={chip.text ?? chip.key} className="fd-chip">
                      {chip.key ? t(chip.key, { ns: chip.ns }) : chip.text}
                    </kbd>
                  ),
                )}
              </div>
              <button
                type="button"
                className="fd-tip-gotit"
                data-testid="tip-gotit"
                onClick={() => {
                  uiSound('confirm');
                  finish(shown);
                }}
              >
                {t('tips.gotIt')}
              </button>
            </div>
          </div>
          <button
            type="button"
            className="fd-tip-close"
            aria-label={t('tips.dismiss')}
            data-testid="tip-dismiss"
            onClick={() => {
              uiSound('back');
              finish(shown);
            }}
          >
            <span className="fd-tip-close-icon">
              <TipIcon name="close" />
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

/** The coach marks of the first play; never shown in Playwright probes (their screenshots stay clean). */
export function TutorialTips() {
  const profile = useGameStore((s) => tipsProfileId(s.account));
  if (tipsDisabledByUrl(window.location.search)) return null;
  // Keyed by profile: a sign-in or sign-out mid-session starts over with that profile's list.
  return <Tips key={profile} profile={profile} />;
}
