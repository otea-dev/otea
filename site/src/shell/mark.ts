// The two drawings the header shows, as markup: the wordmark (outlines from the repo's logo, through
// src/wordmark.ts) and the theme button's sun, which the mark's dot carves into a moon. One source for
// the site's header, the docs' and the playground's.

import { letterPaths } from '../wordmark.ts';

export const markSvg = (): string =>
  `<svg class="mark" viewBox="24 -552 2060 570" role="img" aria-label="Otea"><circle class="mark-ring" cx="305.5" cy="-265.6" r="206" fill="none" stroke="currentColor" stroke-width="150"/><circle class="mark-dot" cx="451.2" cy="-411.3" r="76" stroke-width="34"/><path fill="currentColor" d="${letterPaths().join('')}"/></svg>`;

export const themeSvg = (): string =>
  '<svg viewBox="0 0 24 24" aria-hidden="true"><mask id="theme-bite"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><circle class="bite" cx="16" cy="8" r="6" fill="#000"/></mask><g mask="url(#theme-bite)"><circle class="disc" cx="12" cy="12" r="4.6" fill="currentColor"/></g><g class="rays" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 2.2v2.4M12 19.4v2.4M2.2 12h2.4M19.4 12h2.4M5.1 5.1l1.7 1.7M17.2 17.2l1.7 1.7M5.1 18.9l1.7-1.7M17.2 6.8l1.7-1.7"/></g></svg>';
