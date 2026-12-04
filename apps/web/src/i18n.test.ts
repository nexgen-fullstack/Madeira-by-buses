import { describe, expect, it } from 'vitest';
import { detectLang, isLang, LANGS, loadDict, type Lang } from './i18n.ts';
import { DICTS, i18nOf } from './test/i18n.ts';
import { uk, type Entry, type Key } from './locales/uk.ts';

const placeholders = (e: Entry) =>
  [
    ...new Set((typeof e === 'string' ? [e] : Object.values(e)).join(' ').match(/\{\w+\}/g) ?? []),
  ].sort();

describe('translations', () => {
  const keys = Object.keys(uk) as Key[];

  it.each(LANGS.map((l) => l.code))('%s has every key with the same placeholders', (lang) => {
    const dict = DICTS[lang as Lang];
    for (const key of keys) {
      const entry = dict[key];
      expect(entry, key).toBeDefined();
      expect(typeof entry === 'string' ? entry : entry.other, key).not.toBe('');
      expect(placeholders(entry), `${lang}:${key}`).toEqual(placeholders(uk[key]));
    }
  });

  it.each(LANGS.map((l) => [l.code, l.locale]))(
    '%s has the plural forms its grammar needs',
    (lang, locale) => {
      const rules = new Intl.PluralRules(locale);
      const needed = new Set([0, 1, 2, 3, 5, 11, 21, 22, 25, 101].map((n) => rules.select(n)));
      for (const key of keys) {
        const entry = DICTS[lang as Lang][key];
        if (typeof entry === 'string') continue;
        for (const form of needed) {
          expect(
            entry[form] ?? (form === 'other' ? entry.other : undefined),
            `${lang}:${key}:${form}`,
          ).toBeDefined();
        }
      }
    },
  );

  it('picks plural forms correctly', () => {
    expect(i18nOf('uk').tn('it.transfers', 2)).toBe('2 пересадки');
    expect(i18nOf('ru').tn('detail.stops', 5)).toBe('5 остановок');
    expect(i18nOf('pl').tn('detail.stops', 22)).toBe('22 przystanki');
    expect(i18nOf('cs').tn('it.transfers', 3)).toBe('3 přestupy');
    expect(i18nOf('de').tn('it.transfers', 1)).toBe('1 Umstieg');
    expect(i18nOf('fr').tn('it.transfers', 1)).toBe('1 correspondance');
    expect(i18nOf('fr').tn('it.transfers', 2)).toBe('2 correspondances');
    expect(i18nOf('nl').tn('it.transfers', 1)).toBe('1 overstap');
    expect(i18nOf('nl').tn('it.transfers', 2)).toBe('2 overstappen');
  });
});

describe('detectLang', () => {
  it('opens in the first supported browser language', () => {
    expect(detectLang(['de-AT', 'en'])).toBe('de');
    expect(detectLang(['uk-UA'])).toBe('uk');
    expect(detectLang(['ru-RU', 'uk'])).toBe('ru');
    expect(detectLang(['fr-FR', 'es-ES'])).toBe('fr');
    expect(detectLang(['fr-CA'])).toBe('fr');
    expect(detectLang(['nl-NL', 'es-ES'])).toBe('nl');
    expect(detectLang(['nl-BE'])).toBe('nl');
    expect(detectLang(['sv-SE', 'es-ES'])).toBe('es');
    expect(detectLang(['ja-JP'])).toBe('en');
    expect(detectLang([])).toBe('en');
  });
});

describe('loadDict', () => {
  it.each(LANGS.map((l) => l.code))("%s: the language's own file has its words", async (lang) => {
    expect(await loadDict(lang)).toBe(DICTS[lang]);
  });

  it('knows a language it has from a word that is none', () => {
    expect(isLang('pt')).toBe(true);
    for (const not of ['xx', 'toString', 'constructor', '', undefined, null, 3]) {
      expect(isLang(not), String(not)).toBe(false);
    }
  });
});
