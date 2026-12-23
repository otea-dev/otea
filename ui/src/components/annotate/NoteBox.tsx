import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDictation } from '../../voice/Dictation.tsx';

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
  voice: voiceBox,
  maxLength,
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
  // The box can be dictated into: the name dictation keeps its words under.
  voice?: string | undefined;
  maxLength?: number | undefined;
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
  const voice = useDictation({
    field: area,
    box: voiceBox ?? 'note-box',
    onText: setText,
    disabled: voiceBox === undefined,
  });
  // Words that were dictated are typed words: the host takes them along too.
  const drafted = useRef(onDraft);
  drafted.current = onDraft;
  const told = useRef(text);
  useEffect(() => {
    if (told.current === text) return;
    told.current = text;
    drafted.current?.(text);
  }, [text]);
  const submit = voice.sends(save);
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
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
      />
      {voiceBox === undefined ? null : voice.box}
      <div className="rv-composer-acts">
        {onRemove ? (
          <button type="button" className="btn quiet sm" onClick={onRemove}>
            {words.remove}
          </button>
        ) : null}
        <span className="rv-grow" />
        {voice.button}
        <button type="button" className="btn quiet sm" onClick={onCancel}>
          {words.cancel}
        </button>
        <button
          type="submit"
          className="btn primary sm"
          disabled={busy || voice.closing || (!text.trim() && !voice.listening)}
        >
          {words.save}
        </button>
      </div>
    </form>
  );
}
