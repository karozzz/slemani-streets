import '@fontsource/roboto/latin-500.css';
import { useTranslation } from 'react-i18next';
import { uiSound } from '../primitives';

/** The four paths of Google's "G" mark, unmodified (https://developers.google.com/identity/branding-guidelines). */
export function GoogleG() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path
        fill="#EA4335"
        d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.5 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.6 17.7 9.5 24 9.5Z"
      />
      <path
        fill="#4285F4"
        d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.2 5.6c4.2-3.9 7.1-9.6 7.1-17Z"
      />
      <path
        fill="#FBBC05"
        d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.9-6Z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.2-5.6c-2 1.4-4.7 2.3-8.7 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6C6.6 42.6 14.6 48 24 48Z"
      />
    </svg>
  );
}

export interface GoogleButtonProps {
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly busy?: boolean;
}

/**
 * "Sign in with Google" in Google's light, pill-shaped standard button: white fill, 1 px #747775 stroke, #1F1F1F
 * Roboto Medium 14 px text, a 20 px G with 12 px padding and 10 px to the label, 40 px tall. The white button
 * stays white in the dark interface, as the guidelines require.
 */
export function GoogleButton({ onClick, disabled = false, busy = false }: GoogleButtonProps) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="acct-google"
      data-testid="google-login"
      data-autofocus
      disabled={disabled}
      aria-busy={busy}
      onClick={() => {
        if (busy) return;
        uiSound('select');
        onClick();
      }}
    >
      <span className="acct-google-g">
        <GoogleG />
      </span>
      <span className="acct-google-label">{t('acct.signin.google')}</span>
    </button>
  );
}
