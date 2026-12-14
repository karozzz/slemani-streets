import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveImport } from '../../../game/state/Account';
import type { ImportOffer, SaveSummary } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { useGameStore } from '../../hooks/useGameStore';
import { formatAgo, formatDuration } from '../format';
import { Dialog, FdButton } from '../primitives';
import type { ImportChoice } from '../../../game/state/guestImport';
import { CheckIcon, CloudIcon, PersonIcon } from './icons';
import { useNow } from './useNow';

function SaveFacts({ save, lang }: { readonly save: SaveSummary; readonly lang: string }) {
  const { t } = useTranslation();
  const now = useNow();
  const progress =
    save.chapter === null
      ? t('acct.import.storyDone')
      : t('acct.import.chapter', {
          n: formatNumber(save.chapter, lang),
          title: save.chapterTitleKey ? t(save.chapterTitleKey) : '',
        });
  return (
    <dl className="acct-save-facts">
      <div className="acct-save-main">
        <dt className="acct-sr">{t('acct.import.character')}</dt>
        <dd>{save.characterName ? <bdi>{save.characterName}</bdi> : t('acct.account.noCharacter')}</dd>
      </div>
      <div>
        <dt className="acct-sr">{t('acct.import.progress')}</dt>
        <dd>{progress}</dd>
      </div>
      <div>
        <dt>{t('acct.import.level')}</dt>
        <dd>{formatNumber(save.level, lang)}</dd>
      </div>
      <div>
        <dt>{t('acct.import.cash')}</dt>
        <dd>
          {formatNumber(save.cash, lang)} {t('hud.currency')}
        </dd>
      </div>
      <div>
        <dt>{t('acct.import.played')}</dt>
        <dd>{formatDuration(save.playSeconds, t, lang)}</dd>
      </div>
      <div>
        <dt>{t('acct.import.saved')}</dt>
        <dd>{formatAgo(save.savedAt, now, t, lang)}</dd>
      </div>
    </dl>
  );
}

function SaveCard({
  save,
  label,
  icon,
  lang,
  selected,
  onSelect,
  testId,
}: {
  readonly save: SaveSummary;
  readonly label: string;
  readonly icon: ReactNode;
  readonly lang: string;
  readonly selected?: boolean;
  readonly onSelect?: () => void;
  readonly testId: string;
}) {
  const body = (
    <>
      <span className="acct-save-head">
        <span className="acct-card-icon" aria-hidden="true">
          {icon}
        </span>
        <strong>{label}</strong>
        {onSelect && (
          <span className="acct-radio" aria-hidden="true">
            {selected && <CheckIcon />}
          </span>
        )}
      </span>
      <SaveFacts save={save} lang={lang} />
    </>
  );
  if (!onSelect) {
    return (
      <div className="acct-save" data-testid={testId}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected === true}
      className={`acct-save acct-save-pick${selected ? ' on' : ''}`}
      data-testid={testId}
      onClick={onSelect}
    >
      {body}
    </button>
  );
}

function Offer({ offer }: { readonly offer: ImportOffer }) {
  const { t, i18n } = useTranslation();
  const [chosen, setChosen] = useState<ImportChoice | null>(null);
  const [picked, setPicked] = useState<ImportChoice | null>(null);
  const conflict = offer.kind === 'conflict' && offer.cloud !== null;
  const decide = (choice: ImportChoice): void => {
    if (chosen !== null) return;
    setChosen(choice);
    resolveImport(choice);
  };

  return (
    <Dialog
      testId="import-dialog"
      title={conflict ? t('acct.import.titleConflict') : t('acct.import.titleOffer')}
      onCancel={() => undefined}
      actions={
        conflict ? (
          <FdButton
            variant="primary"
            sound="confirm"
            disabled={picked === null || chosen !== null}
            data-testid="import-confirm"
            onClick={() => picked && decide(picked)}
          >
            {t('acct.import.confirm')}
          </FdButton>
        ) : (
          <>
            <FdButton
              variant="primary"
              sound="confirm"
              disabled={chosen !== null}
              data-autofocus
              data-testid="import-guest"
              onClick={() => decide('guest')}
            >
              {t('acct.import.bring')}
            </FdButton>
            <FdButton
              variant="secondary"
              disabled={chosen !== null}
              data-testid="import-cloud"
              onClick={() => decide('cloud')}
            >
              {t('acct.import.fresh')}
            </FdButton>
          </>
        )
      }
    >
      {conflict && offer.cloud ? (
        <>
          <p>{t('acct.import.conflictBody')}</p>
          <div className="acct-save-grid" role="radiogroup" aria-label={t('acct.import.titleConflict')}>
            <SaveCard
              save={offer.guest}
              label={t('acct.import.thisBrowser')}
              icon={<PersonIcon />}
              lang={i18n.language}
              selected={picked === 'guest'}
              onSelect={() => setPicked('guest')}
              testId="import-pick-guest"
            />
            <SaveCard
              save={offer.cloud}
              label={t('acct.import.yourAccount')}
              icon={<CloudIcon />}
              lang={i18n.language}
              selected={picked === 'cloud'}
              onSelect={() => setPicked('cloud')}
              testId="import-pick-cloud"
            />
          </div>
          <p className="acct-hint" role="status" data-testid="import-effect">
            {picked === 'guest'
              ? t('acct.import.effectGuest')
              : picked === 'cloud'
                ? t('acct.import.effectCloud')
                : t('acct.import.effectNone')}
          </p>
        </>
      ) : (
        <>
          <p>{t('acct.import.offerBody')}</p>
          <SaveCard
            save={offer.guest}
            label={t('acct.import.thisBrowser')}
            icon={<PersonIcon />}
            lang={i18n.language}
            testId="import-save"
          />
          <p className="acct-hint">{t('acct.import.keepNote')}</p>
        </>
      )}
    </Dialog>
  );
}

/** First sign-in with guest progress in this browser: a required choice (Esc and clicking outside do nothing). */
export function ImportDialog() {
  const offer = useGameStore((s) => s.importOffer);
  return offer ? (
    <div className="acct-import-layer">
      <Offer offer={offer} />
    </div>
  ) : null;
}
