// What ties the page to Otea's site: the ways back to the landing and to «Diagramas», the guide
// for agents that both offer, and the switch between the page's two languages.

import ENGLISH from '../guide/guide.en.md?raw';
import SPANISH from '../guide/guide.es.md?raw';
import { english, say } from '../seams/lang.ts';

// In the site these are '/' and its «Diagramas» page. In the prototype they are the mocks beside
// this file, and this page's own two languages (section/words.mjs names them for the mocks).
export const HOME = say('ver.html', 'ver.en.html');
export const SECTION = say('diagramas.html', 'diagrams.en.html');
const PLAY = { es: 'probar.html', en: 'try.en.html' };
export const GUIDE = (english ? ENGLISH : SPANISH).replace(/\r\n?/g, '\n');

// Otea's mark as the site's header draws it (site/src/components/Brand.astro, ui/src/styles/shell.css).
// In the site this is that component.
export function Brand() {
  return (
    <a
      className="pg-brand"
      href={HOME}
      aria-label={say('Otea, portada', 'Otea, home')}
      title={say('Ir a la portada de Otea', 'Go to Otea’s home page')}
    >
      <svg viewBox="0 -600 611 640" aria-hidden="true">
        <circle className="ring" cx="305.5" cy="-265.6" r="206" strokeWidth="150" />
        <circle className="dot" cx="451.2" cy="-411.3" r="76" strokeWidth="34" />
      </svg>
      tea
    </a>
  );
}

// The site's own switch: this page in the other language. The diagram and the theme go along.
export function Langs() {
  return (
    <nav className="pg-langs dl-float" aria-label={say('Idioma', 'Language')}>
      {(['es', 'en'] as const).map((lang) => (
        <a
          key={lang}
          href={PLAY[lang]}
          lang={lang}
          hrefLang={lang}
          aria-current={english === (lang === 'en') ? 'true' : undefined}
        >
          {lang.toUpperCase()}
        </a>
      ))}
    </nav>
  );
}
