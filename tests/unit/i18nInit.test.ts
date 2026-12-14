import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type I18nModule = typeof import('../../src/ui/i18n');

const BUNDLES: Record<string, Record<string, string>> = {
  en: { hello: 'Hello' },
  ckb: { hello: 'سڵاو' },
  ar: { hello: 'مرحبا' },
};

const documentElement = { lang: '', dir: '' };
let requests: string[];
let failing: ReadonlySet<string>;

function stubEnvironment(search: string, failingLanguages: readonly string[]): void {
  requests = [];
  failing = new Set(failingLanguages);
  vi.stubGlobal('location', { search });
  vi.stubGlobal('document', { documentElement });
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
  });
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      requests.push(url);
      const lng = /\/locales\/([a-z]+)\//.exec(url)?.[1] ?? '';
      if (failing.has(lng)) return Promise.resolve(new Response('unavailable', { status: 503 }));
      return Promise.resolve(Response.json({ ...BUNDLES[lng] }));
    }),
  );
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
}

async function freshModule(): Promise<I18nModule> {
  vi.resetModules();
  return import('../../src/ui/i18n');
}

/** Requests for a language's main bundle (`common`; optional namespaces are fetched alongside). */
function requestsFor(lng: string): number {
  return requests.filter((u) => u.includes(`/locales/${lng}/common`)).length;
}

beforeEach(() => {
  documentElement.lang = '';
  documentElement.dir = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('initI18n', () => {
  it('loads only the active language and English', async () => {
    stubEnvironment('?lang=ckb', []);
    const { initI18n } = await freshModule();
    const i18n = await initI18n();
    expect(i18n.language).toBe('ckb');
    expect(i18n.t('hello')).toBe('سڵاو');
    expect(requestsFor('ar')).toBe(0);
    expect(requestsFor('en')).toBe(1);
  });

  it('boots when a non-active language is down', async () => {
    stubEnvironment('?lang=en', ['ar']);
    const { initI18n } = await freshModule();
    const i18n = await initI18n();
    expect(i18n.language).toBe('en');
    expect(i18n.t('hello')).toBe('Hello');
    expect(requestsFor('ar')).toBe(0);
  });

  it('retries a failing active language and then falls back to English', async () => {
    stubEnvironment('?lang=ar', ['ar']);
    const { initI18n } = await freshModule();
    const i18n = await initI18n();
    expect(requestsFor('ar')).toBe(3);
    expect(i18n.language).toBe('en');
    expect(i18n.t('hello')).toBe('Hello');
    expect(documentElement.lang).toBe('en');
    expect(documentElement.dir).toBe('ltr');
  });

  it('throws a typed error when nothing can be loaded', async () => {
    stubEnvironment('?lang=ar', ['ar', 'en']);
    const { initI18n, LocaleLoadError } = await freshModule();
    await expect(initI18n()).rejects.toBeInstanceOf(LocaleLoadError);
    expect(requestsFor('en')).toBe(3);
  });
});

describe('ensureLanguage', () => {
  it('loads a language on demand once and adds its bundle', async () => {
    stubEnvironment('?lang=en', []);
    const { initI18n, ensureLanguage } = await freshModule();
    const i18n = await initI18n();
    const [first, second] = await Promise.all([ensureLanguage('ar'), ensureLanguage('ar')]);
    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(await ensureLanguage('ar')).toBe(true);
    expect(requestsFor('ar')).toBe(1);
    expect(i18n.getResource('ar', 'common', 'hello')).toBe('مرحبا');
  });

  it('loads the bundle when the language is switched and applies the document direction', async () => {
    stubEnvironment('?lang=en', []);
    const { initI18n } = await freshModule();
    const i18n = await initI18n();
    await i18n.changeLanguage('ckb');
    await vi.waitFor(() => expect(i18n.t('hello')).toBe('سڵاو'));
    expect(documentElement.lang).toBe('ckb');
    expect(documentElement.dir).toBe('rtl');
  });

  it('reports a failed on-demand load without throwing', async () => {
    stubEnvironment('?lang=en', ['ckb']);
    const { initI18n, ensureLanguage } = await freshModule();
    const i18n = await initI18n();
    expect(await ensureLanguage('ckb')).toBe(false);
    expect(i18n.getResource('ckb', 'common', 'hello')).toBeUndefined();
  });
});
