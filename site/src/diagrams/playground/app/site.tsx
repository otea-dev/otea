// What ties the page to Otea's site: the header's own mark and theme sign, the ways back to the
// landing and to «Diagramas», the guide for agents that both offer, and the switch between the page's
// two languages.

import { markSvg, themeSvg } from '../../../shell/mark.ts';
import ENGLISH from '../guide/guide.en.md?raw';
import SPANISH from '../guide/guide.es.md?raw';
import { english, say } from '../seams/lang.ts';

export const HOME = say('/', '/en/');
export const SECTION = say('/diagramas/', '/en/diagrams/');
const PLAY = { es: '/diagramas/probar/', en: '/en/diagrams/try/' };
export const GUIDE = (english ? ENGLISH : SPANISH).replace(/\r\n?/g, '\n');

export function Brand() {
  return (
    <a
      className="pg-brand"
      href={HOME}
      aria-label={say('Otea, portada', 'Otea, home')}
      title={say('Ir a la portada de Otea', 'Go to Otea’s home page')}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: our own drawing, made at build time
      dangerouslySetInnerHTML={{ __html: markSvg() }}
    />
  );
}

export function ThemeIcon() {
  return (
    <span
      className="pg-theme"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: our own drawing, made at build time
      dangerouslySetInnerHTML={{ __html: themeSvg() }}
    />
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
