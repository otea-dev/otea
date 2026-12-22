import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

// The box a note on a marked place is written in: where it is, the words quoted there, the note.
// Whoever opens it gives the words and keeps the note; Ctrl+Enter saves, Escape is the host's.

export type NoteBoxWords = {
  label: string;
  placeholder: string;
  save: string;
  cancel: string;
  remove: string;
};

export function NoteBox({
  words,
  where,
  quote,
  existing,
  busy = false,
  onSave,
  onCancel,
  onRemove,
  onDraft,
}: {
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
}) {
  const [text, setText] = useState(existing ?? '');
  const area = useRef<HTMLTextAreaElement>(null);
  // The box takes the keyboard before anything is painted, so no first letter is a key of what is
  // behind it.
  useLayoutEffect(() => {
    area.current?.focus({ preventScroll: true });
  }, []);
  const save = () => {
    if (!busy && text.trim()) onSave(text.trim());
  };
  return (
    <form
      className="rv-composer vw-ui"
      aria-label={words.label}
      onSubmit={(e) => {
        e.preventDefault();
        save();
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
        onChange={(e) => {
          setText(e.target.value);
          onDraft?.(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          }
        }}
      />
      <div className="rv-composer-acts">
        {onRemove ? (
          <button type="button" className="btn quiet sm" onClick={onRemove}>
            {words.remove}
          </button>
        ) : null}
        <span className="rv-grow" />
        <button type="button" className="btn quiet sm" onClick={onCancel}>
          {words.cancel}
        </button>
        <button type="submit" className="btn primary sm" disabled={busy || !text.trim()}>
          {words.save}
        </button>
      </div>
    </form>
  );
}
