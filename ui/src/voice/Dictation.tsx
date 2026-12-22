// The microphone beside a text box. The host places the button and the box it opens; the textarea
// is hidden while the words are heard, and its text changes only when the dictation ends, at the
// caret. A box is named (with its item or topic): words ready when it is not there wait for it.
// Only the button is part of the app's first load: the rest comes on the first tap (panel).
import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { language, t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import type { Owner, State } from './controller.ts';
import { keepWords, onWords, takeWords } from './kept.ts';
import type { Spot } from './panel.tsx';
import { voiceSupported } from './supported.ts';
import { insertAt } from './words.ts';
import { type Change, writeWords } from './write.ts';

export type { Change };

type Panel = typeof import('./panel.tsx');

let loaded: Panel | null = null;
const loadPanel = async (): Promise<Panel> => {
  loaded ??= await import('./panel.tsx');
  return loaded;
};

const IDLE: State = { kind: 'idle' };
const idle = () => IDLE;
const unheard = () => () => undefined;
const NOWHERE: Spot = { before: '', after: '', start: 0, end: 0 };

const touch = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true;

export function useDictation({
  field,
  onText,
  box: name,
  enabled = true,
  disabled = false,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  // Changes the box's text. The one there is when listening starts is the one the words go to.
  onText: (change: Change) => void;
  // Names the box, its item or topic included: another name is another box.
  box: string;
  // The box is on screen (a sheet that is closed is not).
  enabled?: boolean;
  disabled?: boolean;
}) {
  const supported = voiceSupported();
  const [panel, setPanel] = useState<Panel | null>(() => loaded);
  const at = panel?.dictation();
  const state = useSyncExternalStore(at?.subscribe ?? unheard, at?.state ?? idle, idle);
  const id = useRef({}).current;
  // A project's boxes are its own: its page's path says which.
  const key = `${typeof location === 'undefined' ? '' : location.pathname}#${name}`;
  // The box as it is drawn now.
  const here = useRef({ key, enabled, onText, shown: true });
  Object.assign(here.current, { key, enabled, onText });
  // The box as it was when listening last started.
  const begun = useRef<{ key: string; spot: Spot; change: (change: Change) => void } | null>(null);
  // A box nobody has put the caret in takes the words at its end.
  const touched = useRef(false);

  const hearing = state.kind === 'listening' || state.kind === 'finishing';
  // While it listens, the dictation shows only in the box it was begun in.
  const mine =
    supported &&
    state.kind !== 'idle' &&
    at?.owner() === id &&
    (!hearing || (enabled && begun.current?.key === key));
  const listening = mine && hearing;

  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const mark = () => {
      touched.current = true;
    };
    el.addEventListener('focus', mark);
    return () => el.removeEventListener('focus', mark);
  });

  useEffect(() => {
    field.current?.toggleAttribute('data-voice-hidden', listening);
  }, [field, listening]);

  // The box closed, or became another (a topic opened): the listening ends, and what was heard
  // stays with the box it was begun in. Anything else it was showing is dropped with it.
  useEffect(() => {
    const now = loaded?.dictation();
    if (!now || now.owner() !== id) return;
    const { kind } = now.state();
    if (kind === 'listening') {
      if (!enabled || begun.current?.key !== key) void now.stop();
    } else if (!enabled && kind !== 'idle' && kind !== 'finishing') now.cancel();
  }, [key, enabled, id]);

  // The view was left: the same.
  useEffect(() => {
    here.current.shown = true;
    return () => {
      here.current.shown = false;
      const now = loaded?.dictation();
      if (!now || now.owner() !== id) return;
      const { kind } = now.state();
      if (kind === 'listening') void now.stop();
      else if (kind !== 'idle' && kind !== 'finishing') now.cancel();
    };
  }, [id]);

  // Words that waited for this box go in at its end.
  useEffect(() => {
    if (!enabled || !supported) return;
    const take = () => {
      const words = takeWords(key);
      if (words === '') return;
      here.current.onText((was) => insertAt(was, was.length, was.length, words).value);
    };
    take();
    return onWords(take);
  }, [key, enabled, supported]);

  useEffect(() => {
    if (!listening || !at) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      at.cancel();
    };
    document.addEventListener('keydown', onEscape, true);
    return () => document.removeEventListener('keydown', onEscape, true);
  }, [listening, at]);

  const begin = () => {
    const el = field.current;
    const value = el?.value ?? '';
    const placed = el !== null && (touched.current || document.activeElement === el);
    const start = placed ? (el?.selectionStart ?? value.length) : value.length;
    const end = placed ? (el?.selectionEnd ?? value.length) : value.length;
    begun.current = {
      key: here.current.key,
      change: here.current.onText,
      spot: { before: value.slice(0, start), after: value.slice(end), start, end },
    };
  };

  const insert = (words: string) => {
    const from = begun.current;
    if (!from) return;
    const now = here.current;
    if (now.shown && now.enabled && now.key === from.key) {
      writeWords(field.current, from.change, from.spot, words);
    } else keepWords(from.key, words);
  };

  const press = () => {
    void loadPanel().then((ready) => {
      // The box may have gone while the chunk came.
      if (!here.current.shown) return;
      setPanel(ready);
      const owner: Owner = { id, lang: language(), begin, insert };
      return ready.dictation().press(owner);
    });
  };

  // The host's own «Cancel»: what is being heard for this box is dropped with it.
  const cancel = () => {
    const now = loaded?.dictation();
    if (now?.owner() === id) now.cancel();
  };

  const button =
    supported && !disabled ? (
      <button
        type="button"
        className="vc-mic"
        aria-label={t('voice.dictate')}
        data-tip={touch() ? undefined : t('voice.dictate')}
        aria-pressed={listening}
        onClick={press}
      >
        <Icon name="mic" />
      </button>
    ) : null;

  const box =
    mine && panel && at ? (
      <panel.VoiceBox at={at} state={state} spot={begun.current?.spot ?? NOWHERE} />
    ) : null;

  return { supported, listening, button, box, cancel };
}
