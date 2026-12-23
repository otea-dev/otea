// What ties the page to Otea's site: the way back to the landing and the mark that leads there.

// In the site this is '/'. In the prototype it is the mock of the landing, beside this file.
export const HOME = 'ver.html';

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
