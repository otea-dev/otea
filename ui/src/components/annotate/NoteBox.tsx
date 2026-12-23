import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../i18n/i18n.ts';
import { useDictation } from '../../voice/Dictation.tsx';

// The box a note on a marked place is written in: where it is, the words quoted there, the note,
// typed or dictated. Whoever opens it gives the words and keeps the note; Ctrl+Enter saves, Escape
// is the host's.

export type NoteBoxWords = {
  label: string;
  placeholder: string;
  save: string;
  cancel: string;
  remove: string;
};

export function NoteBox({
  name,
  words,
  where,
  quote,
  existing,
  busy = false,
  onSave,
  onCancel,
  onRemove,
  onDraft,
  leaveRef,
  onKeep,
  maxLength,
  keeps,
}: {
  // Names the box for dictation: its item and the place the note is about.
  name: string;
  words: NoteBoxWords;
  where: ReactNode;
  quote?: string | undefined;
  existing?: string | undefined;
  // The note is on its way: it is not sent twice.
  busy?: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
  onRemove?: (() => void) | undefined;
  // The words as they are typed, for a host that takes them along (a send-back).
  onDraft?: ((text: string) => void) | undefined;
  // For a host that can close the box from outside: what it holds goes to `onKeep` (empty when
  // nothing), the words still to come with it as for «Save», and then `then` runs.
  leaveRef?: { current: ((then: () => void) => void) | null } | undefined;
  onKeep?: ((text: string) => void) | undefined;
  maxLength?: number | undefined;
  // The note is saved where it is, never sent: dictation's notices say it so.
  keeps?: boolean | undefined;
}) {
  const [text, setText] = useState(existing ?? '');
  const area = useRef<HTMLTextAreaElement>(null);
  // The box takes the keyboard before anything is painted, so no first letter is a key of what is
  // behind it.
  useLayoutEffect(() => {
    area.current?.focus({ preventScroll: true });
  }, []);
  // What the box holds, ahead of its drawing: dictated words come in one after another.
  const held = useRef(text);
  held.current = text;
  const write = (value: string) => {
    held.current = value;
    setText(value);
    onDraft?.(value);
  };
  const voice = useDictation({
    field: area,
    box: name,
    keeps: keeps === true,
    onText: (change) => write(change(held.current)),
  });
  // What the host asked to run once the box's words are kept (`leaveRef`).
  const after = useRef<(() => void) | null>(null);
  const save = () => {
    const then = after.current;
    after.current = null;
    const said = held.current.trim();
    if (then) {
      onKeep?.(said);
      then();
    } else if (!busy && said) onSave(said);
  };
  // Pressed while it listens, it takes the words still to come along.
  const send = voice.sends(save);
  const submit = () => {
    after.current = null;
    send();
  };
  useLayoutEffect(() => {
    if (!leaveRef) return;
    leaveRef.current = (then) => {
      after.current = then;
      send();
    };
    return () => {
      leaveRef.current = null;
    };
  });
  const leave = (then: () => void) => () => {
    voice.cancel();
    then();
  };
  return (
    <form
      className="rv-composer vw-ui"
      aria-label={words.label}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="rv-where">{where}</p>
      {quote ? <blockquote>{quote.slice(0, 140)}</blockquote> : null}
      <textarea
        ref={area}
        rows={3}
        value={text}
        aria-label={words.label}
        placeholder={words.placeholder}
        maxLength={maxLength}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <div className="rv-composer-acts">
        {onRemove ? (
          <button type="button" className="btn quiet sm" onClick={leave(onRemove)}>
            {words.remove}
          </button>
        ) : null}
        <span className="rv-grow" />
        <button type="button" className="btn quiet sm" onClick={leave(onCancel)}>
          {words.cancel}
        </button>
        {voice.button}
        <button
          type="submit"
          className="btn primary sm"
          disabled={busy || (!text.trim() && !voice.listening) || voice.closing}
        >
          {voice.closing ? t('voice.sending') : words.save}
        </button>
      </div>
      {voice.box}
    </form>
  );
}
