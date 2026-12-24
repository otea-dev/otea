# Otea's website

The home, «Diagramas» (its page, the guide for agents and the playground) and the docs, in Spanish and
English (Astro and Starlight). The docs are the repo's own `docs/*.md` (the first page is
`docs/getting-started.md` and its Spanish twin `docs/getting-started.es.md`), converted at build time:
edit those, never a copy. The words of the other pages are `src/words/es.json` and `en.json`, one file per
language. The playground draws with the app's own canvas, imported from `../ui/src` and `../src/core`.

```
npm --prefix site ci
npm --prefix site run build        # also checks every link: npm --prefix site run check:links
npm --prefix site test             # unit tests (about 6 s)
npm --prefix site run test:e2e     # the pages in a real browser, over the build (about 4 minutes)
```

CI runs all of this only when `site/` changes (`.github/workflows/ci.yml`, job `site`).

## The home's pictures

The home shows real captures of the app, taken from a picture kit (a folder with one tree per language and
theme). One command takes the ones `src/home/pictures.json` names, cut and sized, into
`src/home/generated/`, and writes the preview pictures in `public/`; commit both:

```
npm --prefix site run pictures -- <kit folder>
```

A language whose kit is incomplete stops it; `--fallback es` shows that language's page the Spanish
pictures instead. Nothing fails when the pictures are older than the UI: the site shows the app as it was.

## Fonts

The site's own pages load Newsreader and Schibsted Grotesk cut to what they write (`src/fonts/`, committed;
a third of the weight of the whole files, which are still there for any other character). `npm --prefix site
run fonts` writes them again. The docs load the whole files.
