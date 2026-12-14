// The code blocks of the docs carry three texts of their own: the copy button's tooltip, the word it shows after copying,
// and the screen-reader name of a terminal block. Expressive Code takes them from its locale, and with this Astro's
// markdown processor the locale a page asks for (`getBlockLocale`) is ignored: every block gets the default one,
// Spanish, so the English docs said «Copiar al portapapeles». After the build, the English pages get their own words.
// (scripts/check-docs.mjs fails a build in which an English page still has the Spanish ones.)
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const frameTexts = [
  ['title="Copiar al portapapeles"', 'title="Copy to clipboard"'],
  ['data-copied="¡Copiado!"', 'data-copied="Copied!"'],
  ['>Ventana de terminal<', '>Terminal window<'],
];

const walk = (dir) =>
  (existsSync(dir) ? readdirSync(dir) : []).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

/** The text of an English page, with the code blocks' texts in English. */
export const inEnglish = (html) => frameTexts.reduce((h, [es, en]) => h.replaceAll(es, en), html);

/** Rewrites every page of the English site (`<dist>/en/`) in place; returns how many it changed. */
export function englishFrames(dist) {
  let changed = 0;
  for (const file of walk(join(dist, 'en')).filter((f) => f.endsWith('.html'))) {
    const html = readFileSync(file, 'utf8');
    const out = inEnglish(html);
    if (out !== html) {
      writeFileSync(file, out);
      changed++;
    }
  }
  return changed;
}

/** The English pages that still have a Spanish frame text. */
export function spanishFrames(dist) {
  return walk(join(dist, 'en'))
    .filter((f) => f.endsWith('.html'))
    .filter((f) => frameTexts.some(([es]) => readFileSync(f, 'utf8').includes(es)));
}
