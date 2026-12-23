// The words of a send-back not sent yet, kept on this browser until they go: a reload lost them
// (P4-R2-9). Per item and per move, since each send-back goes to its own step. Storage that is
// refused (a private window, blocked site data) only means the draft is not kept.

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const draftKeyOf = (item: string, to: string): string => `otea.sendBack.${item}.${to}`;

// The comment of a pick the server refused, per item: it says to reload, and the words stay.
export const pickDraftKeyOf = (item: string): string => `otea.pick.${item}`;

// The answer to an agent's question not sent yet, per item (P6-R3-6).
export const answerDraftKeyOf = (item: string): string => `otea.answer.${item}`;

// The message to the assistant not sent yet, per project (D-d2a21b).
// A topic's box keeps its own words: the key is per place (the main conversation, or a topic).
export const talkDraftKeyOf = (project: string, place = ''): string =>
  place === '' ? `otea.talk.${project}` : `otea.talk.${project}.${place}`;

// The words of an answer to a question in Talk not sent yet (the box «Escribe otra cosa» and the
// explanation an option asks for), per project, thing it is about and question: a new question on
// the same thing is another answer (D-aceba0, n6).
export function askDraftKeyOf(project: string, about: string, question: string): string {
  let hash = 5381;
  for (const char of question) hash = (Math.imul(hash, 33) + (char.codePointAt(0) ?? 0)) >>> 0;
  return `otea.askFree.${project}.${about}.${hash.toString(36)}`;
}

export function readAskDraft(
  store: Store | undefined,
  key: string,
): { picked: number | null; words: string } | undefined {
  try {
    const kept: unknown = JSON.parse(readDraft(store, key) || 'null');
    if (typeof kept !== 'object' || kept === null) return undefined;
    const { picked, words } = kept as { picked?: unknown; words?: unknown };
    if (typeof words !== 'string' || words.trim() === '') return undefined;
    return { picked: typeof picked === 'number' ? picked : null, words };
  } catch {
    return undefined;
  }
}

export function draftStore(): Store | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function readDraft(store: Store | undefined, key: string): string {
  try {
    return store?.getItem(key) ?? '';
  } catch {
    return '';
  }
}

export function keepDraft(store: Store | undefined, key: string, text: string): void {
  try {
    if (text.trim()) store?.setItem(key, text);
    else store?.removeItem(key);
  } catch {
    // Not kept: the box still holds it while the page is open.
  }
}

export function dropDraft(store: Store | undefined, key: string): void {
  try {
    store?.removeItem(key);
  } catch {
    // Nothing kept to drop.
  }
}
