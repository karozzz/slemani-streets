import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { featureCommands } from '../../game/features/featureStore';
import { handleArrowKey, startGamepadNav } from '../onboarding/nav';
import { FEATURE_PANELS, FEATURE_SLOTS } from './registry';
import { useFeatureStore } from './useFeatureStore';
import './featureUi.css';
import { useReturnFocus } from '../hooks/useReturnFocus';

/** The open feature panel, if any (`host.openPanel`); unknown ids render nothing and are logged once. */
export function FeaturePanelHost() {
  const id = useFeatureStore((s) => s.panel);
  const Panel = id ? FEATURE_PANELS.get(id) : undefined;
  useEffect(() => {
    if (id && !Panel) console.error(`no panel.tsx for feature "${id}"`);
  }, [id, Panel]);
  // eslint-disable-next-line react-hooks/static-components -- Panel comes from a module-level map built once at import, never created in render.
  return Panel ? <Panel /> : null;
}

/** Every feature's HUD slot, in folder order, in one column under the heat meter. */
export function FeatureSlots() {
  return (
    <div className="feature-slots">
      {FEATURE_SLOTS.map(({ id, Component }) => (
        <Component key={id} />
      ))}
    </div>
  );
}

/**
 * The frame every feature panel uses: a labelled modal dialog with a visible Close, Esc and the pad's B to close,
 * arrow keys / D-pad between its controls, focus moved in on open. One column at ≤ 480 px; mirrors in RTL.
 */
export function PanelFrame({ title, testId, children }: { title: string; testId: string; children: ReactNode }) {
  useReturnFocus();
  const { t } = useTranslation('features');
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.querySelector<HTMLElement>('button, [href], input, select, [tabindex]:not([tabindex="-1"])')?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        // Escape closes the panel only: the pause menu's Escape must not open behind it.
        e.preventDefault();
        e.stopImmediatePropagation();
        featureCommands.closePanel();
        return;
      }
      if (handleArrowKey(root, e)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    const stopPad = startGamepadNav(() => true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      stopPad();
    };
  }, []);
  return (
    <div className="panel-scrim">
      <div
        ref={ref}
        className="panel-frame"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={testId}
      >
        <header className="panel-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="panel-close" onClick={() => featureCommands.closePanel()}>
            {t('photo.close')}
          </button>
        </header>
        <div className="panel-body">{children}</div>
      </div>
    </div>
  );
}
