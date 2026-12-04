import { makeI18n, type Dict, type I18n, type Lang } from '../i18n.ts';
import { cs } from '../locales/cs.ts';
import { de } from '../locales/de.ts';
import { en } from '../locales/en.ts';
import { es } from '../locales/es.ts';
import { fr } from '../locales/fr.ts';
import { it } from '../locales/it.ts';
import { nl } from '../locales/nl.ts';
import { pl } from '../locales/pl.ts';
import { pt } from '../locales/pt.ts';
import { ru } from '../locales/ru.ts';
import { uk } from '../locales/uk.ts';

/** Every language's words at once, for the tests (the app loads only the one it is read in). */
export const DICTS: Record<Lang, Dict> = { uk, en, pt, es, fr, it, de, nl, cs, pl, ru };

/** The app's words in a language, there at once. */
export const i18nOf = (lang: Lang): I18n => makeI18n(lang, DICTS[lang]);
