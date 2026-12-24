// What Starlight adds, for «astro check»: it ships the types of `Astro.locals` without naming them in its
// package, and none for the modules it makes at build time (only the ones the site imports are said here).
/// <reference path="../node_modules/@astrojs/starlight/dist/global.d.ts" />

declare module 'virtual:starlight/components/Search' {
  const Search: (props: Record<string, never>) => unknown;
  export default Search;
}
declare module 'virtual:starlight/components/SiteTitle' {
  const SiteTitle: (props: Record<string, never>) => unknown;
  export default SiteTitle;
}
declare module 'virtual:starlight/user-config' {
  const config: import('@astrojs/starlight/types').StarlightConfig;
  export default config;
}
