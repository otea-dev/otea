// The microphone beside a text box. The host places the button and the box it opens; the textarea
// is hidden while the words are heard, and its text changes only when the dictation ends, at the
// caret. The host says nothing else: the box takes a seat where it is drawn (seats.ts), and the
// controller listens only while it is there and in sight. A box is named (with its item, topic or
// question): words ready when it is not there wait for it (kept.ts).
// Only the button, and what it says while the rest comes, are part of the app's first load (panel).
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import type { Owner, State } from './controller.ts';
import { backAgain, boxKey, hasWords, keepWords, movedTo, onWords, takeWords } from './kept.ts';
import type { Spot } from './panel.tsx';
import { dropPress, pressingId, settlePress, startPress, subscribePress } from './press.ts';
import { seated, takeSeat, watchSeats } from './seats.ts';
import { voiceSupported } from './supported.ts';
import { insertAt } from './words.ts';
import { type Change, writeWords } from './write.ts';

export type { Change };

type Panel = typeof import('./panel.tsx');

const fetchPanel = (): Promise<Panel> => import('./panel.tsx');
let importPanel = fetchPanel;
let loaded: Panel | null = null;
const loadPanel = async (): Promise<Panel> => {
  loaded ??= await importPanel();
  return loaded;
};

// For the tests: how the chunk comes (so that it can be held), or (null) as it does.
export function installPanel(load: (() => Promise<Panel>) | null): void {
  importPanel = load ?? fetchPanel;
  loaded = null;
}

const nobody = () => null;

const IDLE: State = { kind: 'idle' };
const idle = () => IDLE;
const unheard = () => () => undefined;
const NOWHERE: Spot = { before: '', after: '', start: 0, end: 0 };

const touch = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true;

// Where a box's dictation is drawn, there also with nothing to draw: its seat.
export function VoiceSeat({
  id,
  box,
  field,
  children,
}: {
  id: object;
  box: string;
  field?: RefObject<Element | null>;
  children: ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!element.current) return;
    // The box is here: nothing of it went elsewhere.
    backAgain(box);
    return takeSeat({
      id,
      box,
      element: element.current,
      ...(field ? { field: () => field.current } : {}),
    });
  }, [id, box, field]);
  return (
    <div ref={element} className={children ? undefined : 'vc-seat-empty'}>
      {children}
    </div>
  );
}

export function useDictation({
  field,
  onText,
  box: name,
  disabled = false,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  // Changes the box's text. The one there is when listening starts is the one the words go to.
  onText: (change: Change) => void;
  // Names the box, its item, topic or question included: another name is another box.
  box: string;
  disabled?: boolean;
}) {
  const supported = voiceSupported();
  const [panel, setPanel] = useState<Panel | null>(() => loaded);
  const at = panel?.dictation();
  const state = useSyncExternalStore(at?.subscribe ?? unheard, at?.state ?? idle, idle);
  const id = useRef({}).current;
  const key = boxKey(name);
  // The box as it is drawn now.
  const here = useRef({ key, onText });
  Object.assign(here.current, { key, onText });
  // The box as it was when listening last started.
  const begun = useRef<{ key: string; spot: Spot; change: (change: Change) => void } | null>(null);
  // A box nobody has put the caret in takes the words at its end.
  const touched = useRef(false);

  const hearing = state.kind === 'listening' || state.kind === 'finishing';
  const owned = at?.owner() === id;
  // While it listens, the dictation shows only in the box it was begun in.
  const mine =
    supported &&
    owned &&
    state.kind !== 'idle' &&
    state.kind !== 'preparing' &&
    (!hearing || begun.current?.key === key);
  const listening = mine && hearing;
  // Tapped, and not there yet: said from the tap on, whatever it waits for.
  const tapped = useSyncExternalStore(subscribePress, pressingId, nobody) === id;
  const preparing = supported && !mine && (tapped || (owned && state.kind === 'preparing'));

  // Ends what is under way for this box: the tap on its way, the listening, the box it shows. For
  // the box's own «Cancel»: what is being heard is dropped, where closing the box would keep it.
  const cancel = () => {
    dropPress(id);
    const now = loaded?.dictation();
    if (now?.owner() === id) now.cancel();
  };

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

  // Words that waited for this box go in at its end, once it is in sight.
  useEffect(() => {
    if (!supported) return;
    let unwatch: (() => void) | null = null;
    const claim = () => {
      if (!hasWords(key)) {
        unwatch?.();
        unwatch = null;
        return;
      }
      if (!seated(id, key)) {
        unwatch ??= watchSeats(claim);
        return;
      }
      const words = takeWords(key);
      if (words !== '')
        here.current.onText((was) => insertAt(was, was.length, was.length, words).value);
    };
    claim();
    const off = onWords(claim);
    return () => {
      off();
      unwatch?.();
    };
  }, [key, id, supported]);

  const cancelNow = useRef(cancel);
  cancelNow.current = cancel;
  useEffect(() => {
    if (!listening && !preparing) return;
    const onEscape = (event: KeyboardEvent) => {
      // An Escape that closes an input method's candidates is the composition's own.
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      cancelNow.current();
    };
    document.addEventListener('keydown', onEscape, true);
    return () => document.removeEventListener('keydown', onEscape, true);
  }, [listening, preparing]);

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
    const box = field.current;
    // Into the box only while it is the same one and in sight; else they wait for it.
    if (box && movedTo(from.key) === from.key && seated(id, from.key)) {
      writeWords(box, from.change, from.spot, words);
    } else keepWords(from.key, words);
  };

  const press = () => {
    // A second tap while the first is on its way: never mind.
    if (preparing) return cancel();
    const tap = startPress(id);
    const owner: Owner = { id, box: key, lang: language(), begin, insert };
    loadPanel().then(
      (ready) => {
        // The tap may be over by the time the chunk came.
        if (!tap.alive()) return;
        setPanel(ready);
        return ready.dictation().press(owner, tap);
      },
      () => settlePress(tap),
    );
  };

  const button =
    supported && !disabled ? (
      <button
        type="button"
        className="vc-mic"
        aria-label={t('voice.dictate')}
        data-tip={touch() ? undefined : t('voice.dictate')}
        aria-pressed={listening || preparing}
        onClick={press}
      >
        <Icon name="mic" />
      </button>
    ) : null;

  const shows = preparing ? (
    <section className="vc-box" aria-label={t('voice.title')} data-kind="preparing">
      <p role="status">{t('voice.starting')}</p>
      <div className="vc-acts">
        <Button size="sm" onClick={cancel}>
          {t('voice.cancel')}
        </Button>
      </div>
    </section>
  ) : mine && panel && at ? (
    <panel.VoiceBox at={at} state={state} spot={begun.current?.spot ?? NOWHERE} />
  ) : null;

  const box = supported ? (
    <VoiceSeat id={id} box={key} field={field}>
      {shows}
    </VoiceSeat>
  ) : null;

  return { supported, listening, button, box, cancel };
}
