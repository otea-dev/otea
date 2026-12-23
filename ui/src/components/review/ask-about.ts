import { postMessage } from '../../api.ts';
import type { ReaderNote } from '../evidence/EvidenceViewer.tsx';
import type { AskAbout } from './context.tsx';
import { roundsOf } from './model.ts';
import { noteAnchor } from './notes.ts';

// «Ask about this» of a diagram, on the path that already exists: to the agent at work on the item
// as a note on that place, which it answers; with none at work, to the assistant as a message that
// says which item and which part, the person's words as they typed them.

// One key for one question, so a question tried again is one message.
const keys = new Map<string, string>();

export function askAbout({
  item,
  note,
  words,
  keep,
  unheard,
}: Pick<AskAbout, 'words' | 'keep' | 'unheard'> & {
  // The item the review is of, by its id.
  item: string;
  note: ReaderNote | undefined;
}): AskAbout {
  const agent = note?.agent;
  return {
    to: agent ? 'agent' : 'assistant',
    ...(agent?.name ? { agent: agent.name } : {}),
    ...(!agent && unheard ? { unheard } : {}),
    words,
    keep,
    send: async (on, evidence, anchor, text, about) => {
      if (agent && note) {
        const went = await note.onSend(text, noteAnchor(evidence.id, anchor, roundsOf(on)));
        if (went) keep(on, evidence, anchor, '');
        return went;
      }
      const sent = JSON.stringify([item, about, text]);
      const key = keys.get(sent) ?? `ask-${Date.now().toString(36)}-${keys.size}`;
      keys.set(sent, key);
      try {
        await postMessage({ text, context: { view: 'item', items: [item], about } }, key);
      } catch {
        return false;
      }
      keys.delete(sent);
      keep(on, evidence, anchor, '');
      return true;
    },
  };
}
