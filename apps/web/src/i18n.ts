import { createContext, useContext } from 'react';
import type { Dict, Key } from './locales/uk.ts';

export type { Dict, Key } from './locales/uk.ts';

export type Lang = 'uk' | 'en' | 'pt' | 'es' | 'fr' | 'it' | 'de' | 'nl' | 'cs' | 'pl' | 'ru';

/** Languages in the picker, each in its own name. */
export const LANGS: { code: Lang; label: string; locale: string }[] = [
  { code: 'uk', label: 'Українська', locale: 'uk-UA' },
  { code: 'en', label: 'English', locale: 'en-GB' },
  { code: 'pt', label: 'Português', locale: 'pt-PT' },
  { code: 'es', label: 'Español', locale: 'es-ES' },
  { code: 'fr', label: 'Français', locale: 'fr-FR' },
  { code: 'it', label: 'Italiano', locale: 'it-IT' },
  { code: 'de', label: 'Deutsch', locale: 'de-DE' },
  { code: 'nl', label: 'Nederlands', locale: 'nl-NL' },
  { code: 'cs', label: 'Čeština', locale: 'cs-CZ' },
  { code: 'pl', label: 'Polski', locale: 'pl-PL' },
  { code: 'ru', label: 'Русский', locale: 'ru-RU' },
];

/**
 * Each language's words, a file of its own that is loaded only when the app is read in that
 * language: of eleven languages a person reads one, and the other ten are a third of what
 * the app would otherwise load and take in before it shows anything.
 */
const LOADERS: Record<Lang, () => Promise<Dict>> = {
  uk: () => import('./locales/uk.ts').then((m) => m.uk),
  en: () => import('./locales/en.ts').then((m) => m.en),
  pt: () => import('./locales/pt.ts').then((m) => m.pt),
  es: () => import('./locales/es.ts').then((m) => m.es),
  fr: () => import('./locales/fr.ts').then((m) => m.fr),
  it: () => import('./locales/it.ts').then((m) => m.it),
  de: () => import('./locales/de.ts').then((m) => m.de),
  nl: () => import('./locales/nl.ts').then((m) => m.nl),
  cs: () => import('./locales/cs.ts').then((m) => m.cs),
  pl: () => import('./locales/pl.ts').then((m) => m.pl),
  ru: () => import('./locales/ru.ts').then((m) => m.ru),
};

export const isLang = (code: unknown): code is Lang =>
  typeof code === 'string' && Object.hasOwn(LOADERS, code);

const loaded = new Map<Lang, Promise<Dict>>();

/** A language's words, loaded once. */
export function loadDict(lang: Lang): Promise<Dict> {
  let dict = loaded.get(lang);
  if (!dict) {
    dict = LOADERS[lang]();
    loaded.set(lang, dict);
    // Not kept when it failed (no connection for a file not kept yet): asked again next time.
    dict.catch(() => loaded.delete(lang));
  }
  return dict;
}

/**
 * The first of the browser's preferred languages that we support, so a German
 * phone opens in German, a Ukrainian one in Ukrainian and so on. English
 * otherwise.
 */
export function detectLang(preferred?: readonly string[]): Lang {
  const langs =
    preferred ??
    (typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]));
  for (const l of langs) {
    const code = l.slice(0, 2).toLowerCase();
    if (isLang(code)) return code;
  }
  return 'en';
}

export interface I18n {
  lang: Lang;
  locale: string;
  t: (key: Key, params?: Record<string, string | number>) => string;
  /** Plural-aware: picks the form for `n` (also passed as `{n}`). */
  tn: (key: Key, n: number, params?: Record<string, string | number>) => string;
}

/** The words of `dict` (a language's own, see `loadDict`) for the screens to ask by key. */
export function makeI18n(lang: Lang, dict: Dict): I18n {
  const locale = LANGS.find((l) => l.code === lang)!.locale;
  const plural = new Intl.PluralRules(locale);
  const fill = (s: string, params: Record<string, string | number> = {}) =>
    s.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`));
  return {
    lang,
    locale,
    t: (key, params) => {
      // Every language has every key (i18n.test.ts); a key alone is a word never written.
      const e = dict[key] ?? key;
      return fill(typeof e === 'string' ? e : e.other, params);
    },
    tn: (key, n, params) => {
      const e = dict[key] ?? key;
      const form = typeof e === 'string' ? e : (e[plural.select(n)] ?? e.other);
      return fill(form, { n, ...params });
    },
  };
}

/** The app's words in a language, once its file has come. */
export const loadI18n = (lang: Lang): Promise<I18n> =>
  loadDict(lang).then((dict) => makeI18n(lang, dict));

/** Outside the app's provider (never, but for a screen drawn alone): the keys themselves. */
export const I18nContext = createContext<I18n>(makeI18n('en', {} as Dict));
export const useI18n = () => useContext(I18nContext);
