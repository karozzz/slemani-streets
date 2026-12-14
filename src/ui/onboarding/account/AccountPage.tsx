import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { gameCommands } from '../../../game/state/GameStore';
import { useGameStore } from '../../hooks/useGameStore';
import { formatAgo, isolate } from '../format';
import { closePage, openPage } from '../frontStore';
import { FdButton, Page } from '../primitives';
import { Avatar } from './Avatar';
import { DangerDialog } from './DangerDialog';
import { canSignIn, syncView } from './helpers';
import { CloudIcon, PersonIcon, SignOutIcon, TrashIcon, WarnIcon } from './icons';
import { useNow } from './useNow';

function LegalLinks() {
  const { t } = useTranslation();
  return (
    <nav className="acct-legal-links" aria-label={t('acct.legalNav')}>
      <button type="button" className="acct-link" data-testid="link-privacy" onClick={() => openPage('privacy')}>
        {t('acct.privacy')}
      </button>
      <span aria-hidden="true">·</span>
      <button type="button" className="acct-link" data-testid="link-terms" onClick={() => openPage('terms')}>
        {t('acct.terms')}
      </button>
    </nav>
  );
}

/** Signed in: who you are, cloud-save status, sign out, delete account. Guest: what that means, sign in, erase. */
export function AccountPage() {
  const { t, i18n } = useTranslation();
  const account = useGameStore((s) => s.account);
  const accounts = useGameStore((s) => s.accounts);
  const syncState = useGameStore((s) => s.sync.state);
  const syncAt = useGameStore((s) => s.sync.at);
  const now = useNow();
  const [confirming, setConfirming] = useState(false);
  const online = account?.online === true;
  const view = syncView({ state: syncState, at: syncAt });
  const characterName = account?.characterName.trim() ?? '';

  const syncText =
    view === 'saved'
      ? t('acct.account.saved', { ago: formatAgo(syncAt, now, t, i18n.language) })
      : t(`acct.account.sync_${view}`);

  return (
    <Page title={t('acct.account.title')} onBack={() => void closePage()} testId="account-page">
      <div className="acct-account">
        {online && account ? (
          <>
            <section className="acct-profile" aria-label={t('acct.account.profile')}>
              <Avatar name={account.name} email={account.email} picture={account.picture} size="lg" />
              <div className="acct-profile-text">
                <h3 data-testid="account-name">
                  <bdi>{account.name ?? account.email}</bdi>
                </h3>
                {account.name && account.email && (
                  <p>
                    <bdi dir="ltr">{account.email}</bdi>
                  </p>
                )}
                <span className="acct-badge">{t('acct.account.google')}</span>
              </div>
            </section>

            <section className={`acct-card acct-sync acct-sync-${view}`} data-testid="cloud-save" data-sync={view}>
              <span className="acct-card-icon" aria-hidden="true">
                {view === 'error' ? <WarnIcon /> : <CloudIcon />}
              </span>
              <div>
                <h4>{t('acct.account.cloud')}</h4>
                <p role="status" aria-live="polite">
                  {syncText}
                </p>
              </div>
            </section>

            <dl className="acct-facts">
              <div>
                <dt>{t('acct.account.character')}</dt>
                <dd>{characterName ? <bdi>{characterName}</bdi> : t('acct.account.noCharacter')}</dd>
              </div>
            </dl>

            <div className="acct-row">
              <FdButton
                variant="secondary"
                icon={<SignOutIcon />}
                data-testid="sign-out"
                onClick={() => gameCommands.signOut()}
              >
                {t('acct.account.signOut')}
              </FdButton>
            </div>

            <section className="acct-danger-zone" aria-labelledby="acct-danger-h">
              <h4 id="acct-danger-h">{t('acct.account.dangerTitle')}</h4>
              <p>{t('acct.account.deleteHelp')}</p>
              <FdButton
                variant="danger"
                icon={<TrashIcon />}
                data-testid="delete-account"
                onClick={() => setConfirming(true)}
              >
                {t('acct.account.delete')}
              </FdButton>
            </section>
          </>
        ) : (
          <>
            <section className="acct-card acct-guest-card">
              <span className="acct-card-icon" aria-hidden="true">
                <PersonIcon />
              </span>
              <div>
                <h4>{t('acct.guestPage.title')}</h4>
                <p>{t('acct.guestPage.body')}</p>
                <p className="acct-hint">{t('acct.guestPage.warn')}</p>
                {characterName && (
                  <p className="acct-hint">{t('acct.guestPage.character', { name: isolate(characterName) })}</p>
                )}
              </div>
            </section>

            {canSignIn(accounts) && (
              <section className="acct-cta">
                <div>
                  <h4>{t('acct.guestPage.ctaTitle')}</h4>
                  <p>{t('acct.guestPage.ctaBody')}</p>
                </div>
                <FdButton variant="primary" data-testid="guest-signin" onClick={() => openPage('signin')}>
                  {t('acct.signIn')}
                </FdButton>
              </section>
            )}
            {(accounts === 'offline' || accounts === 'error') && (
              <p className="acct-inline-note">
                {t(accounts === 'offline' ? 'acct.signin.offline' : 'acct.signin.unavailable')}
              </p>
            )}

            <section className="acct-danger-zone" aria-labelledby="acct-danger-h">
              <h4 id="acct-danger-h">{t('acct.account.dangerTitle')}</h4>
              <p>{t('acct.guestPage.eraseHelp')}</p>
              <FdButton
                variant="danger"
                icon={<TrashIcon />}
                data-testid="delete-account"
                onClick={() => setConfirming(true)}
              >
                {t('acct.guestPage.erase')}
              </FdButton>
            </section>
          </>
        )}
        <LegalLinks />
      </div>

      {confirming && (
        <DangerDialog
          testId="delete-dialog"
          title={online ? t('acct.delete.title') : t('acct.erase.title')}
          paragraphs={
            online
              ? [t('acct.delete.body'), t('acct.delete.guestKept')]
              : [t('acct.erase.body'), t('acct.erase.cloudKept')]
          }
          checkLabel={t('acct.delete.understand')}
          confirmLabel={online ? t('acct.delete.confirm') : t('acct.erase.confirm')}
          failedLabel={online ? t('acct.delete.failed') : t('acct.erase.failed')}
          run={() => gameCommands.deleteAccount()}
          onClose={() => setConfirming(false)}
        />
      )}
    </Page>
  );
}
