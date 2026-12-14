// The site's two languages and the words of its own chrome. Spanish is the root (/), English is
// under /en/. Spanish follows the app's voice (ui/src/i18n/es.ts): neutral tú, «asistente».

export const langs = ['es', 'en'] as const;
export type Lang = (typeof langs)[number];

export const base: Record<Lang, string> = { es: '/', en: '/en/' };
export const docsBase: Record<Lang, string> = { es: '/docs/', en: '/en/docs/' };

export const other = (lang: Lang): Lang => (lang === 'es' ? 'en' : 'es');

export const repo = 'https://github.com/otea-dev/otea';
export const releases = `${repo}/releases/latest`;
export const npmCommand = 'npm i -g @otea/cli';

type Words = {
  title: string;
  description: string;
  // the hero: the first line, the second (set in italics), and the line under them
  headA: string;
  headB: string;
  headC: string;
  lede: string;
  docs: string;
  github: string;
  releases: string;
  language: string;
  skip: string;
  main: string;
  theme: string;
  // the language pill's Spanish side on a page the docs have only in English
  notTranslated: string;
  // install
  download: string;
  downloadFor: string;
  // the quiet line under the button: all three systems until the page knows the visitor's, then the other two
  alsoAll: string;
  alsoFor: string; // «Also for {os}»
  phoneNote: string;
  copy: string;
  copied: string;
  // what the assistant says in the intro (a real Hablar exchange): one question and one answer. The answer is
  // a claim: it is checked against the README (see SITE-SPEC §3, Truth first).
  ask: string;
  says: string[];
  introLabel: string;
  demo: string;
  // the story that closes the page: how the three tasks the first demo made ended up (a title, the three states and the
  // one line that says what waits for you)
  storyTitle: string;
  storyDone: string;
  storyWorking: string;
  storyYours: string;
  storyLine: string;
};

export const words: Record<Lang, Words> = {
  es: {
    title: 'Otea',
    description:
      'Un tablero local donde tus agentes de IA te entregan su trabajo y tú les devuelves decisiones, sin mantener abiertas sus sesiones.',
    headA: 'Tus agentes',
    headB: 'entregan.',
    headC: 'Tú decides.',
    lede: 'Un tablero en tu computadora donde Claude Code, Codex, OpenCode y otros agentes dejan su trabajo hasta que puedas revisarlo.',
    docs: 'Documentación',
    github: 'GitHub',
    releases: 'Versiones',
    language: 'Idioma',
    skip: 'Saltar al contenido',
    main: 'Principal',
    theme: 'Cambiar entre claro y oscuro',
    notTranslated: 'Esta página no está traducida',
    download: 'Descargar la app',
    downloadFor: 'Descargar para {os}',
    alsoAll: 'Windows, macOS y Linux',
    alsoFor: 'También para {os}',
    phoneNote: 'Otea se instala en la computadora; el teléfono se empareja después.',
    copy: 'Copiar',
    copied: 'Copiado',
    ask: '¿Qué hace Otea?',
    says: [
      'Me cuentas qué hay que hacer y lo reparto en tareas. Cuando un agente termina, lo revisas a tu ritmo, también desde el teléfono.',
    ],
    introLabel: 'Conversación de ejemplo: el asistente de Otea responde a «¿Qué hace Otea?»',
    demo: 'Conversación de ejemplo',
    storyTitle: 'Y así quedaron las tres',
    storyDone: 'hecho',
    storyWorking: 'en curso',
    storyYours: 'te toca',
    storyLine: 'La del IVA ya te espera.',
  },
  en: {
    title: 'Otea',
    description:
      'A local board where your AI agents hand you their work, and you hand back decisions, without keeping their sessions open.',
    headA: 'Your agents',
    headB: 'deliver.',
    headC: 'You decide.',
    lede: 'A board on your computer where Claude Code, Codex, OpenCode and other agents leave their work until you can review it.',
    docs: 'Docs',
    github: 'GitHub',
    releases: 'Releases',
    language: 'Language',
    skip: 'Skip to content',
    main: 'Main',
    theme: 'Switch between light and dark',
    notTranslated: 'This page has no Spanish translation',
    download: 'Download the app',
    downloadFor: 'Download for {os}',
    alsoAll: 'Windows, macOS and Linux',
    alsoFor: 'Also for {os}',
    phoneNote: 'Otea installs on your computer; your phone pairs with it later.',
    copy: 'Copy',
    copied: 'Copied',
    ask: 'What does Otea do?',
    says: [
      'You tell me what needs doing and I split it into tasks. When an agent finishes, you review it whenever you like, from your phone too.',
    ],
    introLabel: 'A sample conversation: Otea’s assistant answers “What does Otea do?”',
    demo: 'Sample conversation',
    storyTitle: 'And that’s how the three ended up',
    storyDone: 'done',
    storyWorking: 'in progress',
    storyYours: 'your turn',
    storyLine: 'The VAT one is waiting for you.',
  },
};
