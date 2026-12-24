// Where the site sends the visitor. Only addresses the README and the docs already name.
import { docsBase, type Lang, releases, repo } from './i18n.ts';

export const links = {
  releases,
  repo,
  license: `${repo}/blob/main/LICENSE`,
  changelog: `${repo}/blob/main/CHANGELOG.md`,
  docs: (lang: Lang) => docsBase[lang],
  privacy: (lang: Lang) => (lang === 'es' ? '/privacidad/' : '/en/privacy/'),
  // A heading's anchor is its text, so each language names it as its own docs page does (scripts/page-anchors.test.mjs
  // reads the docs and fails if a heading was renamed and this was not).
  leaves: (lang: Lang) =>
    `${docsBase[lang]}security/#${lang === 'es' ? 'qué-sale-del-equipo' : 'what-leaves-the-machine'}`,
  limits: (lang: Lang) =>
    `${docsBase[lang]}working-with-agents/#${
      lang === 'es' ? 'qué-frena-otea-y-qué-no-puede-frenar' : 'what-otea-stops-and-what-it-cannot'
    }`,
};
