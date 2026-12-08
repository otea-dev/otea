import { defineRouteMiddleware } from '@astrojs/starlight/route-data';

// Spanish is the site's root language, so Starlight's own fallback (it only runs from the default
// locale) never fills a Spanish page that has no translation. The docs that the repo has only in
// English are written to the Spanish folder with `untranslated: true`; this marks them as
// fallbacks, so Starlight shows its usual notice («Esta página aún no está disponible en tu
// idioma») over the English text. Nothing is translated.
export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  if (route.entry.data.untranslated) route.isFallback = true;
});
