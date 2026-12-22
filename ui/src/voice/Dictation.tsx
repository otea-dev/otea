// The microphone beside a text box. One tap starts and one tap ends; the words are written straight
// into the box as they are heard (writer.ts) while the box's top edge stretches up to show it listens
// and to say what there is to say (strip.ts). The host places the button and, under its text box,
// `box`: the seat dictation takes there (seats.ts). The controller listens only while the text box
// and its microphone are in sight. A box is named (with its item, topic or question): words ready
// when it is not there wait for it (kept.ts).
// Only the button and the strip are part of the app's first load: the rest comes on the first tap.
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { language, t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import { toast } from '../kit/index.ts';
import type { Owner, State } from './controller.ts';
import {
  backAgain,
  boxKey,
  hasWords,
  keepWords,
  movedTo,
  onWords,
  reconciled,
  takeWords,
} from './kept.ts';
import { dropPress, pressingId, settlePress, startPress, subscribePress } from './press.ts';
import { seated, takeSeat, watchSeats } from './seats.ts';
import { openStrip, type Strip, type StripKind } from './strip.ts';
import { voiceSupported } from './supported.ts';
import type { Change, Writer } from './writer.ts';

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

// The longest a send waits for the last words.
export const SEND_WAIT_MS = 8000;

const touch = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true;

// Where a box's dictation says things, there also with nothing to say: its seat.
export function VoiceSeat({
  id,
  box,
  field,
  mic,
  bare = false,
  children,
}: {
  id: object;
  box: string;
  field?: RefObject<Element | null>;
  mic?: RefObject<Element | null>;
  // Nothing in it takes room.
  bare?: boolean;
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
      ...(mic ? { mic: () => mic.current } : {}),
    });
  }, [id, box, field, mic]);
  return (
    <div ref={element} className={bare ? 'vc-seat-empty' : 'vc-seat'}>
      {children}
    </div>
  );
}

export function useDictation({
  field,
  onText,
  box: name,
  disabled = false,
  stays = false,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  // Changes the box's text. The one there is when listening starts is the one the words go to.
  onText: (change: Change) => void;
  // Names the box, its item, topic or question included: another name is another box.
  box: string;
  disabled?: boolean;
  // The box is still there after it sends, so words that come late have where to land. Any other
  // does not send while some of what was said is not written.
  stays?: boolean;
}) {
  const supported = voiceSupported();
  const [panel, setPanel] = useState<Panel | null>(() => loaded);
  const at = panel?.dictation();
  const state = useSyncExternalStore(at?.subscribe ?? unheard, at?.state ?? idle, idle);
  const id = useRef({}).current;
  const key = boxKey(name);
  const mic = useRef<HTMLButtonElement>(null);
  // The box as it is drawn now.
  const here = useRef({ key, onText });
  Object.assign(here.current, { key, onText });
  // The box listening last started in, and what writes into it.
  const begun = useRef<string | null>(null);
  const writer = useRef<Writer | null>(null);
  // What a screen reader is told of the last listening: its start, each firm phrase, its end.
  const told = useRef<{ turn: number; lines: string[]; over: boolean } | null>(null);
  // A box nobody has put the caret in takes the words at its end.
  const touched = useRef(false);

  const hearing = state.kind === 'listening' || state.kind === 'finishing';
  // What the computer never wrote is held for the box it was said into.
  const held = state.kind === 'error' && state.kept !== undefined;
  const owned = at?.owner() === id;
  // While it listens, dictation shows only in the box it was begun in.
  const mine =
    supported &&
    owned &&
    state.kind !== 'idle' &&
    state.kind !== 'preparing' &&
    (!(hearing || held) || begun.current === key);
  const listening = mine && hearing;
  // Tapped, and not there yet: said from the tap on, whatever it waits for.
  const tapped = useSyncExternalStore(subscribePress, pressingId, nobody) === id;
  const preparing = supported && !mine && (tapped || (owned && state.kind === 'preparing'));
  // There is something to say: a download, why it could not, that it is ready.
  const says = mine && ['downloading', 'checking', 'ready', 'error'].includes(state.kind);
  const shows: StripKind | null = preparing
    ? 'preparing'
    : says
      ? 'say'
      : !listening
        ? null
        : state.kind === 'finishing'
          ? 'finishing'
          : state.kind === 'listening' && state.loaded
            ? 'listening'
            : 'loading';
  const since = state.kind === 'listening' ? state.since : null;

  // A send pressed while it listens, waiting for the last words: the box it was pressed in, what
  // writes into it, what ends the watch on it, and whether it gave up waiting.
  const asked = useRef<{
    box: string;
    writer: Writer | null;
    done: () => void;
    late?: boolean;
  } | null>(null);
  const [closing, setClosing] = useState(false);
  const unask = () => {
    asked.current?.done();
    asked.current = null;
    setClosing(false);
  };
  // The person left that box before its words came: what they pressed is off, and they are told.
  const leftUnsent = () => {
    unask();
    toast({ msg: t('voice.send.left') });
  };

  // Ends what is under way for this box: the tap on its way, the listening, what it says, a send
  // that waits. For the box's own «Cancel», which closes the box.
  const cancel = () => {
    unask();
    dropPress(id);
    const now = loaded?.dictation();
    if (now?.owner() === id) now.cancel();
  };
  // Ends the listening and keeps its words; before it listens, ends the tap.
  const stop = () => {
    const now = loaded?.dictation();
    const kind = now?.state().kind;
    if (now?.owner() === id && (kind === 'listening' || kind === 'finishing')) void now.stop();
    else cancel();
  };
  const stopNow = useRef(stop);
  stopNow.current = stop;

  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const mark = () => {
      touched.current = true;
    };
    el.addEventListener('focus', mark);
    return () => el.removeEventListener('focus', mark);
  });

  // Words that waited for this box go in, once it is in sight.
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
      const kept = takeWords(key);
      if (kept) here.current.onText((was) => reconciled(was, kept));
    };
    claim();
    const off = onWords(claim);
    return () => {
      off();
      unwatch?.();
    };
  }, [key, id, supported]);

  const open = shows !== null;
  const strip = useRef<Strip | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // The box that draws the border round the words.
  const surface = () => field.current?.closest<HTMLElement>('.hb-composer') ?? field.current;
  // biome-ignore lint/correctness/useExhaustiveDependencies: surface reads the field as it is then
  useLayoutEffect(() => {
    if (!open) return;
    const made = openStrip({ surface, stop: () => stopNow.current() });
    strip.current = made;
    setSlot(made.slot);
    return () => {
      made.close();
      strip.current = null;
    };
  }, [open, field]);
  useLayoutEffect(() => {
    if (shows) strip.current?.say(shows, since);
  }, [shows, since]);

  // Escape ends what is under way; what is only said has its own close.
  const escapes = open && !says;
  useEffect(() => {
    if (!escapes) return;
    const onEscape = (event: KeyboardEvent) => {
      // An Escape that closes an input method's candidates is the composition's own.
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      stopNow.current();
    };
    document.addEventListener('keydown', onEscape, true);
    return () => document.removeEventListener('keydown', onEscape, true);
  }, [escapes]);

  const begin = () => {
    const el = field.current;
    const value = el?.value ?? '';
    const placed = el !== null && (touched.current || document.activeElement === el);
    const start = placed ? (el?.selectionStart ?? value.length) : value.length;
    const end = placed ? (el?.selectionEnd ?? value.length) : value.length;
    const from = here.current.key;
    const change = here.current.onText;
    begun.current = from;
    told.current = { turn: (told.current?.turn ?? 0) + 1, lines: [], over: false };
    writer.current?.close();
    writer.current =
      loaded?.openWriter(
        {
          field: () => field.current,
          // Into the box only while it is the same one and in sight.
          here: () => here.current.key === from && movedTo(from) === from && seated(id, from),
          change,
          keep: (words, was, now) => keepWords(from, words, was, now),
        },
        { value, start, end },
      ) ?? null;
  };

  const press = () => {
    // A second tap while the first is on its way, or with the models' window open: never mind.
    if (preparing || (owned && state.kind === 'consent')) return cancel();
    const tap = startPress(id);
    const owner: Owner = {
      id,
      box: key,
      lang: language(),
      begin,
      hear: (parts) => {
        const lines = parts.filter((part) => part.firm).map((part) => part.text);
        if (told.current) told.current.lines = lines;
        writer.current?.hear(parts);
      },
      insert: (words) => writer.current?.hear([{ text: words, firm: true }]),
      end: () => {
        if (told.current) told.current.over = true;
        writer.current?.close();
        writer.current = null;
      },
    };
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

  // A box's send, to be used in its place: while it listens it first ends the listening, waits a
  // moment for the last words, and then sends what is seen.
  const [due, setDue] = useState(0);
  const send = useRef<(() => void) | null>(null);
  // The last send went without waiting for all its words.
  const short = useRef(false);
  // What a box that was not emptied yet holds beyond what it sent: after a send that did not wait,
  // only the words that came since.
  const unsent = (now: string, sent: string): string => {
    const added = short.current && now.startsWith(sent) ? now.slice(sent.length) : null;
    if (added === null || !(/^\s/.test(added) || /\s$/.test(sent))) return now;
    return added.trimStart();
  };
  const sends = (now: () => void) => {
    send.current = now;
    return () => {
      if (closing) return;
      short.current = false;
      if (!listening) {
        if (mine && held) {
          // The box would go, and the audio held was said for it.
          if (!stays) {
            toast({ msg: t('voice.send.held') });
            return;
          }
          // Sent with what was provisional: the words still to be written are only those after it.
          writer.current?.release();
          short.current = true;
        }
        return send.current?.();
      }
      setClosing(true);
      const waiting: NonNullable<typeof asked.current> = {
        box: key,
        writer: writer.current,
        done: () => {},
      };
      asked.current = waiting;
      waiting.done = watchSeats(() => {
        if (asked.current === waiting && !seated(id, waiting.box)) leftUnsent();
      });
      const last = Promise.resolve(loaded?.dictation().stop()).then(() => false);
      const enough = new Promise<boolean>((resolve) =>
        setTimeout(() => resolve(true), SEND_WAIT_MS),
      );
      void Promise.race([last, enough]).then(async (late) => {
        const stalled = late && (await loaded?.dictation().stalled()) === true;
        if (asked.current !== waiting) return;
        // They may have been written while the computer was asked.
        const at = loaded?.dictation();
        const pending = late && at?.owner() === id && at.state().kind === 'finishing';
        // It does not go without them when the computer does not answer, or the box goes with it.
        if (stalled || (pending && !stays)) {
          unask();
          toast({ msg: t(stalled ? 'voice.send.stalled' : 'voice.send.writing') });
          return;
        }
        waiting.late = pending;
        setClosing(false);
        setDue((n) => n + 1);
      });
    };
  };
  // After the box has drawn its new words, with the send of that drawing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each send that is due
  useEffect(() => {
    const waiting = asked.current;
    if (!due || !waiting) return;
    if (waiting.box !== here.current.key || !seated(id, waiting.box)) return leftUnsent();
    unask();
    // The last words could not be written: it would go without them. The strip says why. With no
    // words at all, or the microphone gone, all that was heard is in the box.
    const now = loaded?.dictation().owner() === id ? loaded.dictation().state() : undefined;
    if (now?.kind === 'error' && now.code !== 'empty' && now.code !== 'lost') return;
    // It goes with what is seen: the words still to come are no part of it.
    short.current = waiting.late === true;
    if (short.current) waiting.writer?.release();
    send.current?.();
  }, [due]);

  const live = state.kind === 'listening';
  const downloading = mine && state.kind === 'downloading';
  const label = t(live || preparing ? 'voice.stopDictating' : 'voice.dictate');
  const button =
    supported && !disabled ? (
      <button
        ref={mic}
        type="button"
        className="vc-mic"
        data-state={
          preparing
            ? 'preparing'
            : listening && live
              ? 'listening'
              : downloading
                ? 'downloading'
                : undefined
        }
        aria-label={label}
        data-tip={touch() ? undefined : label}
        // The box keeps the focus and a phone's keyboard stays as it was.
        onMouseDown={(event) => event.preventDefault()}
        onClick={press}
      >
        <Icon name="mic" />
        {downloading ? (
          <svg className="vc-ring" viewBox="0 0 36 36" aria-hidden="true">
            <circle cx="18" cy="18" r="16" />
            <circle
              className="vc-ring-done"
              cx="18"
              cy="18"
              r="16"
              pathLength="100"
              strokeDasharray={`${(100 * state.loaded) / Math.max(1, state.total)} 100`}
            />
          </svg>
        ) : null}
      </button>
    ) : null;

  const heard = told.current;
  const lines = heard
    ? [t('voice.listening'), ...heard.lines, ...(heard.over ? [t('voice.ended')] : [])]
    : [];

  const box = supported ? (
    <VoiceSeat id={id} box={key} field={field} mic={mic} bare>
      <div className="visually-hidden" role="log">
        {lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines are only added to
          <p key={`${heard?.turn}:${index}`}>{line}</p>
        ))}
      </div>
      {panel && at && says && slot
        ? createPortal(<panel.VoiceLine at={at} state={state} />, slot)
        : null}
      {panel && at && owned ? (
        <panel.VoiceChooser
          at={at}
          state={state}
          open={mine && state.kind === 'consent'}
          mic={mic.current}
          box={surface()}
        />
      ) : null}
    </VoiceSeat>
  ) : null;

  return { supported, listening, closing, button, box, cancel, sends, unsent };
}
