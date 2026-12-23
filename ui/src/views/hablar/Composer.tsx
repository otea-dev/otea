import {
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { postMessage } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { MarkThumb } from '../../components/mark/MarkThumb.tsx';
import { type Marking, marksOf, sendSignature, withMarks } from '../../components/mark/marks.ts';
import type { MessageContext } from '../../conversation.ts';
import { SUGGESTIONS } from '../../conversation.ts';
import { dictationOf } from '../../dictation.ts';
import { GUIDE_FILL } from '../../guide/ask.ts';
import { useRoom } from '../../hooks.ts';
import { t } from '../../i18n/i18n.ts';
import {
  type FileDraft,
  MAX_FILE_MB,
  MAX_FILES,
  shownFileName,
  sizeLabel,
  tooLarge,
  withFiles,
} from '../../intake-files.ts';
import { Icon } from '../../kit/index.ts';
import { MenuItem, MenuRule } from '../../kit/pop/Menu.tsx';
import { Pop } from '../../kit/pop/Pop.tsx';
import { cleared, toast } from '../../kit/pop/toast.tsx';
import { useAboveKeyboard } from '../../phone/above-keyboard.ts';
import { endsWithHash, noteWords } from '../../topics.ts';
import { useDictation } from '../../voice/Dictation.tsx';
import { boxKey, moveWords } from '../../voice/kept.ts';
import { draftStore, keepDraft, readDraft, talkDraftKeyOf } from '../detail/note-draft.ts';

// Where you write to your assistant: the words, files to attach (picked, pasted or dropped, the
// way a new item takes them), three suggestions to start from, and Enviar. Dictation is Otea's own,
// on the device (voice/), where the page can use the microphone; elsewhere the system's own is
// pointed at (dictation.ts). The send carries an Idempotency-Key kept until it lands, so a send
// that was repeated (a phone that never heard back) is one message.

// The name of the first file whose content can no longer be read, else null.
export async function unreadableOf(files: readonly File[]): Promise<string | null> {
  for (const file of files) {
    try {
      await file.slice(0, 1).arrayBuffer();
    } catch {
      return shownFileName(file.name, file.lastModified);
    }
  }
  return null;
}

const MAX_HEIGHT = 168;
const px = (value: string, otherwise: number) => Number.parseFloat(value) || otherwise;

// The box grows with what is written, up to a few lines, then scrolls. With one line the words
// share their row with the buttons; from the second on they take the whole width and the buttons
// have their own row under them (`data-tall` on the row).
function grow(el: HTMLTextAreaElement): void {
  const row = el.parentElement;
  // Its tallest is the style sheet's (a short window caps it lower, so Enviar stays in sight).
  const tallest = px(getComputedStyle(el).maxHeight, MAX_HEIGHT);
  const scrolled = el.scrollTop;
  // Measured beside the buttons, whatever it is now: a second line there is a second line.
  row?.removeAttribute('data-tall');
  el.style.height = 'auto';
  const style = getComputedStyle(el);
  const one = px(style.paddingTop, 7) + px(style.paddingBottom, 7) + px(style.lineHeight, 23) * 1.5;
  if (el.value !== '' && (el.value.includes('\n') || el.scrollHeight > one)) {
    row?.setAttribute('data-tall', '');
    el.style.height = 'auto';
  }
  el.style.height = `${Math.min(el.scrollHeight, tallest)}px`;
  // It scrolls only once it has reached its tallest: a box that fits its words draws no scroll
  // bar (a phone drew a grey bar between the words and Enviar when the line was a pixel taller
  // than the box).
  el.style.overflowY = el.scrollHeight > tallest ? 'auto' : 'hidden';
  el.scrollTop = scrolled;
}

// A suggestion tapped again inside this is the same tap.
const CHIP_AGAIN_MS = 700;

// Where the box's menu stands: right over the box, its right edge on the box's, and wholly inside
// what is seen of the page. A keyboard covers the rest without making the page shorter, so the top
// of what is seen is the visual viewport's, and a menu taller than what is left scrolls.
const MENU_WIDTH = 320;
const MENU_GAP = 6;
export function overBox(box: HTMLElement | null): (menu: HTMLElement) => void {
  return (menu) => {
    if (!box) return;
    const at = box.getBoundingClientRect();
    const seenTop = window.visualViewport?.offsetTop ?? 0;
    const width = Math.min(at.width, MENU_WIDTH);
    menu.style.width = `${width}px`;
    menu.style.left = `${Math.max(MENU_GAP, at.right - width)}px`;
    const surface = menu.querySelector<HTMLElement>('.psurf');
    if (surface) {
      surface.style.maxHeight = `${Math.max(88, at.top - MENU_GAP - (seenTop + MENU_GAP / 2))}px`;
      surface.style.overflowY = 'auto';
    }
    menu.style.top = `${Math.max(seenTop + MENU_GAP / 2, at.top - MENU_GAP - menu.offsetHeight)}px`;
  };
}

function newKey(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `k${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  );
}

let seq = 0;
const draftKey = () => `hb-file-${++seq}`;

export function Composer({
  onSent,
  context = null,
  chip = null,
  compact = false,
  topic,
  onUntag,
  onTag,
  cite,
  onUncite,
  place = '',
  blocked = false,
  carry,
}: {
  // Said when a send lands, with the topic and the quote it carried: what the person chose while it
  // was on its way is not the sent one's to clear.
  onSent: (sent: { topic: string | undefined; cites: number | undefined }) => void;
  // The topic the words are written in: the open one (fixed), or one picked with «#» or «Retomar un
  // tema» (`onUntag` takes it off).
  topic?: { id: string; name: string } | undefined;
  onUntag?: (() => void) | undefined;
  // Asks for the picker of a topic to pick up, over this box.
  onTag?: ((anchor: HTMLElement) => void) | undefined;
  // The message these words cite, and the way to take the quote off.
  cite?: { id: number; text: string } | undefined;
  onUncite?: (() => void) | undefined;
  // What the person is looking at, sent with the message (the panel beside a view), and the chip
  // that says it above the box. Hablar's own page sends none.
  context?: MessageContext | null;
  chip?: ReactNode;
  // In the panel beside a view: narrow, so the field says the short words.
  compact?: boolean;
  // Where the words are written: '' the main conversation, else an open topic's id. Each place keeps
  // its own words, files and quote.
  place?: string;
  // The place cannot take a message now (its topic is not read): nothing is sent from it.
  blocked?: boolean;
  // Filled with the way to carry one place's words and files to another (a join): they come after
  // the other's own, and nothing stays under the first.
  carry?: { current: ((from: string, to: string) => void) | null };
}) {
  const app = useApp();
  // The words not sent yet are kept on this browser, per project, until they go or are emptied: a
  // reload lost them (D-d2a21b). A page that reloads on a phone draws this box before it knows the
  // project: the words are read again once it does, and nothing is written under the key of no
  // project nor erased under the project's own before they are (D-aceba0).
  const project = app.project?.id ?? '';
  const draftAt = talkDraftKeyOf(project, place);
  const [text, setText] = useState(() => readDraft(draftStore(), draftAt));
  const [readAt, setReadAt] = useState({ project, place });
  if (readAt.project !== project || readAt.place !== place) {
    // The project became known while this place stayed open: the words typed meanwhile are kept,
    // after the ones kept for it, never overwritten by them (or over them).
    const learned = readAt.project === '' && project !== '' && readAt.place === place;
    const kept = readDraft(draftStore(), draftAt);
    setReadAt({ project, place });
    if (learned && text.trim() !== '') setText(kept.trim() === '' ? text : `${kept}\n${text}`);
    else setText(kept);
  }
  useEffect(() => {
    if (readAt.project === project && readAt.place === place)
      keepDraft(draftStore(), draftAt, text);
  }, [readAt, project, place, draftAt, text]);
  // What the answer of a send finds when it lands: the place and project open then.
  const nowAt = useRef({ project, place });
  nowAt.current = { project, place };
  const textRef = useRef(text);
  textRef.current = text;
  // The guide's «Pregúntale más» writes its question in the kept words of the conversation's own box
  // (never sends it) and says so: the box takes the words and the focus.
  useEffect(() => {
    if (place !== '') return;
    const refill = () => {
      setText(readDraft(draftStore(), talkDraftKeyOf(nowAt.current.project, '')));
      document
        .querySelector<HTMLTextAreaElement>('.hb-composer textarea')
        ?.focus({ preventScroll: true });
    };
    window.addEventListener(GUIDE_FILL, refill);
    return () => window.removeEventListener(GUIDE_FILL, refill);
  }, [place]);
  const [byPlace, setByPlace] = useState<Record<string, FileDraft[]>>({});
  const drafts = byPlace[place] ?? [];
  const setDrafts = (change: (was: FileDraft[]) => FileDraft[]) =>
    setByPlace((was) => ({ ...was, [place]: change(was[place] ?? []) }));
  // Sending and its failure belong to the place that sent: a failure in one topic is no error in
  // another, and it says itself when its place opens again, with its words still there.
  const [busyBy, setBusyBy] = useState<Record<string, boolean>>({});
  const [errorBy, setErrorBy] = useState<Record<string, string | null>>({});
  const busy = busyBy[place] === true;
  const error = errorBy[place] ?? null;
  const setBusy = (on: boolean) => setBusyBy((was) => ({ ...was, [place]: on }));
  const setError = (message: string | null) => setErrorBy((was) => ({ ...was, [place]: message }));
  const [over, setOver] = useState(false);
  // A phone's page keeps what the box offers (attach, pick up a topic, jot an idea, the suggestions)
  // in one menu behind the «+»: this is whether it is open. The desk and an open topic show them
  // as they were.
  const [menu, setMenu] = useState(false);
  // Whether the keyboard was up when it opened: then the field keeps the focus, so the keyboard
  // stays where it is and the box does not move under the finger.
  const [typing, setTyping] = useState(false);
  const plus = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLFieldSetElement>(null);
  const lastChip = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  useAboveKeyboard(box, app.phone);
  // The key of the send in flight or the last one that failed: the same words and files send again
  // under it; any change makes a new send.
  useEffect(() => {
    if (!carry) return;
    carry.current = (from, to) => {
      const keyOf = (at: string) => talkDraftKeyOf(nowAt.current.project, at);
      const mine =
        nowAt.current.place === from ? textRef.current : readDraft(draftStore(), keyOf(from));
      const theirs = readDraft(draftStore(), keyOf(to));
      keepDraft(
        draftStore(),
        keyOf(to),
        [theirs, mine].filter((words) => words.trim() !== '').join('\n\n'),
      );
      keepDraft(draftStore(), keyOf(from), '');
      // And what was dictated into it and waits, or is still being written.
      moveWords(boxKey(`talk:${from}`), boxKey(`talk:${to}`));
      if (nowAt.current.place === from) setText('');
      setByPlace((was) => ({
        ...was,
        [to]: [...(was[to] ?? []), ...(was[from] ?? [])],
        [from]: [],
      }));
    };
    return () => {
      carry.current = null;
    };
  }, [carry]);
  const attempts = useRef<Record<string, { sig: string; key: string } | null>>({});
  // How to dictate, told where the computer has its own dictation and only over an empty box: once
  // there are words it would be in their way.
  const dictation = app.phone ? null : dictationOf(navigator.platform, navigator.maxTouchPoints);
  const [dictating, setDictating] = useState(false);
  if (dictating && text !== '') setDictating(false);
  const offline = app.sync.offline;
  const inOpenTopic = topic !== undefined && onUntag === undefined;
  const canWrite = app.session.canWrite;
  // On a phone's page (room.css) the box has one button, the «+», and what else it offers is behind
  // it. In an open topic there is nothing but the clip to offer, so the clip itself stands.
  const room = useRoom();
  const folded = app.phone && room && !compact && !inOpenTopic;
  const opened = menu && folded;
  // Otea's own dictation. Each place of the conversation is a box of its own: what was heard in
  // one stays with it, also when another topic or view is open by then.
  const voice = useDictation({
    field,
    box: `talk:${place}`,
    disabled: !canWrite,
    onText: setText,
    // The message goes and the box stays: words that come late land in it.
    stays: true,
  });
  const large = drafts.find(({ file }) => tooLarge(file));
  const words = text.trim();
  const ready =
    // While it listens the words may still be on their way: sending ends it and waits for them.
    (words !== '' || drafts.length > 0 || voice.listening) &&
    !large &&
    !offline &&
    canWrite &&
    !busy &&
    !blocked;

  // The line that says the send failed sits under the box, which a small or zoomed window keeps
  // below its fold: out of sight, it is said over the page too. In sight, once is enough (D-0607d1).
  const failure = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error === null) {
      cleared('send');
      return;
    }
    const line = failure.current?.getBoundingClientRect();
    if (line && (line.top < 0 || line.bottom > window.innerHeight))
      toast({ msg: t('hablar.failed', { message: error }), fail: 'send' });
  }, [error]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: measures after the text changes
  useLayoutEffect(() => {
    if (field.current) grow(field.current);
  }, [text]);
  // A window resized or turned changes what fits beside the buttons.
  useEffect(() => {
    const row = field.current?.parentElement;
    if (!row || typeof ResizeObserver === 'undefined') return;
    let width = row.clientWidth;
    const observer = new ResizeObserver(() => {
      if (row.clientWidth === width || !field.current) return;
      width = row.clientWidth;
      grow(field.current);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  // A screen the finger is the pointer of (a phone, a tablet): the keyboard comes up on the field.
  // By the pointer, never the width: a laptop at 200% zoom is as narrow as a phone and has a
  // keyboard, where Enter sends.
  const touch = () =>
    typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true;

  const add = (files: File[]) => {
    if (files.length === 0) return;
    // A send that failed over a file stood on screen after a good one was attached (D-2abb67).
    setError(null);
    setDrafts((was) => withFiles(was, files, 'single', draftKey));
  };
  const mark = (key: string, marking: Marking) =>
    setDrafts((was) => was.map((each) => (each.key === key ? { ...each, marking } : each)));

  // «/» takes the person to the box from anywhere on the page that is no box of its own (D-7bb68e):
  // the thread above it has links and cards, and the way there by Tab was twenty stops.
  useEffect(() => {
    const press = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const on = e.target;
      if (
        on instanceof HTMLElement &&
        (on.isContentEditable || on.matches('input, textarea, select'))
      )
        return;
      const el = field.current;
      if (!el || el.disabled) return;
      e.preventDefault();
      el.focus();
    };
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, []);

  // False when it could not go: dictation then takes nothing as sent.
  const send = () => {
    if (!ready) return false;
    const sig = JSON.stringify([
      words,
      sendSignature(drafts),
      context,
      topic?.id ?? null,
      cite?.id ?? null,
    ]);
    if (attempts.current[place]?.sig !== sig) attempts.current[place] = { sig, key: newKey() };
    const key = attempts.current[place]?.key ?? newKey();
    const sentPlace = place;
    const sentDraftAt = draftAt;
    const sentText = text;
    const sentKeys = new Set(drafts.map((draft) => draft.key));
    setBusy(true);
    setError(null);
    const files = drafts.map(({ file }) => file);
    // A file that can no longer be read (moved, deleted, a photo the phone took back) makes the
    // browser refuse the whole send, which reads as the server being down: it is named instead
    // (D-2abb67).
    unreadableOf(files)
      .then(async (name) => {
        if (name !== null) throw new Error(t('hablar.unreadable', { name }));
        // Marked pictures go drawn over, with their notes; the words go as typed.
        const marked = await withMarks(drafts);
        return postMessage(
          {
            text: words,
            files: marked.files,
            marks: marked.marks,
            ...(context ? { context } : {}),
            ...(topic ? { topic: topic.id } : {}),
            ...(cite ? { cites: cite.id } : {}),
          },
          key,
        );
      })
      .then(
        (sent) => {
          attempts.current[sentPlace] = null;
          // The message always goes in; what was left out of it (a topic or a quote that is gone, a
          // joined topic followed) is said, briefly, in Otea's own words.
          for (const note of sent.noteCodes ?? []) toast({ msg: noteWords(note) });
          // Only what was sent goes: words or files added while it was on its way stay, and are
          // the next send, under a key of their own.
          if (nowAt.current.place === sentPlace && nowAt.current.project === project) {
            setText((now) => (now === sentText ? '' : voice.unsent(now, sentText)));
          } else if (readDraft(draftStore(), sentDraftAt) === sentText) {
            // Another place is open now: the draft of the one that sent goes, if it is still what was sent.
            keepDraft(draftStore(), sentDraftAt, '');
          }
          setDrafts((now) => now.filter((draft) => !sentKeys.has(draft.key)));
          setBusy(false);
          setMenu(false);
          onSent({ topic: topic?.id, cites: cite?.id });
          // On the desk the next message is typed at once. On a touch device the keyboard that
          // stayed up covered the nav and the composer: it goes away, and a tap on the field brings
          // it back.
          if (nowAt.current.place !== sentPlace) return;
          if (touch()) field.current?.blur();
          else field.current?.focus();
        },
        (failure: unknown) => {
          setBusy(false);
          setError(failure instanceof Error ? failure.message : String(failure));
        },
      );
  };

  const submit = voice.sends(send);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // An Enter that confirms an IME candidate is not a send: Safari ends the composition before
    // the key arrives, and marks it with keyCode 229.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
      return;
    // A touch keyboard's Enter is a new line (Enviar is its button); a physical keyboard's sends,
    // Shift+Enter breaks.
    if (touch() || event.shiftKey) return;
    event.preventDefault();
    // A key that is refused says so: the line under the box can be below the window's fold, and a
    // lost key reads as a lost message (D-0607d1). The words stay where they are.
    if (offline && canWrite && (words !== '' || drafts.length > 0)) {
      // About the connection: it goes when the connection is back (App), whatever the page.
      toast({ msg: t('hablar.notSent'), fail: 'offline', link: true });
      return;
    }
    submit();
  };

  // A suggestion is words put in the box, after what was there (never over it).
  const suggest = (key: (typeof SUGGESTIONS)[number]) => {
    // A double tap (a finger that lands twice) is one tap: the same chip again within a moment adds
    // nothing (D-d251b3).
    const now = Date.now();
    if (lastChip.current.key === key && now - lastChip.current.at < CHIP_AGAIN_MS) return;
    lastChip.current = { key, at: now };
    setMenu(false);
    setText((was) => (was.trim() === '' ? t(key) : `${was.trimEnd()} ${t(key)}`));
    field.current?.focus();
  };
  const jot = () => {
    setMenu(false);
    app.newItem();
  };
  const full = drafts.length >= MAX_FILES;
  // A press on a row of the menu takes no focus from the field while the keyboard is up.
  const holdField = (event: MouseEvent<HTMLButtonElement>) => {
    if (typing) event.preventDefault();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...event.clipboardData.files];
    if (files.length === 0) return;
    event.preventDefault();
    add(files);
  };

  return (
    <fieldset
      ref={box}
      className="hb-composer"
      data-guide="talk-box"
      aria-label={t('hablar.composer')}
      data-over={over || undefined}
      data-drafts={drafts.length > 0 || undefined}
      data-offline={offline || undefined}
      data-menu={folded || undefined}
      onDragOver={(event) => {
        if (!canWrite) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (canWrite) add([...event.dataTransfer.files]);
      }}
    >
      {/* In an open topic the box writes in it: the general suggestions are not of it. */}
      {folded ? null : (
        <ul className="hb-suggs" aria-label={t('hablar.suggestions')} hidden={inOpenTopic}>
          <li>
            <button type="button" className="hb-jot" disabled={!canWrite} onClick={jot}>
              <Icon name="note" />
              {t('nav.jot')}
            </button>
          </li>
          {SUGGESTIONS.map((key) => (
            <li key={key}>
              <button
                type="button"
                className="hb-sugg"
                disabled={!canWrite}
                onClick={() => suggest(key)}
              >
                {t(key)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {drafts.length > 0 ? (
        <ul className="hb-drafts">
          {drafts.map((draft) => {
            const { key, file } = draft;
            const count = marksOf(draft).length;
            return (
              <li key={key} data-error={tooLarge(file) || undefined}>
                {/* Off while it goes: the send takes the picture as it is. */}
                <MarkThumb
                  draft={draft}
                  drafts={drafts}
                  onMarks={mark}
                  disabled={busy || voice.closing}
                />
                <span className="hb-dname">
                  <span>{shownFileName(file.name, file.lastModified)}</span>
                  <small>
                    {tooLarge(file)
                      ? t('hablar.tooBig', { mb: MAX_FILE_MB })
                      : sizeLabel(file.size)}
                    {count ? ` · ${t('markup.count', { count })}` : null}
                  </small>
                </span>
                <button
                  type="button"
                  className="hb-dx"
                  aria-label={t('hablar.remove', {
                    name: shownFileName(file.name, file.lastModified),
                  })}
                  onClick={() => {
                    setError(null);
                    setDrafts((was) => was.filter((each) => each.key !== key));
                  }}
                >
                  <Icon name="x" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {chip}
      {topic || cite || (onTag && !folded) ? (
        <div className="tm-chips">
          {topic ? (
            <span className="tm-chip" data-fixed={onUntag ? undefined : ''}>
              <i aria-hidden="true">#</i>
              <span>{topic.name}</span>
              {onUntag ? (
                <button
                  type="button"
                  className="tm-chipx"
                  aria-label={t('topics.chip.remove')}
                  onClick={onUntag}
                >
                  <Icon name="x" />
                </button>
              ) : null}
            </span>
          ) : onTag && !folded ? (
            <button
              type="button"
              className="tm-resume"
              aria-haspopup="dialog"
              disabled={!canWrite}
              onClick={(event) => onTag(event.currentTarget)}
            >
              {t('topics.resume')}
              <kbd>#</kbd>
            </button>
          ) : null}
          {cite ? (
            <span className="tm-chip">
              <span>
                {t('topics.cite.chip', {
                  text: cite.text.length > 60 ? `${cite.text.slice(0, 58)}…` : cite.text,
                })}
              </span>
              <button
                type="button"
                className="tm-chipx"
                aria-label={t('topics.cite.remove')}
                onClick={onUncite}
              >
                <Icon name="x" />
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="hb-input">
        <textarea
          ref={field}
          rows={1}
          value={text}
          disabled={!canWrite}
          aria-label={t('hablar.composer')}
          // Without the PC nothing can be written here (a message is never queued: Hablar's talk
          // waits for the PC; what is captured in Nuevo is what queues). On the phone the field
          // says so itself.
          placeholder={t(
            app.phone
              ? offline
                ? 'hablar.placeholderOffline'
                : 'hablar.placeholderShort'
              : topic
                ? 'topics.placeholder'
                : compact
                  ? 'hablar.placeholderShort'
                  : 'hablar.placeholder',
          )}
          enterKeyHint={touch() ? 'enter' : 'send'}
          onChange={(event) => {
            const next = event.target.value;
            // A «#» ending the words asks for a topic: it goes, and the picker opens over the box.
            if (onTag && !topic && endsWithHash(next) && next.length > text.length) {
              setText(next.replace(/\s?#$/, ''));
              onTag(event.target);
              return;
            }
            setText(next);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        {dictation && !voice.supported && canWrite && !offline && text === '' ? (
          <button
            type="button"
            className="hb-dictate"
            data-tip={t(`hablar.dictate.${dictation}`)}
            onClick={() => {
              setDictating(true);
              // The system writes where the cursor is.
              field.current?.focus();
            }}
          >
            {t('hablar.dictate')}
            {dictation === 'windows' ? <kbd>Win+H</kbd> : null}
          </button>
        ) : null}
        {folded ? (
          // A phone's page (room.css): the box's one button. What else it offers comes out over the
          // box in a menu, and the tap that picks a row is the tap that acts (the file picker too).
          <button
            ref={plus}
            type="button"
            className="hb-plus"
            aria-haspopup="menu"
            aria-expanded={opened}
            aria-label={t('hablar.suggestions')}
            disabled={!canWrite}
            // The field keeps the focus a tap would take, so a keyboard that is up stays up.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (!opened) setTyping(document.documentElement.dataset.talkKeys !== undefined);
              setMenu(!opened);
            }}
          >
            <Icon name="plus" />
          </button>
        ) : (
          // Beside Enviar, at the right: the field is not boxed between two controls.
          <button
            type="button"
            className="hb-attach"
            aria-label={t('hablar.attach')}
            data-tip={app.phone ? undefined : t('hablar.attach')}
            disabled={!canWrite || full}
            onClick={() => picker.current?.click()}
          >
            <Icon name="attach" />
          </button>
        )}
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label={t('hablar.attach')}
          onChange={(event) => {
            add([...(event.target.files ?? [])]);
            event.target.value = '';
            // The dialog gave the focus back to nothing: the box, where the words go next (on a
            // touch device it would raise the keyboard).
            if (!touch()) field.current?.focus();
          }}
        />
        {folded ? (
          <Pop
            open={opened}
            anchor={plus.current}
            edge="bottom"
            place={(menuEl) => overBox(box.current)(menuEl)}
            role="menu"
            label={t('hablar.suggestions')}
            className="hb-menu"
            focusIn={!typing}
            onClose={() => setMenu(false)}
          >
            {/* The file picker opens in this tap itself (a browser refuses it anywhere else); the menu
                closes a moment after, as every menu of the app does. */}
            <MenuItem
              className="hb-mi"
              disabled={!canWrite || full}
              onMouseDown={holdField}
              onClick={() => picker.current?.click()}
              onPick={() => undefined}
            >
              <Icon name="attach" />
              {t('hablar.attach')}
            </MenuItem>
            {onTag && !topic ? (
              <MenuItem
                className="hb-mi"
                disabled={!canWrite}
                aria-haspopup="dialog"
                onMouseDown={holdField}
                onPick={() => {
                  if (plus.current) onTag(plus.current);
                }}
              >
                <Icon name="talk" />
                {t('topics.resume')}
              </MenuItem>
            ) : null}
            <MenuItem className="hb-mi" disabled={!canWrite} onMouseDown={holdField} onPick={jot}>
              <Icon name="note" />
              {t('nav.jot')}
            </MenuItem>
            <MenuRule />
            {SUGGESTIONS.map((key) => (
              <MenuItem
                key={key}
                className="hb-mi hb-mi-sugg"
                disabled={!canWrite}
                onMouseDown={holdField}
                onPick={() => suggest(key)}
              >
                {t(key)}
              </MenuItem>
            ))}
          </Pop>
        ) : null}
        {voice.button}
        <button
          type="button"
          className="hb-send"
          disabled={!ready || voice.closing}
          aria-label={voice.closing ? t('voice.sending') : t('hablar.send')}
          data-closing={voice.closing || undefined}
          onClick={submit}
        >
          <span className="lb">
            {voice.closing ? t('voice.sending') : busy ? t('hablar.sending') : t('hablar.send')}
          </span>
          <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h13M13 6l6 6-6 6" />
          </svg>
        </button>
      </div>
      {voice.box}
      {error !== null ? (
        <p ref={failure} className="hb-err" role="alert">
          {t('hablar.failed', { message: error })}
        </p>
      ) : offline ? (
        // The phone says it in the field's own words and the line over the page: a note under it
        // would be a third «sin conexión».
        app.phone ? null : (
          <p className="hb-note hb-note-off" role="status">
            {t('hablar.offline')}
          </p>
        )
      ) : !canWrite ? (
        <p className="hb-note" role="status">
          {t('hablar.readOnly')}
        </p>
      ) : dictating && dictation ? (
        <p className="hb-note" role="status">
          {t(`hablar.dictate.${dictation}`)}
        </p>
      ) : null}
    </fieldset>
  );
}
