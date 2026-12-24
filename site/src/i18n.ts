// The site's two languages. Spanish is the root (/), English is under /en/. The words of the home, the
// header, the foot and «Diagramas» are in words/<language>.json, one file per language (Spanish follows the
// app's voice, ui/src/i18n/es.ts: neutral tú, «asistente»); scripts/words.test.mjs holds both to the same keys.
// The docs' own words are Starlight's, and the privacy page's are in privacy.ts.
import en from './words/en.json' with { type: 'json' };
import es from './words/es.json' with { type: 'json' };

export const langs = ['es', 'en'] as const;
export type Lang = (typeof langs)[number];

export const base: Record<Lang, string> = { es: '/', en: '/en/' };
export const docsBase: Record<Lang, string> = { es: '/docs/', en: '/en/docs/' };
export const diagramsBase: Record<Lang, string> = { es: '/diagramas/', en: '/en/diagrams/' };

/** The language as a share card names it. */
export const locale: Record<Lang, string> = { es: 'es_ES', en: 'en_US' };

export const other = (lang: Lang): Lang => (lang === 'es' ? 'en' : 'es');

export const repo = 'https://github.com/otea-dev/otea';
export const releases = `${repo}/releases/latest`;
export const npmCommand = 'npm i -g @otea/cli';

export const words: Record<Lang, typeof es> = { es, en };
