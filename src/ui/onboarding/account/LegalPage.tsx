import { useTranslation } from 'react-i18next';
import { closePage } from '../frontStore';
import { Page } from '../primitives';
import { LegalDocument } from './LegalDocument';
import type { LegalDoc } from './legal';

/** The Privacy Policy / Terms page over the title. */
export function LegalPage({ doc }: { readonly doc: LegalDoc }) {
  const { t } = useTranslation();
  return (
    <Page title={t(`legal.${doc}.title`)} onBack={() => void closePage()} testId={doc} width="wide">
      <LegalDocument doc={doc} heading={false} />
    </Page>
  );
}
