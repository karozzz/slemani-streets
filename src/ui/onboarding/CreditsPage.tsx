import { useTranslation } from 'react-i18next';
import { BRAND_INTRO } from '../../content/brandIntro';
import { CREDIT_SECTIONS, type CreditEntry } from '../../content/credits';
import { useGameStore } from '../hooks/useGameStore';
import { Page } from './primitives';

function Entry({ entry }: { readonly entry: CreditEntry }) {
  const { t } = useTranslation();
  return (
    <li className="fd-credit">
      <div className="fd-credit-line" dir="ltr">
        {entry.url ? (
          <a
            href={entry.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('credits.openLink', { name: entry.name })}
          >
            {entry.name}
          </a>
        ) : (
          <span className="fd-credit-name">{entry.name}</span>
        )}
        <span className="fd-credit-license">{entry.license}</span>
      </div>
      {entry.notice && (
        <p className="fd-credit-notice" dir="ltr">
          {entry.notice}
        </p>
      )}
    </li>
  );
}

/** Credits and licences (data from `content/credits.ts`), plus the attribution strings of the loaded city data. */
export function CreditsPage({ onBack }: { readonly onBack: () => void }) {
  const { t } = useTranslation();
  const attribution = useGameStore((s) => s.attribution);
  return (
    <Page title={t('credits.title')} onBack={onBack} testId="credits" width="wide">
      <p className="fd-credits-maker" data-testid="credits-maker">
        <span dir="auto">{t('brand.madeBy')}</span> <bdi>{BRAND_INTRO.studio}</bdi>
      </p>
      <ul className="fd-credits-makers">
        {BRAND_INTRO.makers.map((maker) => (
          <li key={maker.name}>
            <bdi>{maker.name}</bdi> ·{' '}
            <a href={maker.siteUrl} target="_blank" rel="noopener noreferrer" dir="ltr">
              {maker.site}
            </a>
          </li>
        ))}
      </ul>
      <div className="fd-credits">
        {CREDIT_SECTIONS.map((section) => (
          <section key={section.id} className="fd-credits-section" data-section={section.id}>
            <h3>{t(section.titleKey)}</h3>
            {section.noteKey && <p className="fd-credits-note">{t(section.noteKey)}</p>}
            {section.entries.length > 0 && (
              <ul>
                {section.entries.map((entry) => (
                  <Entry key={entry.name} entry={entry} />
                ))}
              </ul>
            )}
          </section>
        ))}
        {attribution.length > 0 && (
          <section className="fd-credits-section fd-credits-wide" data-section="live">
            <h3>{t('credits.liveData')}</h3>
            <ul>
              {attribution.map((line) => (
                <li key={line} className="fd-credit">
                  <p className="fd-credit-notice" dir="ltr">
                    {line}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Page>
  );
}
