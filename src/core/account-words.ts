import type { AtWork, Waiting } from './assistant-link.ts';

// What is said of a change of account that waits, by the desk, the phone and the person's terminal.
// What runs inside the assistant's program is no «agent»: the count takes in its helpers and its
// background commands, which the agents' pill does not show.

export type WordsLanguage = 'en' | 'es';

const MAY_BE = {
  en: '(they may be agents, helpers or commands)',
  es: '(pueden ser agentes, ayudantes o comandos)',
};

// «2 tareas en curso dentro del asistente (…)», never an exact number where there is none.
export function tasksWords({ agents, atLeast, upTo }: AtWork, lang: WordsLanguage): string {
  const es = lang === 'es';
  if (atLeast && upTo)
    return es
      ? `Hay tareas en curso dentro del asistente y Otea no puede saber cuántas ${MAY_BE.es}.`
      : `Tasks are in progress inside the assistant and Otea cannot tell how many ${MAY_BE.en}.`;
  const bound = atLeast ? (es ? 'al menos ' : 'at least ') : upTo ? (es ? 'hasta ' : 'up to ') : '';
  if (es)
    return `Hay ${bound}${agents} ${agents === 1 ? 'tarea' : 'tareas'} en curso dentro del asistente ${MAY_BE.es}.`;
  const [is, task] = agents === 1 ? ['is', 'task'] : ['are', 'tasks'];
  return `There ${is} ${bound}${agents} ${task} in progress inside the assistant ${MAY_BE.en}.`;
}

// Only your own folder differs: no account changes, and the program starts again.
export const againWords = (lang: WordsLanguage): string =>
  lang === 'es'
    ? 'Empieza de nuevo en la carpeta que comparten las cuentas.'
    : 'It starts again in the folder the accounts share.';

// What the change to `name` waits for, and whether ending it was accepted.
export function waitWords(waiting: Waiting, lang: WordsLanguage, name: string): string {
  const es = lang === 'es';
  const { agents, accepted } = waiting;
  const answer = es ? 'Responde primero lo que te pide.' : 'First answer what it asks you.';
  if (waiting.for === 'sign-in')
    return es
      ? `Cambia cuando inicies sesión en «${name}».`
      : `It changes once you sign in to “${name}”.`;
  if (accepted) {
    if (waiting.for === 'request') return `${es ? 'Aceptado.' : 'Accepted.'} ${answer}`;
    return es
      ? 'Aceptado: cambia cuando termine esta respuesta.'
      : 'Accepted: it changes once this answer ends.';
  }
  const tasks = agents > 0 ? tasksWords(waiting, lang) : undefined;
  if (waiting.for === 'request') return [answer, tasks].filter(Boolean).join(' ');
  if (tasks) return tasks;
  return es
    ? 'Cambia cuando termine el mensaje que está respondiendo.'
    : 'It changes once it finishes the message it is on.';
}
