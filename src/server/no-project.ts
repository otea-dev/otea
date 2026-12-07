// What a browser reads at `/` when this server serves no project yet (the desk was opened before
// `otea start` or `otea init` ran anywhere): a page in the person's language that says what to do
// next, with the command the README's first steps give (rc13: n2, n6, u2, u4, u8 met one unstyled
// English line). A caller that did not ask for a page keeps the plain sentence.

const WORDS = {
  en: {
    title: 'Otea has no project yet',
    text: 'This desk is running, but it has no project to show yet. A project starts from a folder on your computer, and a web page cannot choose a folder, so this one step happens outside the page.',
    app: 'With the desktop app',
    appText: 'Open it and press',
    appButton: 'Open folder',
    appGet: 'Get the desktop app',
    terminal: 'Or in a terminal',
    terminalText: 'Go to the folder of your project and run:',
    command: 'otea start',
    after: 'Either way it makes the project and a first board, and opens it here.',
    plain:
      'This Otea server serves no project yet. Run "otea start" in your project folder, then reload.',
  },
  es: {
    title: 'Otea todavía no tiene ningún proyecto',
    text: 'Este escritorio está funcionando, pero todavía no tiene ningún proyecto que mostrar. Un proyecto parte de una carpeta de tu computador, y una página web no puede elegir una carpeta: por eso este único paso se hace fuera de la página.',
    app: 'Con la app de escritorio',
    appText: 'Ábrela y pulsa',
    appButton: 'Abrir carpeta',
    appGet: 'Descargar la app de escritorio',
    terminal: 'O en una terminal',
    terminalText: 'Ve a la carpeta de tu proyecto y ejecuta:',
    command: 'otea start',
    after: 'De cualquier modo crea el proyecto y un primer tablero, y lo abre aquí.',
    plain:
      'Este servidor de Otea todavía no tiene ningún proyecto. Ejecuta "otea start" en la carpeta de tu proyecto y vuelve a cargar.',
  },
} as const;

export const languageOf = (acceptLanguage: string | undefined): 'en' | 'es' =>
  /^\s*es\b/i.test(acceptLanguage ?? '') ? 'es' : 'en';

export const noProjectText = (acceptLanguage: string | undefined): string =>
  WORDS[languageOf(acceptLanguage)].plain;

export function noProjectPage(acceptLanguage: string | undefined): string {
  const lang = languageOf(acceptLanguage);
  const w = WORDS[lang];
  const { title, text, command, after } = w;
  return `<!doctype html>
<html lang="${lang}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
<style>
:root{color-scheme:light dark;--ink:#1d1b17;--soft:#6a655b;--ground:#faf8f3;--well:#efebe2;--rule:#dcd6c8}
@media (prefers-color-scheme:dark){:root{--ink:#ece8de;--soft:#a39d90;--ground:#16150f;--well:#24221b;--rule:#38352b}}
body{margin:0;background:var(--ground);color:var(--ink);font:17px/1.55 system-ui,sans-serif}
main{max-width:34rem;margin:14vh auto 0;padding:0 24px}
.mark{font:600 1.5rem/1 Georgia,'Times New Roman',serif;letter-spacing:-.01em;margin:0 0 2.2rem}
h1{font:400 2rem/1.15 Georgia,'Times New Roman',serif;margin:0 0 1rem}
h2{font:600 1rem/1.3 system-ui,sans-serif;margin:1.6rem 0 .3rem}
a{color:inherit}
p{margin:0 0 1rem}
code{display:block;margin:1.2rem 0;padding:.8rem 1rem;background:var(--well);border:1px solid var(--rule);border-radius:8px;font:500 1.05rem ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.after{color:var(--soft)}
</style>
<main>
<p class="mark">otea</p>
<h1>${title}</h1>
<p>${text}</p>
<h2>${w.app}</h2>
<p>${w.appText} <strong>${w.appButton}</strong>. <a href="https://github.com/otea-dev/otea/releases/latest">${w.appGet}</a></p>
<h2>${w.terminal}</h2>
<p>${w.terminalText}</p>
<code>${command}</code>
<p class="after">${after}</p>
</main>
</html>
`;
}
