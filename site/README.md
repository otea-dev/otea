# Otea's website

The landing page and the docs, in Spanish and English (Astro and Starlight). The docs are the repo's own
`docs/*.md` (the first page is `docs/getting-started.md` and its Spanish twin `docs/getting-started.es.md`), converted at build time: edit those, never a copy.

```
npm --prefix site ci
npm --prefix site run build        # also checks every link: npm --prefix site run check:links
npm --prefix site test             # unit tests (about 6 s)
npm --prefix site run test:e2e     # the page in a real browser, over the build (about 1 minute)
```

CI runs all of this only when `site/` changes (`.github/workflows/ci.yml`, job `site`).

## Recapturing the demos

The three demos play screens captured from the real app. When the app's UI changes and you want the
website to show it, recapture them (needs a built UI: `npm run build:ui` at the repo root) and commit
`src/scenes/*/frames/` and `public/scene-posters/`:

```
npm --prefix site run capture:talk
npm --prefix site run capture:handoff
npm --prefix site run capture:phone
npm --prefix site run capture:posters
```

Nothing fails when the captures are older than the UI: the site simply shows the app as it was.
