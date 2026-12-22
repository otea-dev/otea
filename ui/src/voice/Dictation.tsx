// The microphone beside a text box. The host places the button and the box it opens; the textarea
// is hidden while the words are heard, and its text changes only when the person ends it, at the
// caret. Only the button is part of the app's first load: the rest comes on the first tap (panel).
import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { language, t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import type { State } from './controller.ts';
import type { Spot } from './panel.tsx';
import { voiceSupported } from './supported.ts';
import { insertAt } from './words.ts';

export type Change = (was: string) => string;

type Panel = typeof import('./panel.tsx');

let loaded: Panel | null = null;
const loadPanel = async (): Promise<Panel> => {
  loaded ??= await import('./panel.tsx');
  return loaded;
};

const IDLE: State = { kind: 'idle' };
const idle = () => IDLE;
const unheard = () => () => undefined;

const touch = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true;

export function useDictation({
  field,
  onText,
  enabled = true,
  disabled = false,
  keep = false,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  // Changes the box's text. The one given at the tap is the one the words go to.
  onText: (change: Change) => void;
  // The box is on screen (a sheet that closes ends its dictation).
  enabled?: boolean;
  disabled?: boolean;
  // The box's text outlives it (a kept draft): leaving the view ends the dictation and writes what
  // was heard there, instead of dropping it.
  keep?: boolean;
}) {
  const supported = voiceSupported();
  const [panel, setPanel] = useState<Panel | null>(() => loaded);
  const at = panel?.dictation();
  const state = useSyncExternalStore(at?.subscribe ?? unheard, at?.state ?? idle, idle);
  const id = useRef({}).current;
  const mine = supported && at?.owner() === id && state.kind !== 'idle';
  const listening = mine && (state.kind === 'listening' || state.kind === 'finishing');
  const spot = useRef<Spot>({ before: '', after: '', start: 0, end: 0 });
  // A box nobody has put the caret in takes the words at its end.
  const touched = useRef(false);
  const shown = useRef(true);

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

  useEffect(() => {
    if (!enabled && at?.owner() === id && at.state().kind !== 'idle') at.cancel();
  }, [enabled, at, id]);

  // The box went away (a sheet, a view): the microphone closes. What it heard goes with it, unless
  // the box's text is kept.
  const kept = useRef(keep);
  kept.current = keep;
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      const now = loaded?.dictation();
      if (!now || now.owner() !== id) return;
      const { kind } = now.state();
      if (kind === 'idle') return;
      if (kept.current && kind === 'listening') void now.stop();
      else if (!(kept.current && kind === 'finishing')) now.cancel();
    };
  }, [id]);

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

  const press = () => {
    const el = field.current;
    const value = el?.value ?? '';
    const placed = el !== null && (touched.current || document.activeElement === el);
    const start = placed ? (el?.selectionStart ?? value.length) : value.length;
    const end = placed ? (el?.selectionEnd ?? value.length) : value.length;
    // A tap that ends a dictation keeps the place the first tap took.
    if (!listening)
      spot.current = { before: value.slice(0, start), after: value.slice(end), start, end };
    const insert = (words: string) => {
      let caret = 0;
      onText((was) => {
        const made = insertAt(was, spot.current.start, spot.current.end, words);
        caret = made.caret;
        return made.value;
      });
      requestAnimationFrame(() => {
        const box = field.current;
        if (!box) return;
        box.setSelectionRange(caret, caret);
        // On a phone the focus would raise the keyboard over what was just written.
        if (!touch()) box.focus();
      });
    };
    void loadPanel().then((ready) => {
      // The box may have gone while the chunk came.
      if (!shown.current) return;
      setPanel(ready);
      return ready.dictation().press({ id, lang: language(), insert });
    });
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
    mine && panel && at ? <panel.VoiceBox at={at} state={state} spot={spot.current} /> : null;

  return { supported, listening, button, box };
}
