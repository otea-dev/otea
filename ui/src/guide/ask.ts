import { draftStore, keepDraft, readDraft, talkDraftKeyOf } from '../views/detail/note-draft.ts';

// «Pregúntale más»: the question of a moment goes into the conversation's own box, for the person to
// read, change and send. It is written in the words the box keeps for the project (so the box reads
// it when it opens, in Asistente or in the panel) and the box that is open is told to read them again.
// Nothing is sent from here, and the question is never put to an assistant that is not there: the
// button is only offered with one connected.

export const GUIDE_FILL = 'otea:guide-fill';

export function writeQuestion(project: string, question: string): void {
  const key = talkDraftKeyOf(project, '');
  const kept = readDraft(draftStore(), key);
  keepDraft(draftStore(), key, kept.trim() === '' ? question : `${kept.trimEnd()}\n\n${question}`);
  window.dispatchEvent(new Event(GUIDE_FILL));
}
