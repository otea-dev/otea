import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../i18n/i18n.ts';
import { Button, useEscape } from '../../kit/index.ts';
import { SEND_KEYS, sendsOnCtrlEnter } from '../../kit/send-keys.ts';
import { Choreo, part } from '../../motion/choreo.ts';
import { reduced } from '../../motion/reduced.ts';
import { draftStore, dropDraft, keepDraft, readDraft } from './note-draft.ts';

// The notes form, drawn from «Devolver…» (SPEC §10.3, mock:3108-3141): a line leads from the
// button's centre, the surface unrolls pushing what is below down, the fields resolve. Cancel and
// Escape close it mirrored, focus back on the button.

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

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on open and close
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    if (open) {
      if (!ch.current) {
        const sheet = node.closest('.sheet-in');
        const line = node.querySelector<HTMLElement>('.nline');
        const surf = node.querySelector('.nsurf');
        const er = node.getBoundingClientRect();
        if (line) {
          const br = button?.getBoundingClientRect();
          line.style.transformOrigin = br ? `${br.left + br.width / 2 - er.left}px 0` : '0 0';
        }
        const details = sheet?.querySelector('.d-details');
        const h =
          belowTop != null && details
            ? details.getBoundingClientRect().top - belowTop
            : er.height + 22;
        const sibs = ['.d-said', '.d-details', '.d-main', '.d-hist']
          .map((s) => sheet?.querySelector(s))
          .filter(
            (x): x is Element =>
              !!x &&
              getComputedStyle(x).gridColumnStart !== '2' &&
              x.getBoundingClientRect().top > er.top,
          );
        ch.current = new Choreo([
          part(line, { transform: 'scaleX(0.001)' }, { transform: 'scaleX(1)' }, 420, 'ink', 0),
          part(
            surf,
            { clipPath: 'inset(0px 0px 100% 0px)' },
            { clipPath: 'inset(0px 0px 0px 0px)' },
            440,
            'settle',
            60,
          ),
          part(
            surf,
            { transform: 'translateY(-10px)' },
            { transform: 'translateY(0px)' },
            440,
            'settle',
            60,
          ),
          ...sibs.map((s) =>
            part(
              s,
              { transform: `translateY(${-h}px)` },
              { transform: 'translateY(0px)' },
              440,
              'settle',
              60,
            ),
          ),
          ...[...node.querySelectorAll('[data-i]')].flatMap((x, i) => [
            part(x, { opacity: 0 }, { opacity: 1 }, 340, 'drift', 140 + 34 * i),
            part(
              x,
              { transform: 'translateY(-4px)' },
              { transform: 'translateY(0px)' },
              380,
              'glide',
              140 + 34 * i,
            ),
            part(x, { filter: 'blur(1px)' }, { filter: 'blur(0px)' }, 260, 'drift', 140 + 34 * i),
          ]),
          part(node, { opacity: 0 }, { opacity: 1 }, 1, 'drift', 0, { ronly: true }),
        ]);
        window.setTimeout(() => {
          node.querySelector('textarea')?.focus({ preventScroll: true });
          // The box opens under the button that was pressed: in a short window (a laptop at 150%
          // zoom) that is below the edge, and the press seemed to do nothing but mark the button
          // (D-adf8e5, D-3ba7d2). It comes into view, no more than needed.
          node.scrollIntoView?.({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
        }, 220);
      }
      void ch.current.go(1);
    } else if (ch.current) {
      const c = ch.current;
      button?.focus({ preventScroll: true });
      void c.go(0).then((latest) => {
        if (latest && c.dir === 0) {
          c.cancel();
          ch.current = null;
          gone.current();
        }
      });
    }
  }, [open]);

  useEscape(open, 'notes', onCancel);

  const who = agent ?? '';
  const canSend = !!text.trim() || optional !== undefined;
  const submit = () => {
    if (draft) dropDraft(draftStore(), draft);
    onSend(text.trim());
  };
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
          <textarea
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
            <Button variant="primary" disabled={!canSend} onClick={submit}>
              {words?.send ?? t('sheet.notes.send')}
            </Button>
            <Button variant="quiet" onClick={onCancel}>
              {t('sheet.notes.cancel')}
            </Button>
            {says ? <span className="says">{says}</span> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
