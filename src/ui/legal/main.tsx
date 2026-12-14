import '@fontsource/noto-sans-arabic/400.css';
import '@fontsource/noto-sans-arabic/600.css';
import '@fontsource/noto-sans-arabic/700.css';
import '@fontsource/noto-sans-arabic/800.css';
import '../styles/tokens.css';
import '../styles/onboarding.css';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';
import { LegalDocument } from '../onboarding/account/LegalDocument';
import type { LegalDoc } from '../onboarding/account/legal';
import { Logo } from '../onboarding/primitives';
import { ensureLanguage, initI18n, LANGUAGES, isLanguage } from '../i18n';

function docOf(): LegalDoc {
  return document.body.dataset.doc === 'terms' ? 'terms' : 'privacy';
}

function LegalSite({ doc }: { readonly doc: LegalDoc }) {
  const { t, i18n } = useTranslation();
  const other: LegalDoc = doc === 'privacy' ? 'terms' : 'privacy';
  useEffect(() => {
    document.title = `${t(`legal.${doc}.title`)} · ${t('title')}`;
  }, [t, doc, i18n.language]);
  const choose = (lang: string): void => {
    if (!isLanguage(lang)) return;
    void ensureLanguage(lang).then(() => i18n.changeLanguage(lang));
  };
  const query = (path: string): string => {
    const lang = i18n.language;
    return lang === 'ckb' ? path : `${path}?lang=${lang}`;
  };
  return (
    <div className="legal-shell">
      <header className="legal-bar">
        <a className="legal-home" href="/" aria-label={t('legal.toGame')}>
          <Logo size="small" />
        </a>
        <div className="legal-bar-end">
          <div className="legal-langs" role="group" aria-label={t('lang.label')}>
            {LANGUAGES.map((l) => (
              <button key={l} type="button" lang={l} aria-pressed={i18n.language === l} onClick={() => choose(l)}>
                {t(`lang.${l}`)}
              </button>
            ))}
          </div>
          <a className="legal-back" href="/">
            {t('legal.toGame')}
          </a>
        </div>
      </header>
      <main className="legal-card">
        <LegalDocument doc={doc} />
      </main>
      <footer className="legal-foot">
        <a href={query(`/${other}`)}>{t(`legal.${other}.title`)}</a>
        <a href="/">{t('legal.toGame')}</a>
      </footer>
    </div>
  );
}

async function start(): Promise<void> {
  const root = document.getElementById('root');
  if (!root) return;
  try {
    await initI18n();
  } catch {
    const p = document.createElement('p');
    p.textContent = 'This page could not be loaded. Please reload it.';
    root.append(p);
    return;
  }
  createRoot(root).render(<LegalSite doc={docOf()} />);
}

void start();
