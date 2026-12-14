import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { workshopCommands, workshopView } from '../../../game/features/modules/workshop';
import type { CarMods, ModKind } from '../../../content/workshop';
import { modShelf, modsQuote, paintsFor, repairPrice, resprayQuote } from '../../../game/features/workshopRules';
import { plateNumber } from '../../../game/world/worldSigns';
import { gameCommands } from '../../../game/state/GameStore';
import { useGameStore } from '../../hooks/useGameStore';
import { formatNumber } from '../../i18n';
import { handleArrowKey, startGamepadNav } from '../../onboarding/nav';
import './workshop.css';
import { useReturnFocus } from '../../hooks/useReturnFocus';

/**
 * Backlog G10: the workshop dialog. A slot, not a pausing panel, so a colour previews on the car as you move over it
 * (as the tailor previews clothes); the car is held on the bay meanwhile. Esc, the pad's B or Leave closes it.
 */
export default function WorkshopDialog() {
  useReturnFocus();
  const open = useStore(workshopView, (s) => s.open);
  // A portal: the slot column is small and clips; the dialog docks to the screen edge instead.
  return open ? createPortal(<WorkshopBody />, document.body) : null;
}

const TABS = ['paint', 'wheels', 'tint', 'plate'] as const;
type Tab = (typeof TABS)[number];
const TAB_KINDS: Readonly<Record<Exclude<Tab, 'paint'>, readonly ModKind[]>> = {
  wheels: ['rim', 'finish'],
  tint: ['tint'],
  plate: ['plate'],
};

function WorkshopBody() {
  const [tab, setTab] = useState<Tab>('paint');
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const v = useStore(workshopView);
  const cash = useGameStore((s) => s.combat?.cash ?? 0);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const iqd = (n: number): string => t('workshop.price', { price: formatNumber(n, lang) });

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    if (document.pointerLockElement) document.exitPointerLock();
    root.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        workshopCommands.close();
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

  useEffect(() => {
    if (v.note === 'poor' || v.note === 'seen') gameCommands.uiSound('error');
    else if (v.note) gameCommands.uiSound('confirm');
  }, [v.note]);

  const repair = repairPrice(v.condition);
  const quote = resprayQuote({ level: v.heatLevel, searching: v.searching });
  const paints = paintsFor(v.level, v.classLiveries);
  const chosen = v.preview !== v.livery ? v.preview : null;
  const fit = modsQuote(v.mods, v.modsPreview, v.level);

  const modGroup = (kind: ModKind) => (
    <div key={kind} className="workshop-mods" role="radiogroup" aria-label={t(`workshop.kind.${kind}`)}>
      <h4 aria-hidden="true">{t(`workshop.kind.${kind}`)}</h4>
      {modShelf(kind, v.level).map((o) => {
        // The id comes from this kind's own shelf, so it is a valid value for `kind` (TS cannot pair them).
        const pick = { [kind]: o.id } as Partial<CarMods>;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={v.modsPreview[kind] === o.id}
            className="workshop-paint"
            data-mod={`${kind}:${o.id}`}
            disabled={o.locked}
            onFocus={() => workshopCommands.previewMods(pick)}
            onMouseEnter={() => workshopCommands.previewMods(pick)}
            onClick={() => workshopCommands.previewMods(pick)}
          >
            <span dir={kind === 'plate' ? 'ltr' : undefined}>
              {kind === 'plate' ? plateNumber(Number(o.id)) : t(`workshop.mod.${kind}.${o.id}`)}
            </span>
            {o.locked ? (
              <small>{t('workshop.level', { n: formatNumber(o.level, lang) })}</small>
            ) : o.id === v.mods[kind] ? (
              <small>{t('workshop.current')}</small>
            ) : o.price > 0 ? (
              <small>{iqd(o.price)}</small>
            ) : null}
          </button>
        );
      })}
    </div>
  );

  return (
    <div
      className="workshop"
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid="workshop"
    >
      <header className="workshop-head">
        <h2 id={titleId}>{t('workshop.title')}</h2>
        <button type="button" className="workshop-leave" onClick={() => workshopCommands.close()}>
          {t('workshop.leave')}
        </button>
      </header>
      <p className="workshop-cash">{t('workshop.cash', { cash: formatNumber(cash, lang) })}</p>

      <section aria-labelledby={`${titleId}-r`}>
        <h3 id={`${titleId}-r`}>{t('workshop.repair')}</h3>
        <p data-testid="workshop-condition">{t('workshop.condition', { n: formatNumber(v.condition, lang) })}</p>
        <button
          type="button"
          className="workshop-buy"
          data-testid="workshop-repair"
          disabled={repair === 0}
          onClick={() => workshopCommands.repair()}
        >
          {repair === 0 ? t('workshop.goodAsNew') : `${t('workshop.repairFor')} · ${iqd(repair)}`}
        </button>
      </section>

      <div className="workshop-tabs" role="tablist" aria-label={t('workshop.custom')}>
        {TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`${titleId}-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`${titleId}-panel`}
            data-tab={id}
            onClick={() => setTab(id)}
          >
            {t(`workshop.tab.${id}`)}
          </button>
        ))}
      </div>

      {tab === 'paint' ? (
        <section id={`${titleId}-panel`} role="tabpanel" aria-labelledby={`${titleId}-tab-paint`}>
          {quote.refused === 'seen' ? (
            <p className="workshop-warn" role="status">
              {t('workshop.seen')}
            </p>
          ) : quote.clearsHeat ? (
            <p className="workshop-hint">{t('workshop.wanted')}</p>
          ) : null}
          <div className="workshop-paints" role="radiogroup" aria-label={t('workshop.respray')}>
            {paints.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={v.preview === p.id}
                className={`workshop-paint paint-${p.id}`}
                data-paint={p.id}
                disabled={p.locked}
                onFocus={() => workshopCommands.preview(p.id)}
                onMouseEnter={() => workshopCommands.preview(p.id)}
                onClick={() => workshopCommands.preview(p.id)}
              >
                <i aria-hidden="true" />
                <span>{t(`workshop.paint.${p.id}`)}</span>
                {p.locked && <small>{t('workshop.level', { n: formatNumber(p.level, lang) })}</small>}
                {p.id === v.livery && <small>{t('workshop.current')}</small>}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="workshop-buy"
            data-testid="workshop-respray"
            disabled={quote.refused !== null || chosen === null}
            onClick={() => chosen && workshopCommands.respray(chosen)}
          >
            {quote.refused === null ? `${t('workshop.resprayFor')} · ${iqd(quote.price)}` : t('workshop.respray')}
          </button>
        </section>
      ) : (
        <section id={`${titleId}-panel`} role="tabpanel" aria-labelledby={`${titleId}-tab-${tab}`}>
          {TAB_KINDS[tab].map(modGroup)}
          <button
            type="button"
            className="workshop-buy"
            data-testid="workshop-fit"
            disabled={!fit.changed || fit.locked}
            onClick={() => workshopCommands.fit()}
          >
            {fit.changed ? `${t('workshop.fitFor')} · ${iqd(fit.price)}` : t('workshop.fitFor')}
          </button>
        </section>
      )}

      {v.note && (
        <p className={`workshop-note ${v.note}`} role="status" data-testid="workshop-note">
          {t(`workshop.note.${v.note}`)}
        </p>
      )}
    </div>
  );
}
