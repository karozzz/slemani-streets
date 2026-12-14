import { useTranslation } from 'react-i18next';
import { useGameStore } from '../hooks/useGameStore';
import { SplashBackdrop } from '../onboarding/Splash';
import { FdButton, Logo } from '../onboarding/primitives';

/** Fatal error screen in the front-door design: what went wrong, and a way to try again. */
export function ErrorScreen() {
  const { t } = useTranslation();
  const errorKey = useGameStore((s) => s.errorKey);
  if (!errorKey) return null;
  return (
    <div className="fd-root">
      <div className="fd-error" role="alert" data-testid="error">
        <SplashBackdrop />
        <div className="fd-error-body">
          <Logo />
          <p>{t(errorKey)}</p>
          <FdButton variant="primary" sound={null} data-autofocus onClick={() => location.reload()}>
            {t('error.reload')}
          </FdButton>
        </div>
      </div>
    </div>
  );
}
