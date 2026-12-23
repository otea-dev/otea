// What ties the page to Otea's site: the ways back to the landing and to «Diagramas», and the guide
// for agents that both offer.
import ENGLISH from '../guide/guide.en.md?raw';
import SPANISH from '../guide/guide.es.md?raw';

// The page is in Spanish; reached from the English site it leads back there and copies its guide.
const english = new URLSearchParams(location.search).get('lang') === 'en';

// In the site these are '/' and its «Diagramas» page. In the prototype they are the mocks beside
// this file.
export const HOME = english ? 'ver.en.html' : 'ver.html';
export const SECTION = english ? 'diagrams.en.html' : 'diagramas.html';
export const GUIDE = (english ? ENGLISH : SPANISH).replace(/\r\n?/g, '\n');

// Otea's mark as the site's header draws it (site/src/components/Brand.astro, ui/src/styles/shell.css).
// In the site this is that component.
export function Brand() {
  return (
    <a className="pg-brand" href={HOME} aria-label="Otea, portada" title="Ir a la portada de Otea">
      <svg viewBox="0 -600 611 640" aria-hidden="true">
        <circle className="ring" cx="305.5" cy="-265.6" r="206" strokeWidth="150" />
        <circle className="dot" cx="451.2" cy="-411.3" r="76" strokeWidth="34" />
      </svg>
      tea
    </a>
  );
}
