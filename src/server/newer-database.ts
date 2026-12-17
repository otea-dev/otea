// A project a newer Otea changed (an update migrated its database: the terminal's `otea`, or the
// desktop app) opened by this older one. The server knows it (`ServedProject.newerDatabase`) and says
// so with a way out, never «Unexpected error» for an API call and never «no project yet» for a page.
// The CLI says the same in its own words (cli/two-installs.test.ts).
import { OTEA_VERSION } from '../cli/version.ts';

export function newerDatabaseMessage(version: string = OTEA_VERSION): string {
  return `A newer Otea changed this project's data, and this Otea (${version}) is older and cannot open it. Nothing was lost or changed. Update the desktop app, or the Otea in the terminal (npm i -g @otea/cli), so that the two agree.`;
}

const WORDS = {
  en: {
    title: 'A newer Otea opened this project',
    text: (version: string) =>
      `A newer Otea (the one in your terminal, say) changed this project's data, and this Otea (${version}) is older, so it cannot open it. Nothing was lost or changed.`,
    way: 'Update the desktop app and it opens again. If the terminal is the older one, update it with:',
  },
  es: {
    title: 'Una versión más nueva de Otea abrió este proyecto',
    text: (version: string) =>
      `Una versión más nueva de Otea (por ejemplo la de tu terminal) puso al día los datos de este proyecto, y esta Otea (${version}) es más vieja y no puede abrirlos. No se perdió ni se cambió nada.`,
    way: 'Actualiza la app de escritorio y se abre de nuevo. Si la más vieja es la de la terminal, actualízala con:',
  },
} as const;

export function newerDatabasePage(
  acceptLanguage: string | undefined,
  version: string = OTEA_VERSION,
): string {
  const lang = /^\s*es\b/i.test(acceptLanguage ?? '') ? 'es' : 'en';
  const w = WORDS[lang];
  return `<!doctype html>
<html lang="${lang}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${w.title}</title>
<style>body{font:17px/1.5 system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 20px}h1{font-size:1.4rem;font-weight:600}code{display:block;margin-top:.6rem;padding:.5rem .75rem;border-radius:8px;background:color-mix(in srgb,currentColor 8%,transparent);font:15px ui-monospace,monospace}</style>
<h1>${w.title}</h1>
<p>${w.text(version)}</p>
<p>${w.way}</p>
<code>npm i -g @otea/cli</code>
</html>
`;
}
