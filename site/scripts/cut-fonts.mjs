// «npm run fonts»: the site's two variable fonts cut to what its pages are written with, the Latin of English
// and Spanish, and Newsreader to the weights its pages set (400 to 500; its optical sizes stay whole). The
// fontsource faces stay declared before them, so any other character is still drawn, from the whole file.
// The docs keep the whole files (astro.config.mjs): their headings are heavier.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';

const site = new URL('..', import.meta.url);
const at = (path) => fileURLToPath(new URL(path, site));

// ASCII, the letters and marks of Spanish, the quotes, dashes and signs the pages write.
const RANGES = [
  [0x20, 0x7e],
  [0xa0, 0xa1],
  [0xa9, 0xa9],
  [0xab, 0xab],
  [0xb7, 0xb7],
  [0xbb, 0xbb],
  [0xbf, 0xbf],
  [0xc1, 0xc1],
  [0xc9, 0xc9],
  [0xcd, 0xcd],
  [0xd1, 0xd1],
  [0xd3, 0xd3],
  [0xd7, 0xd7],
  [0xda, 0xda],
  [0xdc, 0xdc],
  [0xe1, 0xe1],
  [0xe9, 0xe9],
  [0xed, 0xed],
  [0xf1, 0xf1],
  [0xf3, 0xf3],
  [0xfa, 0xfa],
  [0xfc, 0xfc],
  [0x2013, 0x2014],
  [0x2018, 0x2019],
  [0x201c, 0x201d],
  [0x2022, 0x2022],
  [0x2026, 0x2026],
  [0x20ac, 0x20ac],
];
const text = RANGES.flatMap(([a, b]) =>
  Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i)),
).join('');
const hex = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const range = RANGES.map(([a, b]) => (a === b ? `U+${hex(a)}` : `U+${hex(a)}-${hex(b)}`)).join(
  ', ',
);

const newsreader = (style) => ({
  from: `@fontsource-variable/newsreader/files/newsreader-latin-opsz-${style}.woff2`,
  to: `newsreader-${style}.woff2`,
  family: 'Newsreader Variable',
  style,
  weight: '200 800',
  axes: { wght: { min: 400, max: 500 } },
});
const FACES = [
  newsreader('normal'),
  newsreader('italic'),
  {
    from: '@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2',
    to: 'schibsted-grotesk.woff2',
    family: 'Schibsted Grotesk Variable',
    style: 'normal',
    weight: '400 900',
  },
];

const rules = [];
for (const face of FACES) {
  const cut = await subsetFont(readFileSync(at(`node_modules/${face.from}`)), text, {
    targetFormat: 'woff2',
    variationAxes: face.axes,
  });
  writeFileSync(at(`src/fonts/${face.to}`), cut);
  console.log(`${face.to}: ${Math.round(cut.length / 1024)} KB`);
  rules.push(`@font-face {
  font-family: "${face.family}";
  font-style: ${face.style};
  font-display: swap;
  font-weight: ${face.weight};
  src: url("./${face.to}") format("woff2-variations");
  unicode-range:
    ${range};
}
`);
}
writeFileSync(
  at('src/fonts/fonts.css'),
  `/* Written by «npm run fonts» (scripts/cut-fonts.mjs). Imported after the fontsource faces, which it
   goes before for these characters. */
${rules.join('')}`,
);
