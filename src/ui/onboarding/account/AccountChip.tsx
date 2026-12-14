import { useTranslation } from 'react-i18next';
import { useGameStore } from '../../hooks/useGameStore';
import { isolate } from '../format';
import { openPage } from '../frontStore';
import { uiSound } from '../primitives';
import { Avatar } from './Avatar';
import { syncView } from './helpers';
import { PersonIcon } from './icons';

/**
 * The account pill in the title screen's top-end corner. Signed in: picture, name and a sync dot, opens the Account
 * page. Guest: "Guest" (opens the Account page, where this browser's data can be erased) and, when accounts exist,
 * a "Sign in" button. With no accounts on this deployment it is a quiet "Guest" chip.
 */
export function AccountChip() {
  const { t } = useTranslation();
  const account = useGameStore((s) => s.account);
  const accounts = useGameStore((s) => s.accounts);
  const syncState = useGameStore((s) => s.sync.state);
  const syncAt = useGameStore((s) => s.sync.at);
  if (!account) return null;
  const open = (page: 'account' | 'signin'): void => {
    uiSound('open');
    openPage(page);
  };

  if (account.online) {
    const name = account.name ?? account.email ?? t('acct.guest');
    const view = syncView({ state: syncState, at: syncAt });
    return (
      <div className="acct-chip acct-chip-in" data-testid="account-chip" data-state="signed-in">
        <button
          type="button"
          className="acct-chip-main"
          aria-label={t('acct.chip.open', { name: isolate(name) })}
          onClick={() => open('account')}
        >
          <Avatar name={account.name} email={account.email} picture={account.picture} />
          <bdi className="acct-chip-name">{name}</bdi>
          <span className={`acct-dot acct-dot-${view}`} role="img" aria-label={t(`acct.sync.${view}`)} />
        </button>
      </div>
    );
  }

  return (
    <div className="acct-chip" data-testid="account-chip" data-state="guest">
      <button
        type="button"
        className="acct-chip-main"
        aria-label={t('acct.chip.openGuest')}
        onClick={() => open('account')}
      >
        <span className="acct-chip-glyph" aria-hidden="true">
          <PersonIcon />
        </span>
        <span className="acct-chip-name">{t('acct.guest')}</span>
      </button>
      {accounts === 'ready' && (
        <button type="button" className="acct-chip-signin" data-testid="chip-signin" onClick={() => open('signin')}>
          {t('acct.signIn')}
        </button>
      )}
      {(accounts === 'offline' || accounts === 'error') && (
        <span className="acct-chip-status" role="status">
          {t(accounts === 'offline' ? 'acct.offlineShort' : 'acct.cloudDownShort')}
        </span>
      )}
    </div>
  );
}
