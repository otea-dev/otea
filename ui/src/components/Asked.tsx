import { useState } from 'react';
import { canPutAway } from '../../../src/core/conversation.ts';
import type { ClashNames } from '../../../src/core/pending.ts';
import { answerAssistantQuestion, unanswerAssistantQuestion } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { splitQuestion } from '../conversation.ts';
import { t } from '../i18n/i18n.ts';
import { toast } from '../kit/index.ts';
import type { PendingEntry } from '../pending.ts';
import { hablarHash } from '../selection.ts';
import { AssistantMark } from '../views/hablar/AssistantMark.tsx';
import { clashPair } from '../views/rules/words.ts';
import { Ticked } from './Ticked.tsx';

// A question of the assistant's in a row (Te toca, Hablar's strip, all the projects): the question
// itself first, then its context, so a cut line never loses what is asked (conversation.ts
// splitQuestion is the one reading of it).
// What a row says of a question: a clash of rules by its two sources (the card one tap away quotes
// them), any other question whole.
export function askedParts(entry: { text?: string; clash?: ClashNames }, title: string) {
  if (entry.clash)
    return { lead: t('rules.clash.title'), rest: clashPair(entry.clash[0], entry.clash[1]) };
  return splitQuestion(entry.text ?? title);
}

export function AskedText({ text, clash }: { text: string; clash?: ClashNames | undefined }) {
  const { lead, rest } = askedParts({ text, ...(clash ? { clash } : {}) }, text);
  return (
    <>
      <Ticked text={lead} />
      {rest === '' ? null : (
        <span className={clash ? 'ask-ctx ask-clash' : 'ask-ctx'}>
          {' '}
          <Ticked text={rest} />
        </span>
      )}
    </>
  );
}

// «PEN-1 ya está hecho»: a question stays open after the item it names closes.
export function closedNote(entry: Pick<PendingEntry, 'about' | 'aboutClosed'>): string | undefined {
  if (entry.about === undefined || entry.aboutClosed === undefined) return undefined;
  return t(`toca.off.closed.${entry.aboutClosed}`, { id: entry.about });
}

// «Ya no hace falta» on a row: the person's answer by the same route as a tap on an option, with its
// Deshacer while the assistant has not heard it.
export function PutAway({ entry }: { entry: PendingEntry }) {
  const app = useApp();
  const [sending, setSending] = useState(false);
  if (!canPutAway(entry)) return null;
  const id = Number(entry.ref);
  const failed = (error: unknown) =>
    toast({ msg: error instanceof Error ? error.message : String(error), fail: 'answer' });
  return (
    <button
      type="button"
      className="hb-te-dismiss"
      disabled={sending || app.sync?.offline === true || !app.session.canWrite}
      // On a row that opens the question: the tap is this button's alone.
      onClick={(event) => {
        event.stopPropagation();
        // A second tap before the row goes would be refused as already answered.
        setSending(true);
        answerAssistantQuestion(id, { dismiss: true }).then(
          () =>
            toast({
              msg: t('hablar.ask.putAway'),
              undo: () => {
                setSending(false);
                void unanswerAssistantQuestion(id).catch(failed);
              },
            }),
          (error: unknown) => {
            setSending(false);
            failed(error);
          },
        );
      }}
    >
      {t('hablar.ask.notNeeded')}
    </button>
  );
}

// On an item's page: the assistant's open questions about it, each with a link to where it is
// answered. From what waits (pending's `about`), and in no count of its own.
export function AskedAbout({ item }: { item: string }) {
  const app = useApp();
  const asks = (app.pending?.entries ?? []).filter(
    (entry) => entry.kind === 'assistant' && entry.about === item && entry.turn !== undefined,
  );
  return asks.map((entry) => (
    <p className="hb-from asked-about" key={entry.ref}>
      <AssistantMark />
      <span>
        {t('toca.off.about')}{' '}
        <a href={hablarHash(entry.turn === undefined ? {} : { turn: entry.turn })}>
          <Ticked text={splitQuestion(entry.text ?? entry.title).lead} />
        </a>
      </span>
    </p>
  ));
}
