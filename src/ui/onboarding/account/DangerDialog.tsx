import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, FdButton, uiSound } from '../primitives';

export interface DangerDialogProps {
  readonly title: string;
  readonly paragraphs: readonly string[];
  readonly checkLabel: string;
  readonly confirmLabel: string;
  readonly failedLabel: string;
  /** Does the deletion; true when it worked (the page then reloads, so the dialog stays busy). */
  readonly run: () => Promise<boolean>;
  readonly onClose: () => void;
  readonly testId: string;
}

/** Destructive confirmation: the solid button stays disabled until "I understand this can't be undone" is ticked. */
export function DangerDialog({
  title,
  paragraphs,
  checkLabel,
  confirmLabel,
  failedLabel,
  run,
  onClose,
  testId,
}: DangerDialogProps) {
  const { t } = useTranslation();
  const checkId = useId();
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const confirm = async (): Promise<void> => {
    setBusy(true);
    setFailed(false);
    const ok = await run();
    if (ok) return;
    setBusy(false);
    setFailed(true);
    uiSound('error');
  };

  return (
    <Dialog
      title={title}
      tone="danger"
      testId={testId}
      onCancel={() => {
        if (!busy) onClose();
      }}
      actions={
        <>
          <FdButton variant="secondary" sound="back" disabled={busy} onClick={onClose} data-autofocus>
            {t('acct.cancel')}
          </FdButton>
          <FdButton
            variant="danger"
            className="fd-solid"
            sound="confirm"
            disabled={!understood || busy}
            aria-busy={busy}
            data-testid="confirm-delete"
            onClick={() => void confirm()}
          >
            {busy ? t('acct.working') : confirmLabel}
          </FdButton>
        </>
      }
    >
      {paragraphs.map((p) => (
        <p key={p}>{p}</p>
      ))}
      <label className="acct-check" htmlFor={checkId}>
        <input
          id={checkId}
          type="checkbox"
          checked={understood}
          disabled={busy}
          data-testid="delete-understand"
          onChange={(e) => setUnderstood(e.target.checked)}
        />
        <span>{checkLabel}</span>
      </label>
      {failed && (
        <p className="acct-inline-note acct-danger" role="alert" data-testid="delete-failed">
          {failedLabel}
        </p>
      )}
    </Dialog>
  );
}
