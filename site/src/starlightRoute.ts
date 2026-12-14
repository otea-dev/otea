import { defineRouteMiddleware } from '@astrojs/starlight/route-data';
import { englishOnlySlugs, onlyEnglish } from '../scripts/docs-source.mjs';

// Spanish is the site's root language, so Starlight's own fallback (it only runs from the default
// locale) never fills a Spanish page that has no translation. The docs that the repo has only in
// English are written to the Spanish folder with `untranslated: true`; this marks them as
// fallbacks, so Starlight shows its usual notice («Esta página aún no está disponible en tu
// idioma») over the English text. Nothing is translated.
//
// The reader is told before entering: in the Spanish sidebar and in the previous/next links such a
// page carries the quiet «en inglés» badge and `hreflang="en"` (the page list of the docs' first
// page says the same, written by scripts/docs-source.mjs; the text itself is `lang="en"`, see
// components/DocsMarkdown.astro).
type Entry = {
  type: 'link' | 'group';
  href?: string;
  entries?: Entry[];
  badge?: { text: string; variant: string };
  attrs?: Record<string, unknown>;
};

export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  if (route.entry.data.untranslated) route.isFallback = true;
  if (route.lang !== 'es') return;

  const hrefs = new Set(englishOnlySlugs().map((slug) => `/docs/${slug}/`));
  const mark = <T extends Entry>(entry: T): T => {
    if (entry.type === 'group') {
      return { ...entry, entries: (entry.entries ?? []).map((e) => mark(e)) };
    }
    if (!entry.href || !hrefs.has(entry.href)) return entry;
    return {
      ...entry,
      badge: { text: onlyEnglish, variant: 'default' },
      attrs: { ...entry.attrs, hreflang: 'en' },
    };
  };
  // biome-ignore lint/suspicious/noExplicitAny: Starlight's route data types are wider than what is touched here
  const data = route as any;
  data.sidebar = data.sidebar.map((e: Entry) => mark(e));
  const { prev, next } = data.pagination;
  data.pagination = {
    prev: prev ? mark(prev) : prev,
    next: next ? mark(next) : next,
  };
});
