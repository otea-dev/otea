import { fileURLToPath } from 'node:url';
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import { englishOnlySlugs, onlyEnglish, sidebar } from './scripts/docs-source.mjs';
import { englishFrames } from './scripts/english-frames.mjs';
import { syncAssets } from './scripts/sync-assets.mjs';
import { syncDocs } from './scripts/sync-docs.mjs';

// The files taken from the repo (the app's favicon, the docs and their images) are laid out
// whenever Astro starts, dev or build. The repo stays their one source.
const repoFiles = {
  name: 'otea-repo-files',
  hooks: {
    'astro:config:setup': () => {
      syncAssets();
      syncDocs();
    },
    // the English pages' code blocks say their own words (scripts/english-frames.mjs)
    'astro:build:done': ({ dir }) => {
      englishFrames(fileURLToPath(dir));
    },
  },
};

// Spanish is the root language (/, /docs/), English lives under /en/ (/en/, /en/docs/).
// The landing page is plain Astro (src/pages); /docs is Starlight (src/content/docs/docs, and
// src/content/docs/en/docs for English), generated from the repo's docs/ by
// scripts/sync-docs.mjs. A page with a Spanish twin (docs/<page>.es.md) is Spanish; one without it
// carries the English text under Starlight's fallback notice (src/starlightRoute.ts) and the
// «en inglés» badge, and nothing is translated by the build.
export default defineConfig({
  site: 'https://otea.lartweib.com',
  trailingSlash: 'always',
  build: { format: 'directory' },
  // the dev toolbar never ships, but it shows inside the scenes' iframes in a preview
  devToolbar: { enabled: false },
  // 4400 is the Otea app's own port, so the site must not use it.
  server: { port: 4600, host: '127.0.0.1' },
  integrations: [
    repoFiles,
    starlight({
      title: 'Otea',
      description: 'Otea',
      defaultLocale: 'root',
      routeMiddleware: './src/starlightRoute.ts',
      // the docs wear the site's own mark and its right group (version, GitHub, language pill, light/dark), not
      // Starlight's text title, social icons and selects
      components: {
        SiteTitle: './src/components/DocsTitle.astro',
        Header: './src/components/DocsHeader.astro',
        Footer: './src/components/DocsFooter.astro',
        MobileMenuFooter: './src/components/DocsMenuFoot.astro',
        // «en inglés» on the previous/next links, and `lang="en"` on the English text of a Spanish page
        Pagination: './src/components/DocsPagination.astro',
        MarkdownContent: './src/components/DocsMarkdown.astro',
      },
      locales: {
        root: { label: 'Español', lang: 'es' },
        en: { label: 'English', lang: 'en' },
      },
      favicon: '/otea.svg',
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/otea-dev/otea',
        },
      ],
      customCss: [
        '@fontsource-variable/newsreader/opsz.css',
        '@fontsource-variable/newsreader/opsz-italic.css',
        '@fontsource-variable/schibsted-grotesk/wght.css',
        '@fontsource/dm-mono/400.css',
        '@fontsource/dm-mono/500.css',
        './src/styles/site.css',
        // the app's own shell styles hold the mark's (.brand); the docs' title is that mark
        '../ui/src/styles/shell.css',
        './src/styles/header.css',
        './src/styles/docs.css',
      ],
      // One explicit entry per page of docs/ (scripts/docs-source.mjs): a page the sidebar does not
      // name fails scripts/docs-source.test.mjs and scripts/check-docs.mjs.
      sidebar: sidebar(),
    }),
  ],
  vite: {
    // the pages with no Spanish twin, for the sidebar's badge, the pagination and the language pill (src/docs-lang.ts)
    define: {
      __ENGLISH_ONLY__: JSON.stringify(englishOnlySlugs()),
      __ONLY_ENGLISH_BADGE__: JSON.stringify(onlyEnglish),
    },
    // The site imports the app's tokens, orb, curves and lane code from ../ui/src. That code sits outside
    // this package, so its one bare import (react, in motion/reduced.ts) is pointed at this package's own
    // copy: the build then needs no install at the repo's root.
    resolve: {
      // react and react-dom are this package's own, for the app's files too (one copy: hooks need it)
      dedupe: ['react', 'react-dom'],
      alias: [
        {
          find: /^react$/,
          replacement: fileURLToPath(new URL('./node_modules/react', import.meta.url)),
        },
      ],
    },
    server: { fs: { allow: ['..'] } },
  },
});
