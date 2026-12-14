import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CharacterSchema } from '../../../content/character';
import { STUDIO_TABS, type StudioTabId } from '../../../content/studio';
import { gameCommands } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { isolate } from '../format';
import { BackArrow, Dialog, FdButton, uiSound } from '../primitives';
import { Tabs } from './controls';
import { Glyph } from './icons';
import {
  checkName,
  defaultCharacter,
  initialState,
  lookOf,
  nameMessageKey,
  previewOf,
  randomCharacter,
  studioReducer,
} from './model';
import { AppearancePanel, ClothingPanel, IdentityPanel } from './panels';
import { StageControls, StageSurface } from './Stage';

const TAB_ICONS: Readonly<Record<StudioTabId, 'person' | 'face' | 'shirt'>> = {
  identity: 'person',
  appearance: 'face',
  clothing: 'shirt',
};

/** The title screen exists unless the game was opened by a test probe without the front door. */
function hasTitleToReturnTo(): boolean {
  const params = new URLSearchParams(location.search);
  return !(params.has('probe') && !params.has('front'));
}

/**
 * Character studio (ADR-032): the player stands in Sara Square under a portrait camera while this layer offers the
 * options in a side panel (name, look, skin, hair, clothes), a view toolbar and a confirmation step. Every change is
 * previewed live on the model; Continue asks for confirmation before the story starts.
 */
export function Studio() {
  const { t, i18n } = useTranslation();
  const [state, dispatch] = useReducer(studioReducer, undefined, initialState);
  const c = state.character;
  const [tab, setTab] = useState<StudioTabId>('identity');
  const [touched, setTouched] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const idPrefix = useId();
  const [canBack] = useState(hasTitleToReturnTo);
  const check = checkName(c.name);

  useEffect(() => {
    gameCommands.previewCharacter(previewOf(c));
  }, [c]);

  useEffect(() => {
    document.body.classList.add('stu-open');
    return () => document.body.classList.remove('stu-open');
  }, []);

  useEffect(() => {
    const finePointer = matchMedia('(pointer: fine)').matches;
    if (finePointer) nameRef.current?.focus({ preventScroll: true });
  }, []);

  const back = useCallback((): void => {
    if (!canBack) return;
    uiSound('back');
    gameCommands.cancelCreator();
  }, [canBack]);

  useEffect(() => {
    if (confirming) return undefined;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        back();
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (e.target instanceof HTMLInputElement) return;
        e.preventDefault();
        dispatch({ type: 'undo' });
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirming, back]);

  const showProblem =
    !check.ok && (check.reason === 'empty' ? attempted : check.reason === 'tooShort' ? touched || attempted : true);
  const attemptContinue = (): void => {
    if (check.ok) {
      uiSound('open');
      setConfirming(true);
      return;
    }
    uiSound('error');
    setAttempted(true);
    setTab('identity');
    window.setTimeout(() => nameRef.current?.focus(), 0);
  };

  /** Starts the new game with the story (Mam Rahim waiting) or in free roam (no missions, just the city). */
  const start = (story: boolean): void => {
    if (starting) return;
    setStarting(true);
    gameCommands.updateSettings({ storyMissions: story });
    gameCommands.finishCreator(CharacterSchema.parse(c));
  };

  const look = lookOf(c.outfit);
  const tabs = STUDIO_TABS.map((def) => ({
    id: def.id,
    label: t(def.labelKey),
    icon: <Glyph name={TAB_ICONS[def.id]} />,
  }));
  const steps = [t('studio.steps.create'), t('studio.steps.confirm')];
  const step = confirming ? 1 : 0;

  return (
    <section className="stu-root" data-testid="creator" aria-label={t('studio.title')}>
      <StageSurface />
      <div className="stu-stage-ui">
        <header className="stu-header">
          <div className="stu-top-start">
            {canBack && (
              <FdButton
                variant="ghost"
                sound="back"
                className="stu-back"
                icon={<BackArrow />}
                data-testid="creator-back"
                onClick={back}
              >
                {t('front.back')}
              </FdButton>
            )}
          </div>
          <div className="stu-heading">
            <h2 className="stu-title">{t('studio.title')}</h2>
            <ol className="stu-steps" aria-label={t('studio.steps.label')}>
              {steps.map((label, i) => (
                <li key={label} className={i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}>
                  <span className="stu-step-n" aria-hidden="true">
                    {formatNumber(i + 1, i18n.language)}
                  </span>
                  {label}
                </li>
              ))}
            </ol>
          </div>
          <div className="stu-top-end" />
        </header>
        <p className="stu-hint" aria-hidden="true">
          {t('studio.stage.hint')}
        </p>
        <StageControls />
      </div>

      <aside className="stu-panel" data-testid="creator-panel">
        <Tabs label={t('studio.tabs.label')} tabs={tabs} active={tab} onChange={setTab} idPrefix={idPrefix} />
        <div
          className="stu-body"
          role="tabpanel"
          id={`${idPrefix}-panel`}
          aria-labelledby={`${idPrefix}-tab-${tab}`}
          key={tab}
        >
          {tab === 'identity' && (
            <IdentityPanel
              character={c}
              dispatch={dispatch}
              check={check}
              showProblem={showProblem}
              onBlurName={() => setTouched(true)}
              nameRef={nameRef}
            />
          )}
          {tab === 'appearance' && <AppearancePanel character={c} dispatch={dispatch} />}
          {tab === 'clothing' && <ClothingPanel character={c} dispatch={dispatch} />}
        </div>
        <footer className="stu-foot">
          {attempted && !check.ok && (
            <p className="stu-foot-problem" role="status">
              {t(nameMessageKey(check.reason))}
            </p>
          )}
          <div className="stu-foot-row">
            <div className="stu-tools">
              <FdButton
                variant="secondary"
                className="stu-tool"
                sound="select"
                data-testid="creator-random"
                aria-label={t('studio.actions.random')}
                title={t('studio.actions.random')}
                icon={<Glyph name="dice" />}
                onClick={() => dispatch({ type: 'replace', character: randomCharacter(look, c.name, Math.random) })}
              >
                <span className="stu-tool-label">{t('studio.actions.random')}</span>
              </FdButton>
              <FdButton
                variant="secondary"
                className="stu-tool"
                sound="select"
                data-testid="creator-undo"
                aria-label={t('studio.actions.undo')}
                title={t('studio.actions.undo')}
                disabled={state.history.length === 0}
                icon={<Glyph name="undo" />}
                onClick={() => dispatch({ type: 'undo' })}
              >
                <span className="stu-tool-label">{t('studio.actions.undo')}</span>
              </FdButton>
              <FdButton
                variant="secondary"
                className="stu-tool"
                sound="select"
                data-testid="creator-reset"
                aria-label={t('studio.actions.reset')}
                title={t('studio.actions.reset')}
                icon={<Glyph name="reset" />}
                onClick={() => dispatch({ type: 'replace', character: defaultCharacter(look, c.name) })}
              >
                <span className="stu-tool-label">{t('studio.actions.reset')}</span>
              </FdButton>
            </div>
            <FdButton
              variant="primary"
              className="stu-continue"
              sound={null}
              data-testid="creator-start"
              aria-disabled={!check.ok}
              onFocus={() => {
                if (!check.ok) setAttempted(true);
              }}
              onClick={attemptContinue}
            >
              {t('front.continue')}
            </FdButton>
          </div>
        </footer>
      </aside>

      {confirming && (
        <Dialog
          title={t('studio.confirm.title', { name: isolate(check.ok ? check.name : c.name.trim()) })}
          testId="creator-confirm-dialog"
          onCancel={() => setConfirming(false)}
          actions={
            <>
              <FdButton
                variant="ghost"
                sound="back"
                data-testid="creator-confirm-back"
                onClick={() => setConfirming(false)}
              >
                {t('studio.confirm.back')}
              </FdButton>
              <FdButton
                variant="primary"
                sound="confirm"
                data-autofocus
                disabled={starting}
                data-testid="creator-confirm"
                onClick={() => start(true)}
              >
                {t('studio.confirm.start')}
              </FdButton>
              <FdButton
                variant="ghost"
                sound="confirm"
                disabled={starting}
                data-testid="creator-free-roam"
                onClick={() => start(false)}
              >
                {t('studio.confirm.freeRoam')}
              </FdButton>
            </>
          }
        >
          <dl className="stu-summary">
            <div>
              <dt>{t('studio.look.label')}</dt>
              <dd>{t(`studio.look.${look}`)}</dd>
            </div>
            <div>
              <dt>{t('creator.outfit')}</dt>
              <dd>{t(`creator.outfits.${c.outfit}`)}</dd>
            </div>
          </dl>
          <p>{t('studio.confirm.story')}</p>
          <p className="stu-note stu-free-roam-note">{t('studio.confirm.freeRoamNote')}</p>
        </Dialog>
      )}
    </section>
  );
}
