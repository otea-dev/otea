import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../i18n/i18n.ts';
import { Button, useEscape } from '../../kit/index.ts';
import { SEND_KEYS, sendsOnCtrlEnter } from '../../kit/send-keys.ts';
import { Choreo } from '../../motion/choreo.ts';
import { reduced } from '../../motion/reduced.ts';
import { useDictation } from '../../voice/Dictation.tsx';
import { draftStore, dropDraft, keepDraft, readDraft } from './note-draft.ts';
import { notesParts } from './notes-parts.ts';

// The notes form, drawn from «Devolver…» (SPEC §10.3, mock:3108-3141): a line leads from the
// button's centre, the surface unrolls pushing what is below down, the fields resolve. Cancel and
// Escape close it mirrored, focus back on the button. The words are typed or dictated.

type NotesFormProps = {
  open: boolean;
  // Who the notes go to, and the state when it is a closing move that asks a reason.
  agent: string | null;
  why: string | null;
  button: HTMLButtonElement | null;
  // Where the block below sat before the form opened, to push it down from there.
  belowTop: number | null;
  onSend: (text: string) => void;
  onCancel: () => void;
  onGone: () => void;
  // A note to the agent at work («Dejar una nota»): its own words in the margin and the buttons,
  // what goes between the text and the buttons (the «Sobre qué» picker) and the line after them.
  words?: { title: string; aside: string; placeholder: string; aria: string; send: string };
  // The item the words go to, said on the form itself: the list moves under a tap (an approval
  // takes its row away), and the person sees whose notes these are before sending them.
  item?: string | undefined;
  extra?: ReactNode;
  says?: ReactNode;
  // Words of its own are optional (a send-back that goes with your review's comments, P4-7): the
  // placeholder that says so.
  optional?: string | undefined;
  // A send-back's box says what the press does: a line over the words (how many comments go with
  // it, or that its words are needed) and the button's own name, never the plain «Enviar».
  lead?: string | undefined;
  sendLabel?: string | undefined;
  // Where its words are kept until sent (note-draft.ts): a reload lost them (P4-R2-9).
  draft?: string | undefined;
};

export function NotesForm({
  open,
  agent,
  why,
  button,
  belowTop,
  onSend,
  onCancel,
  onGone,
  words,
  item,
  extra,
  says,
  optional,
  lead,
  sendLabel,
  draft,
}: NotesFormProps) {
  const el = useRef<HTMLDivElement>(null);
  const ch = useRef<Choreo | null>(null);
  const [text, setText] = useState(() => (draft ? readDraft(draftStore(), draft) : ''));
  const write = (value: string) => {
    setText(value);
    if (draft) keepDraft(draftStore(), draft, value);
  };
  const gone = useRef(onGone);
  gone.current = onGone;
  // A close under way, its parent still to be told the form is gone: once, as the move ends, or as the
  // form is taken off the page before that.
  const owed = useRef(false);
  const tell = useCallback(() => {
    if (!owed.current) return;
    owed.current = false;
    gone.current();
  }, []);
  useLayoutEffect(() => tell, [tell]);
  // The focus that waits for the form to open goes with it.
  const focusing = useRef(0);
  useLayoutEffect(() => () => window.clearTimeout(focusing.current), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on open and close
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    if (open) {
      owed.current = false;
      if (!ch.current) {
        ch.current = new Choreo(notesParts(node, button, belowTop));
        focusing.current = window.setTimeout(() => {
          node.querySelector('textarea')?.focus({ preventScroll: true });
          // The box opens under the button that was pressed: in a short window (a laptop at 150%
          // zoom) that is below the edge, and the press seemed to do nothing but mark the button
          // (D-adf8e5, D-3ba7d2). It comes into view, no more than needed.
          // The decision's bar stands over the foot of the window: the form ends above it, or its
          // send button stayed under the bar.
          const bar = document.querySelector('.d-decide')?.getBoundingClientRect().height ?? 0;
          if (bar) node.style.scrollMarginBottom = `${Math.ceil(bar) + 12}px`;
          node.scrollIntoView?.({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
        }, 220);
      }
      void ch.current.go(1);
    } else if (ch.current) {
      const c = ch.current;
      button?.focus({ preventScroll: true });
      owed.current = true;
      void c.go(0).then((latest) => {
        if (owed.current && latest && c.dir === 0) {
          c.cancel();
          ch.current = null;
          tell();
        }
      });
    }
  }, [open]);

  useEscape(open, 'notes', onCancel);

  const area = useRef<HTMLTextAreaElement>(null);
  // What the box holds, ahead of its drawing: dictated words come in one after another.
  const held = useRef(text);
  held.current = text;
  const voice = useDictation({
    field: area,
    box: `form:${draft ?? item ?? agent ?? ''}`,
    onText: (change) => {
      held.current = change(held.current);
      write(held.current);
    },
  });

  const who = agent ?? '';
  const canSend = !!text.trim() || optional !== undefined || voice.listening;
  const send = () => {
    if (!text.trim() && optional === undefined) return false;
    if (draft) dropDraft(draftStore(), draft);
    onSend(text.trim());
    return true;
  };
  // Pressed while it listens, it takes the words still to come along.
  const submit = voice.sends(send);
  return (
    <div className="notes" ref={el}>
      <i className="nline" />
      <div className="nsurf">
        <div className="margin-label" data-i>
          {words?.title ?? t('sheet.notes.title')}
          <span>
            {words
              ? words.aside
              : why
                ? t('sheet.notes.why', { state: why })
                : item && agent
                  ? t('sheet.notes.forItem', { item, agent: who })
                  : agent
                    ? t('sheet.notes.for', { agent: who })
                    : t('sheet.notes.forAny')}
          </span>
        </div>
        <div>
          {lead ? (
            <p className="nlead" data-i>
              {lead}
            </p>
          ) : null}
          <textarea
            ref={area}
            data-i
            placeholder={optional ?? words?.placeholder ?? t('sheet.notes.placeholder')}
            rows={3}
            aria-label={words?.aria ?? t('sheet.notes.aria', { agent: who })}
            value={text}
            aria-keyshortcuts={SEND_KEYS}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (canSend) sendsOnCtrlEnter(e, submit);
            }}
          />
          {extra}
          <div className="nbtns" data-i>
            {voice.button}
            <Button variant="primary" disabled={!canSend || voice.closing} onClick={submit}>
              {voice.closing
                ? t('voice.sending')
                : (words?.send ?? sendLabel ?? t('sheet.notes.send'))}
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                voice.cancel();
                onCancel();
              }}
            >
              {t('sheet.notes.cancel')}
            </Button>
            {says ? <span className="says">{says}</span> : null}
          </div>
          {voice.box}
        </div>
      </div>
    </div>
  );
}
