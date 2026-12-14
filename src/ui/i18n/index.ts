import i18next, { type Resource } from 'i18next';
import { initReactI18next } from 'react-i18next';

/** Sorani is the default language (ADR-020); `ckb` and `ar` are right-to-left. */
export const LANGUAGES = ['ckb', 'en', 'ar'] as const;
export type Language = (typeof LANGUAGES)[number];
/** Namespaces served as files under `public/locales/<lng>/`. */
const FILE_NAMESPACES = ['common', 'features'] as const;
/** Every namespace; `barks` and `missions` exist only as feature bundles (seams S0). */
export const NAMESPACES = [...FILE_NAMESPACES, 'barks', 'missions'] as const;
export type Namespace = (typeof NAMESPACES)[number];
/** Namespaces a feature bundle may add to (`common` stays the lead's shared file). */
const BUNDLE_NAMESPACES = ['features', 'barks', 'missions'] as const satisfies readonly Namespace[];
/** Namespaces a language can load without: a failure leaves them empty (keys show) instead of failing the language. */
const OPTIONAL_NAMESPACES: ReadonlySet<string> = new Set(['features']);

/**
 * Feature string bundles found by folder: `src/ui/features/<feature>/strings/<namespace>.<lng>.json`, merged into
 * that namespace when the language loads (lazily: only the language in use is fetched). Adding a feature's strings
 * needs no edit to a shared locale file.
 */
const BUNDLES = import.meta.glob<Record<string, unknown>>('../features/*/strings/*.json', { import: 'default' });

/** A bundle path's parts, or null when the name does not follow `<namespace>.<lng>.json` (tests reject those). */
export function parseBundlePath(
  path: string,
): { feature: string; ns: (typeof BUNDLE_NAMESPACES)[number]; lng: Language } | null {
  const m = /\/features\/([A-Za-z0-9]+)\/strings\/([a-z]+)\.([a-z]+)\.json$/.exec(path);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const ns = BUNDLE_NAMESPACES.find((n) => n === m[2]);
  const lng = m[3];
  if (!ns || !isLanguage(lng)) return null;
  return { feature: m[1], ns, lng };
}

/** Deep-merges `from` into `into` (objects merge, everything else replaces). */
function mergeInto(into: Record<string, unknown>, from: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(from)) {
    const cur = into[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur)) {
      mergeInto(cur as Record<string, unknown>, v as Record<string, unknown>);
    } else into[k] = v;
  }
}

/** Loads this language's feature bundles into `out`; a bundle that fails is logged and skipped. */
async function addFeatureBundles(lng: Language, out: Resource[string]): Promise<void> {
  await Promise.all(
    Object.entries(BUNDLES).map(async ([path, load]) => {
      const parts = parseBundlePath(path);
      if (!parts) {
        console.error(`feature strings ${path}: name must be <namespace>.<lng>.json`);
        return;
      }
      if (parts.lng !== lng) return;
      try {
        const data = await load();
        const target = (out[parts.ns] ??= {}) as Record<string, unknown>;
        mergeInto(target, data);
      } catch (err) {
        console.warn(`feature strings ${path} unavailable`, err);
      }
    }),
  );
}
const RTL: ReadonlySet<Language> = new Set<Language>(['ckb', 'ar']);
const STORAGE_KEY = 'shar.lang';

export function isLanguage(v: string | null): v is Language {
  return v !== null && (LANGUAGES as readonly string[]).includes(v);
}

export function dirFor(lang: Language): 'rtl' | 'ltr' {
  return RTL.has(lang) ? 'rtl' : 'ltr';
}

function readStoredLanguage(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function initialLanguage(): Language {
  const q = new URLSearchParams(location.search).get('lang');
  if (isLanguage(q)) return q;
  const stored = readStoredLanguage();
  return isLanguage(stored) ? stored : 'ckb';
}

function applyDocumentLanguage(lang: Language): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = dirFor(lang);
}

/** Thrown by `initI18n` when no language could be loaded at all; `main.tsx` then shows the static fatal screen. */
export class LocaleLoadError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('no locale could be loaded', options);
    this.name = 'LocaleLoadError';
  }
}

const FETCH_RETRIES = 2;
const BACKOFF_MS = 250;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchBundle(lng: Language, ns: string): Promise<Resource[string][string]> {
  let failure: unknown = null;
  for (let attempt = 0; attempt <= FETCH_RETRIES; attempt++) {
    if (attempt > 0) await wait(BACKOFF_MS * attempt);
    try {
      const res = await fetch(`/locales/${lng}/${ns}.json`);
      if (!res.ok) throw new Error(`locale ${lng}/${ns}: HTTP ${res.status}`);
      return (await res.json()) as Resource[string][string];
    } catch (err) {
      failure = err;
    }
  }
  throw failure;
}

async function fetchLanguage(lng: Language): Promise<Resource[string]> {
  const out: Resource[string] = {};
  await Promise.all(
    FILE_NAMESPACES.map(async (ns) => {
      try {
        out[ns] = await fetchBundle(lng, ns);
      } catch (err) {
        if (!OPTIONAL_NAMESPACES.has(ns)) throw err;
        console.warn(`locale ${lng}/${ns} unavailable`, err);
        out[ns] = {};
      }
    }),
  );
  await addFeatureBundles(lng, out);
  for (const ns of NAMESPACES) out[ns] ??= {};
  return out;
}

const loaded = new Set<Language>();
const pending = new Map<Language, Promise<boolean>>();

/**
 * Loads a language's bundles into i18next unless they are already there. Resolves to whether the language is
 * available afterwards; a failure is logged and leaves the fallback language in charge.
 */
export function ensureLanguage(lng: Language): Promise<boolean> {
  if (loaded.has(lng)) return Promise.resolve(true);
  const inFlight = pending.get(lng);
  if (inFlight) return inFlight;
  const task = fetchLanguage(lng).then(
    (bundles) => {
      for (const ns of NAMESPACES) i18next.addResourceBundle(lng, ns, bundles[ns], true, true);
      loaded.add(lng);
      pending.delete(lng);
      return true;
    },
    (err: unknown) => {
      console.warn(`language ${lng} failed to load`, err);
      pending.delete(lng);
      return false;
    },
  );
  pending.set(lng, task);
  return task;
}

let listening = false;

function onLanguageChanged(l: string): void {
  if (!isLanguage(l)) return;
  applyDocumentLanguage(l);
  try {
    localStorage.setItem(STORAGE_KEY, l);
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for this session only.
  }
  void ensureLanguage(l);
}

/**
 * Loads the active language and English (the fallback) only; every other language is fetched when selected.
 * A failing active language drops back to English, and only a total failure throws `LocaleLoadError`.
 */
export async function initI18n(): Promise<typeof i18next> {
  const wanted = initialLanguage();
  const needed: Language[] = wanted === 'en' ? ['en'] : [wanted, 'en'];
  const resources: Resource = {};
  const failures: unknown[] = [];
  await Promise.all(
    needed.map(async (l) => {
      try {
        resources[l] = await fetchLanguage(l);
        loaded.add(l);
      } catch (err) {
        failures.push(err);
        console.warn(`language ${l} failed to load`, err);
      }
    }),
  );
  const lng: Language | null = wanted in resources ? wanted : 'en' in resources ? 'en' : null;
  if (lng === null) throw new LocaleLoadError({ cause: failures[0] });
  await i18next.use(initReactI18next).init({
    lng,
    fallbackLng: 'en',
    ns: [...NAMESPACES],
    defaultNS: 'common',
    resources,
    interpolation: { escapeValue: false },
    returnNull: false,
    react: { bindI18nStore: 'added' },
  });
  applyDocumentLanguage(lng);
  if (!listening) {
    listening = true;
    i18next.on('languageChanged', onLanguageChanged);
  }
  return i18next;
}

const NUMBER_LOCALES: Readonly<Record<Language, { locale: string; numberingSystem: string }>> = {
  ckb: { locale: 'ar-IQ', numberingSystem: 'arab' },
  ar: { locale: 'ar-IQ', numberingSystem: 'arab' },
  en: { locale: 'en', numberingSystem: 'latn' },
};

const formatters: Readonly<Record<Language, Intl.NumberFormat[]>> = { ckb: [], en: [], ar: [] };

function numberLanguage(lang: string): Language {
  if (isLanguage(lang)) return lang;
  const base = lang.split('-')[0] ?? '';
  return isLanguage(base) ? base : 'en';
}

function numberFormat(lang: string, digits: number): Intl.NumberFormat {
  const key = numberLanguage(lang);
  const cache = formatters[key];
  let fmt = cache[digits];
  if (!fmt) {
    const { locale, numberingSystem } = NUMBER_LOCALES[key];
    fmt = new Intl.NumberFormat(locale, {
      numberingSystem,
      maximumFractionDigits: digits,
      minimumFractionDigits: digits,
    });
    cache[digits] = fmt;
  }
  return fmt;
}

/** Sorani and Arabic use Eastern Arabic digits, English uses Latin digits; formatters are cached per language and precision. */
export function formatNumber(value: number, lang: string, digits = 0): string {
  return numberFormat(lang, digits).format(value);
}
