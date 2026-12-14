import { useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { beginGoogleLogin } from '../../../game/state/Account';
import { useGameStore } from '../../hooks/useGameStore';
import { closePage, openPage } from '../frontStore';
import { FdButton, Page, uiSound } from '../primitives';
import { GoogleButton } from './GoogleButton';
import { canSignIn } from './helpers';
import { CloudIcon, GiftIcon, ShieldIcon } from './icons';

type Problem = 'offline' | 'unavailable' | null;

function Benefit({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <li className="acct-benefit">
      <span className="acct-benefit-icon" aria-hidden="true">
        {icon}
      </span>
      <span>
        <strong>{title}</strong>
        <span className="acct-benefit-text">{text}</span>
      </span>
    </li>
  );
}

/** Why sign in, what is stored, and the Google button (branding guidelines) beside "Play as guest". */
export function SignInPage() {
  const { t } = useTranslation();
  const accounts = useGameStore((s) => s.accounts);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const available = canSignIn(accounts);

  const start = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    const outcome = await beginGoogleLogin();
    if (outcome === 'redirecting') return;
    setBusy(false);
    setProblem(outcome);
    uiSound('error');
  };

  const notice =
    problem === 'offline' || accounts === 'offline'
      ? 'acct.signin.offline'
      : problem === 'unavailable' || accounts === 'error'
        ? 'acct.signin.unavailable'
        : null;

  return (
    <Page title={t('acct.signin.title')} onBack={() => void closePage()} testId="signin-page">
      <div className="acct-signin">
        <h3 className="acct-headline">{t('acct.signin.headline')}</h3>
        <p className="acct-lede">{t('acct.signin.lede')}</p>
        <ul className="acct-benefits">
          <Benefit icon={<CloudIcon />} title={t('acct.signin.b1')} text={t('acct.signin.b1t')} />
          <Benefit icon={<ShieldIcon />} title={t('acct.signin.b2')} text={t('acct.signin.b2t')} />
          <Benefit icon={<GiftIcon />} title={t('acct.signin.b3')} text={t('acct.signin.b3t')} />
        </ul>

        <div className="acct-actions">
          <GoogleButton onClick={() => void start()} disabled={!available} busy={busy} />
          <p className="acct-busy" role="status" aria-live="polite">
            {busy ? t('acct.signin.busy') : ''}
          </p>
          {notice && (
            <p className="acct-inline-note acct-warn" role="alert" data-testid="signin-problem">
              {t(notice)}
            </p>
          )}
          <p className="acct-or" aria-hidden="true">
            <span>{t('acct.or')}</span>
          </p>
          <FdButton
            variant="secondary"
            className="acct-guest-btn"
            data-testid="play-as-guest"
            onClick={() => closePage()}
          >
            {t('acct.signin.guest')}
          </FdButton>
          <p className="acct-hint">{t('acct.signin.guestNote')}</p>
        </div>

        <div className="acct-fine">
          <p>{t('acct.signin.stored')}</p>
          <p>
            <Trans
              i18nKey="acct.signin.consent"
              components={{
                terms: <button type="button" className="acct-link" onClick={() => openPage('terms')} />,
                privacy: <button type="button" className="acct-link" onClick={() => openPage('privacy')} />,
              }}
            />
          </p>
        </div>
      </div>
    </Page>
  );
}
