// The site's tests read the app's canvas from ui/, whose own packages are not installed where only the site's
// are (its job on GitHub). As the build does (the aliases of astro.config.mjs), these are taken from the site's.
import { registerHooks } from 'node:module';

const OWN = /^(@dagrejs\/dagre|react|react-dom)(\/|$)/;
const here = import.meta.url;
registerHooks({
  resolve: (name, context, next) =>
    next(name, OWN.test(name) ? { ...context, parentURL: here } : context),
});
