// What the landing says around the intro and the scenes: «what it is», the install, «when not to use it» and the foot,
// in both languages. Every claim is checked (SITE-SPEC §3, Truth first) against README.md, README.es.md,
// docs/security.md, docs/working-with-agents.md and docs/phone.md:
//   - an agent that finishes waits in its terminal; in Otea it hands over the evidence the step asked for and the
//     session can close; it waits in Your turn                                                         README «Why Otea»
//   - local, with no accounts                                                                           README «Why Otea»
//   - the agents it works with, and that the assistant needs a shell (MCP alone is not enough for it)   README «Connect your agent with MCP»
//   - install: Node.js 22.18, the installers (unsigned) and how each one updates, the desktop steps (open, pick a folder,
//     pick and publish a board, install the otea command on macOS), `otea start`, the three steps after   README «Start in 2 minutes», «Install»
//   - what leaves the machine, and what Otea cannot stop                    docs/security.md, docs/working-with-agents.md, README
//   - when not: live with one agent, cloud or accounts, a signed installer, a hard boundary; status          README «Why Otea, and when not»
// Spanish follows ui/src/i18n/es.ts: neutral tú, «agregar», simple past; «asistente», «ítem», «tablero», «Asistente» (the view).
// Spanish says «computadora», as README.es does («equipo» reads as «team» here).
// «Tarea» is the label of the demo's items (the Tareas board the scenes show); where the page speaks of items in
// general it says «ítem», the app's word.
// No version number and no download address is written here: the downloads are the Releases page.
import { docsBase, type Lang, releases, repo } from './i18n.ts';

export type Installer = { system: string; file: string; update: string };

export type Page = {
  // «what it is»
  whatTitle: string; // the section's heading, for a screen reader (the paragraph is the section)
  whatText: string;
  whatLocal: string;
  leaves: string;
  // what the first demo's screens are (its fine print)
  howLede: string;
  // install
  installTitle: string;
  terminalText: string;
  terminalAfter: string;
  copyAria: string; // the copy button's name; «{command}» is replaced by the command
  appTitle: string;
  // the desktop path, as the README gives it: download, open and publish a board, the command on macOS. `download` is
  // what the installer rows are for, said to a screen reader.
  appSteps: { download: string; open: string; command: string };
  installers: Installer[];
  appUnsigned: string;
  appUnsignedLink: string;
  thenTitle: string;
  works: string;
  after: string[];
  installNote: string;
  fullGuide: string;
  // when not
  yesTitle: string;
  yesRows: string[];
  notTitle: string;
  notRows: string[];
  status: string;
  limits: string;
  // the foot
  origin: string;
  footLabel: string; // the links' name for a screen reader
  footDocs: string;
  footGithub: string;
  footChangelog: string;
  footPrivacy: string;
  footLicense: string;
  footMade: string;
  navWhat: string;
  navHow: string;
  navInstall: string;
  navNot: string;
  navMenu: string;
};

export const page: Record<Lang, Page> = {
  es: {
    whatTitle: 'Qué es Otea',
    whatText:
      'Un agente que termina suele quedarse esperándote en su terminal, con la sesión abierta. En Otea entrega el diff o las capturas que pedía el paso y puede cerrarla. Cuando vuelves, lo encuentras en Te toca.',
    whatLocal: 'Los tableros y el historial quedan en tu computadora, sin crear ninguna cuenta.',
    leaves: 'Qué sale de tu computadora',

    howLede: 'Son pantallas capturadas de Otea, con una tienda inventada.',

    installTitle: 'Instalar Otea',
    terminalText: 'Necesitas Node.js 22.18 o posterior.',
    terminalAfter: 'crea el proyecto con un primer tablero y abre el escritorio en tu navegador.',
    copyAria: 'Copiar los comandos',
    appTitle: 'O descarga la app, que no necesita Node:',
    appSteps: {
      download: 'Descarga el instalador y ábrelo.',
      open: 'Al abrirla, elige la carpeta de tu proyecto o una vacía, y un tablero: Cambios para un repositorio, Pendientes para lo demás. Revísalo y publícalo; hasta entonces es un borrador que nadie ve.',
      command:
        'En macOS elige también «Instalar el comando otea» en la barra de menús, para que tu agente pueda ejecutar `otea`.',
    },
    installers: [
      { system: 'Windows', file: '.exe', update: 'se actualiza sola' },
      { system: 'macOS', file: '.dmg', update: 'descargas cada versión' },
      { system: 'Linux', file: '.deb o AppImage', update: 'se actualiza sola' },
    ],
    appUnsigned: 'Los instaladores aún no están firmados y tu sistema te lo va a advertir.',
    appUnsignedLink: 'Cómo abrirlos',
    thenTitle: 'Después, preséntale Otea a tu agente',
    works:
      'Sirve con Claude Code, Codex, OpenCode, Gemini CLI, Antigravity y cualquier agente con terminal. Los agentes también pueden usar MCP; el asistente que abres tú necesita una terminal.',
    after: [
      'En el escritorio, abre Asistente (o pulsa «Conectar asistente»), elige tu agente entre los que hay en tu equipo y pulsa Conectar. Otea lo abre con tu propia cuenta y tu plan, y le escribes ahí mismo.',
      '¿Prefieres abrirlo tú? Pulsa «Copiar el texto» (en una terminal lo imprime `otea prompt --role assistant`), pégalo en una sesión nueva de tu agente, en la carpeta del proyecto, y si pide permiso para `otea`, dáselo. En un proyecto nuevo Otea prepara la copia de cada agente e integra lo que apruebas; `git worktree add` y `git push` solo hacen falta si eso lo hacen los agentes.',
      'Lee el proyecto antes de responder por primera vez.',
      'Cuéntale cómo trabajas, con detalle: arma los tableros a tu medida y tú los publicas.',
    ],
    installNote: 'Otea no arranca ningún agente por su cuenta: solo el que tú eliges.',
    fullGuide: 'Guía de instalación',

    yesTitle: 'Te sirve si…',
    yesRows: [
      'Dejas agentes trabajando y te vas a hacer otra cosa.',
      'Ya perdiste la cuenta de qué terminal te estaba esperando.',
      'Quieres ver el diff o las capturas antes de aprobar.',
    ],
    notTitle: 'Descártalo si…',
    notRows: [
      'Trabajas con un solo agente y lo acompañas todo el tiempo; con el chat te alcanza.',
      'Necesitas cuentas o sincronización en la nube.',
      'Solo puedes instalar aplicaciones firmadas.',
      'Tienes que contener a un agente por completo. Otea no puede frenar un proceso que corre con tu usuario; para eso usa un sandbox u otra cuenta.',
    ],
    status: 'Otea cambia mucho de una versión a otra, pero ya se puede usar.',
    limits: 'Qué frena Otea y qué no',

    origin: 'Otear es mirar desde lo alto.',
    footLabel: 'Proyecto',
    footDocs: 'Documentación',
    footGithub: 'GitHub',
    footChangelog: 'Cambios',
    footPrivacy: 'Privacidad y contacto',
    footLicense: 'Licencia AGPL-3.0',
    footMade: 'Sitio por',
    navWhat: 'Qué es',
    navHow: 'Ejemplo',
    navInstall: 'Instalar',
    navNot: 'Límites',
    navMenu: 'Menú',
  },
  en: {
    whatTitle: 'What Otea is',
    whatText:
      'An agent that finishes usually sits in its terminal waiting for you, session open. In Otea it hands over the diff or screenshots the step asked for, and its session can close. You find it in Your turn when you get back.',
    whatLocal: 'Boards and history stay on your computer, and there is no account to create.',
    leaves: 'What leaves your computer',

    howLede: 'These are screens captured from Otea, with a made-up shop.',

    installTitle: 'Install Otea',
    terminalText: 'You need Node.js 22.18 or later.',
    terminalAfter: 'makes the project with a first board and opens the desk in your browser.',
    copyAria: 'Copy the commands',
    appTitle: 'Or download the app, which doesn’t need Node:',
    appSteps: {
      download: 'Download the installer and open it.',
      open: 'When it opens, pick your project’s folder or an empty one, then a board: Changes for a repository, To-dos for anything else. Look it over and publish it; until then it’s a draft nobody sees.',
      command:
        'On macOS, also choose “Install the otea command” in the menu bar, so your agent can run `otea`.',
    },
    installers: [
      { system: 'Windows', file: '.exe', update: 'updates itself' },
      { system: 'macOS', file: '.dmg', update: 'you download each version' },
      { system: 'Linux', file: '.deb or AppImage', update: 'updates itself' },
    ],
    appUnsigned: 'The installers aren’t signed yet, and your system will warn you.',
    appUnsignedLink: 'How to open them',
    thenTitle: 'Then introduce your agent to Otea',
    works:
      'Works with Claude Code, Codex, OpenCode, Gemini CLI, Antigravity and any agent with a shell. Agents can use MCP too; an assistant you open yourself needs a shell.',
    after: [
      'On the desk, open Assistant (or press “Connect assistant”), choose your agent among the ones on your computer and press Connect. Otea opens it with your own account and plan, and you write to it right there.',
      'Would you rather open it yourself? Press “Copy the text” (in a terminal, `otea prompt --role assistant` prints it), paste it into a new session of your agent, in the project folder, and if it asks to run `otea`, allow it. In a new project Otea makes each agent’s copy and lands what you approve; `git worktree add` and `git push` are only needed if the agents do that themselves.',
      'It reads the project before it first answers.',
      'Tell it how you work, in detail: it drafts boards to fit you, and you publish them.',
    ],
    installNote: 'Otea starts no agent on its own: only the one you choose.',
    fullGuide: 'Install guide',

    yesTitle: 'It’s for you if…',
    yesRows: [
      'You leave agents working and go do something else.',
      'You’ve lost track of which terminal was waiting for you.',
      'You want to see the diff or the screenshots before you approve.',
    ],
    notTitle: 'Skip it if…',
    notRows: [
      'You work with one agent and never leave it; the chat is enough.',
      'You need accounts or cloud sync.',
      'You can only install signed apps.',
      'You have to contain an agent completely. Otea can’t stop a process running as you; use a sandbox or another account.',
    ],
    status: 'Otea changes a lot between releases, but it’s usable.',
    limits: "What Otea stops and what it doesn't",

    origin: 'Otear is Spanish for watching from high ground.',
    footLabel: 'Project',
    footDocs: 'Docs',
    footGithub: 'GitHub',
    footChangelog: 'Changelog',
    footPrivacy: 'Privacy and contact',
    footLicense: 'AGPL-3.0 license',
    footMade: 'Site by',
    navWhat: 'What it is',
    navHow: 'Example',
    navInstall: 'Install',
    navNot: 'Limits',
    navMenu: 'Menu',
  },
};

// A line with `commands` in backticks, as safe markup: the commands are set in the mono face.
export const inline = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`([^`]+)`/g, '<code>$1</code>');

// Where the page sends the visitor. Only addresses the README and the docs already name.
export const links = {
  releases,
  repo,
  license: `${repo}/blob/main/LICENSE`,
  changelog: `${repo}/blob/main/CHANGELOG.md`,
  docs: (lang: Lang) => docsBase[lang],
  privacy: (lang: Lang) => (lang === 'es' ? '/privacidad/' : '/en/privacy/'),
  start: (lang: Lang) => `${docsBase[lang]}getting-started/`,
  unsigned: (lang: Lang) =>
    `${docsBase[lang]}getting-started/#${lang === 'es' ? 'instalar' : 'install'}`,
  // A heading's anchor is its text, so each language names it as its own docs page does (scripts/page-anchors.test.mjs
  // reads the docs and fails if a heading was renamed and this was not).
  leaves: (lang: Lang) =>
    `${docsBase[lang]}security/#${lang === 'es' ? 'qué-sale-del-equipo' : 'what-leaves-the-machine'}`,
  limits: (lang: Lang) =>
    `${docsBase[lang]}working-with-agents/#${
      lang === 'es' ? 'qué-frena-otea-y-qué-no-puede-frenar' : 'what-otea-stops-and-what-it-cannot'
    }`,
};
