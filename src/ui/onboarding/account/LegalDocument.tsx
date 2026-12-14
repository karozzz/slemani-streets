import { useTranslation } from 'react-i18next';
import {
  contactEmail,
  formatLegalDate,
  LEGAL_EFFECTIVE_DATE,
  legalSections,
  parseLegalBody,
  type LegalDoc,
} from './legal';

/** The text of the Privacy Policy or the Terms: the same component in the game and on the static pages. */
export function LegalDocument({ doc, heading = true }: { readonly doc: LegalDoc; readonly heading?: boolean }) {
  const { t, i18n } = useTranslation();
  const email = contactEmail();
  const sections = legalSections(doc);
  return (
    <article className="legal-doc" data-doc={doc}>
      {heading && <h1 className="legal-title">{t(`legal.${doc}.title`)}</h1>}
      <p className="legal-effective">
        {t('legal.effective', { date: formatLegalDate(LEGAL_EFFECTIVE_DATE, i18n.language) })}
      </p>
      <p className="legal-intro">{t(`legal.${doc}.intro`)}</p>
      {sections.map((id, index) => {
        const isContact = id === 'contact';
        const bodyKey = isContact ? (email ? 'contact.bodyEmail' : 'contact.bodyNoEmail') : `${id}.body`;
        const titleKey = isContact ? 'contact.title' : `${id}.title`;
        return (
          <section key={id} className="legal-section" aria-labelledby={`legal-${doc}-${id}`}>
            <h2 id={`legal-${doc}-${id}`}>
              <span className="legal-num" aria-hidden="true">
                {new Intl.NumberFormat(i18n.language === 'en' ? 'en' : 'ar-IQ', {
                  numberingSystem: i18n.language === 'en' ? 'latn' : 'arab',
                }).format(index + 1)}
              </span>
              {t(`legal.${doc}.${titleKey}`)}
            </h2>
            {parseLegalBody(t(`legal.${doc}.${bodyKey}`)).map((block, i) =>
              block.kind === 'p' ? (
                <p key={i}>{block.text}</p>
              ) : (
                <ul key={i}>
                  {block.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ),
            )}
            {isContact && email && (
              <p>
                <a href={`mailto:${email}`} dir="ltr" className="legal-mail">
                  {email}
                </a>
              </p>
            )}
          </section>
        );
      })}
    </article>
  );
}
