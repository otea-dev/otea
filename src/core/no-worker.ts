// What every surface says when the assistant is there and no worker is: one phrase, so the pill,
// the menus, the notices, Your turn, the phone, `otea pending` and the push never disagree. «Agent»
// alone is wrong here: the assistant is an agent, and it is connected.
export type WorkerLang = 'en' | 'es';

export const NO_WORKER = {
  en: 'no worker is connected',
  es: 'ningún agente de trabajo conectado',
} as const;

// The same phrase starting a sentence or a label.
export const NO_WORKER_CAP = {
  en: 'No worker is connected',
  es: 'Ningún agente de trabajo conectado',
} as const;
