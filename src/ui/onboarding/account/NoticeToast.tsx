import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { gameStore } from '../../../game/state/GameStore';
import { useGameStore } from '../../hooks/useGameStore';
import { uiSound } from '../primitives';
import { NOTICE_MS, noticeView } from './helpers';
import { CheckIcon, CloseIcon, InfoIcon, WarnIcon } from './icons';

function dismiss(): void {
  gameStore.setState({ notice: null });
}

/** The one-off account message (signed in, cancelled, deleted …) at the bottom of the title; hides itself after 6 s. */
export function NoticeToast() {
  const { t } = useTranslation();
  const stored = useGameStore((s) => s.notice);
  const visible = useGameStore((s) => s.session === 'title');
  const notice = visible ? stored : null;
  useEffect(() => {
    if (notice === null) return undefined;
    if (noticeView(notice).tone === 'warn') uiSound('error');
    const id = setTimeout(dismiss, NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);
  const view = notice === null ? null : noticeView(notice);
  return (
    <div className="acct-toast-region" role="status" aria-live="polite">
      {view && (
        <div className={`acct-toast acct-toast-${view.tone}`} data-testid="notice" data-notice={notice}>
          <span className="acct-toast-icon" aria-hidden="true">
            {view.tone === 'success' ? <CheckIcon /> : view.tone === 'warn' ? <WarnIcon /> : <InfoIcon />}
          </span>
          <span className="acct-toast-text">{t(view.key)}</span>
          <button type="button" className="acct-toast-close" aria-label={t('acct.dismiss')} onClick={dismiss}>
            <CloseIcon />
          </button>
        </div>
      )}
    </div>
  );
}
