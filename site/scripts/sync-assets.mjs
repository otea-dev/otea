// Lays out the files the site takes from the app unchanged, so the app stays their one source:
// the favicon is the app's own `otea-idle.svg`. astro.config.mjs runs it at the start of every
// `astro dev` and `astro build`, so it needs no npm script hook.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export function syncAssets() {
  const from = resolve(here, '../../ui/public/otea-idle.svg');
  const to = resolve(here, '../public/otea.svg');
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}
