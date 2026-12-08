// Lays out the docs from the repo's own files (see docs-source.mjs) into Starlight's content
// folder and the images into public/. Everything it writes is git-ignored: edit README.md,
// README.es.md or docs/*.md, never the copies. astro.config.mjs runs it at the start of every
// `astro dev` and `astro build`.
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPages, contentDirs, imagesFrom, imagesTo, langs } from './docs-source.mjs';

export function syncDocs() {
  const pages = buildPages();
  for (const lang of langs) {
    // The whole folder is generated, so a page the repo dropped goes with it.
    rmSync(contentDirs[lang], { recursive: true, force: true });
    mkdirSync(contentDirs[lang], { recursive: true });
    for (const [name, text] of pages[lang]) writeFileSync(join(contentDirs[lang], name), text);
  }
  rmSync(imagesTo, { recursive: true, force: true });
  mkdirSync(imagesTo, { recursive: true });
  for (const name of readdirSync(imagesFrom))
    copyFileSync(join(imagesFrom, name), join(imagesTo, name));
}
