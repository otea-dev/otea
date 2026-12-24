// Lays out the files the site takes from the app unchanged, so the app stays their one source:
// the favicon is the app's own `otea-idle.svg`, and the icon of an iPhone's home screen is the app's too. astro.config.mjs runs it at the start of every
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
  copyFileSync(
    resolve(here, '../../ui/public/icons/apple-touch-icon.png'),
    resolve(here, '../public/apple-touch-icon.png'),
  );
}
