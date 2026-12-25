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
import { alreadyIn, postAssistantStop, postMessage, Unheard } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { attemptKey, dropAttempt } from '../../attempts.ts';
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
import { keptKey, lostWords, readFiles, sentFiles, useKeptFiles } from '../../kept-files.ts';
import { Icon } from '../../kit/index.ts';
import { overButton } from '../../kit/pop/anchors.ts';
import { MenuItem, MenuNote, MenuRule } from '../../kit/pop/Menu.tsx';
import { Pop } from '../../kit/pop/Pop.tsx';
import { cleared, toast } from '../../kit/pop/toast.tsx';
import { assistantUnknown } from '../../listening.ts';
import { useLiveHead } from '../../live.ts';
import { useAboveKeyboard } from '../../phone/above-keyboard.ts';
import { unreachable } from '../../remote.ts';
import { endsWithHash, noteWords } from '../../topics.ts';
import { useDictation } from '../../voice/Dictation.tsx';
import { boxKey, moveWords } from '../../voice/kept.ts';
import { draftStore, keepDraft, readDraft, talkDraftKeyOf } from '../detail/note-draft.ts';
import {
  BoxButtons,
  BoxIcon,
  type BoxMenu,
  BoxMenus,
  LinkFailureStrip,
  modelWords,
  offered,
  permissionWords,
  useChoice,
} from './LinkBox.tsx';
import {
  type About,
  cutOff,
  dropOwed,
  giveBack,
  heldElsewhere,
  joinWords,
  landed,
  moveSends,
  onItsWay,
  owedFor,
  refused,
  sendOff,
  useOutbox,
} from './outbox.ts';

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
// Two presses closer than this are one double press.
const DOUBLE_MS = 600;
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

// The most a menu of the box is wide (px): its rows are a few words, those of the phone a finger's.
const MENU_WIDTH = { desk: 264, phone: 320 };

// The place's box, for the key of its send (attempts.ts).
const sendBox = (place: string) => (place === '' ? 'talk' : `talk.${place}`);

// What a send is said about, to tell it from the same words said of something else.
const aboutSig = ({ context, topic, cites }: About) =>
  JSON.stringify([context, topic ?? null, cites ?? null]);

// One message to post: a box's words and files, about what, under which key.
type Part = {
  key: string;
  words: string;
  drafts: FileDraft[];
  about: About;
  after: number | undefined;
};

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
  waiting = false,
  newest,
  onSending,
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
  // A message of the person's still has no answer.
  waiting?: boolean;
  // The newest message the page has: what is sent now comes after it. None while it is not read.
  newest?: number | undefined;
  // Said as a send goes: its message stands in the thread from now on (outbox.ts).
  onSending?: () => void;
}) {
  const app = useApp();
  // Where Otea holds the assistant, the box also sets it and stops it.
  // With the PC out of reach what is kept of the connection is only what it was: nothing is said.
  const held = app.assistantLink?.mode === 'direct' && !assistantUnknown(app);
  const { link, set } = useChoice(held ? app.assistantLink : undefined);
  const live = useLiveHead();
  const [control, setControl] = useState<BoxMenu | null>(null);
  // Another Otea holds it: nothing of the connection is changed from here, and it is no failure.
  const elsewhere = link?.elsewhere === true;
  const cut = link?.state === 'failed' && !elsewhere;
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
  // The sends of this project under way or ended (outbox.ts). Their files stay in the box, and so
  // on the device, out of sight until they end; so do those another page is sending.
  const outbox = useOutbox();
  const mine = outbox.filter((each) => each.project === project);
  const gone = new Set([
    ...mine.flatMap((each) => (each.state === 'failed' ? [] : each.files)),
    ...heldElsewhere(project),
  ]);
  const drafts = (byPlace[place] ?? []).filter(({ key }) => !gone.has(key));
  const setDrafts = (change: (was: FileDraft[]) => FileDraft[]) =>
    setByPlace((was) => ({ ...was, [place]: change(was[place] ?? []) }));
  // Kept on the device beside the words, until they are sent or taken off.
  const lost = useKeptFiles({
    project: app.project?.id,
    surface: 'talk',
    boxes: byPlace,
    place,
    change: (at, to) => setByPlace((was) => ({ ...was, [at]: to(was[at] ?? []) })),
    // Those out of sight take no room from what is attached meanwhile.
    max: MAX_FILES + gone.size,
  });
  // Sending and its failure belong to the place that sent: a failure in one topic is no error in
  // another, and it says itself when its place opens again, with its words back there.
  const [errorBy, setErrorBy] = useState<Record<string, string | null>>({});
  const busy = mine.some((each) => each.place === place && each.state === 'sending');
  const error = errorBy[place] ?? null;
  const setError = (message: string | null) => setErrorBy((was) => ({ ...was, [place]: message }));
  // A send that did not go gives its words back to its box, before anything written meanwhile.
  useLayoutEffect(() => {
    const failed = outbox.filter(
      (each) => each.project === project && each.place === place && each.state === 'failed',
    );
    const last = failed.at(-1);
    if (!last) return;
    // In the order they were sent.
    setText((now) => joinWords(...failed.map(({ words }) => words), now));
    setErrorBy((was) => ({ ...was, [place]: last.error ?? '' }));
    giveBack(failed);
  }, [outbox, project, place]);
  // The words of a send that a reload cut off, or a page that is gone, come back too.
  const [, setLooked] = useState(0);
  useEffect(() => {
    if (project === '') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const take = () => {
      const { words, again } = cutOff(project, place);
      if (words.length > 0) setText((now) => joinWords(...words, now));
      if (again === undefined) return;
      timer = setTimeout(() => {
        take();
        // Its files show again too.
        setLooked((times) => times + 1);
      }, again);
    };
    take();
    return () => clearTimeout(timer);
  }, [project, place]);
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
      // Both boxes hold something else now.
      dropAttempt(nowAt.current.project, sendBox(from));
      dropAttempt(nowAt.current.project, sendBox(to));
      const { project } = nowAt.current;
      // What is on its way from there comes back here if it does not go.
      moveSends(project, from, to);
      // And what is kept of it on the device and was not on the page: its box not opened since a
      // reload, or files waiting for room.
      if (project === '') return;
      void readFiles(project, 'talk', from).then((kept) =>
        setByPlace((was) => {
          const here = new Set((was[to] ?? []).map(({ key }) => key));
          const more = kept.filter(({ key }) => !here.has(key));
          return more.length > 0 ? { ...was, [to]: [...(was[to] ?? []), ...more] } : was;
        }),
      );
    };
    return () => {
      carry.current = null;
    };
  }, [carry]);
  // What the person changes is another send, under a key of its own.
  const edited = () => dropAttempt(app.project?.id, sendBox(place));
  // How to dictate, told where the computer has its own dictation and only over an empty box: once
  // there are words it would be in their way.
  const dictation = app.phone ? null : dictationOf(navigator.platform, navigator.maxTouchPoints);
  const [dictating, setDictating] = useState(false);
  if (dictating && text !== '') setDictating(false);
  const offline = app.sync.offline;
  const inOpenTopic = topic !== undefined && onUntag === undefined;
  const canWrite = app.session.canWrite;
  // On a phone's page (room.css) the box has one button, the «+», and what else it offers is behind
  // it. In an open topic there is nothing but the clip to offer, so the clip itself stands. Where
  // Otea holds the assistant the box has its own row, and the «+» is there on the desk too.
  const room = useRoom();
  const folded =
    (app.phone && room && !compact && !inOpenTopic) ||
    (link !== undefined && (app.phone || !inOpenTopic));
  const opened = menu && folded;
  // On the desk the box's own row holds the settings, the «+», the mic and the send.
  const rowed = link !== undefined && !app.phone;
  // Otea's own dictation. Each place of the conversation is a box of its own: what was heard in
  // one stays with it, also when another topic or view is open by then.
  const voice = useDictation({
    field,
    box: `talk:${place}`,
    disabled: !canWrite,
    onText: (next) => {
      edited();
      setText(next);
    },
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
  const sentAt = useRef(Number.NEGATIVE_INFINITY);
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
    edited();
    // The room is that of what is in sight.
    setDrafts((was) => [
      ...was.filter(({ key }) => gone.has(key)),
      ...withFiles(
        was.filter(({ key }) => !gone.has(key)),
        files,
        'single',
        keptKey,
      ),
    ]);
  };
  const mark = (key: string, marking: Marking) => {
    edited();
    setDrafts((was) => was.map((each) => (each.key === key ? { ...each, marking } : each)));
  };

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
    const sentProject = app.project?.id;
    const sentPlace = place;
    const about: About = { context: context ?? null, topic: topic?.id, cites: cite?.id };
    // The same send is the same words and files about the same thing: said of another item or page
    // it is another one, and at worst it is seen twice, never taken for one that already arrived.
    const fresh = (said: string, its: FileDraft[]): Part => {
      const sig = JSON.stringify([
        said,
        sendSignature(its),
        about.context,
        about.topic ?? null,
        about.cites ?? null,
      ]);
      const key = attemptKey(sentProject, sendBox(sentPlace), sig);
      return { key, words: said, drafts: its, about, after: newest };
    };
    const filesSig = (its: FileDraft[]) => JSON.stringify(sendSignature(its));
    const among = (keys: readonly string[]) => drafts.filter((each) => keys.includes(each.key));
    // One whose answer was not heard goes again as it was, under its key, so it is one message
    // whether it arrived or not; what was written or attached since goes after it, as another.
    const before = owedFor(
      project,
      sentPlace,
      words,
      drafts.map((each) => each.key),
      (keys) => filesSig(among(keys)),
    );
    const others = before ? drafts.filter((each) => !before.owed.files.includes(each.key)) : drafts;
    const more = before !== undefined && (before.rest !== '' || others.length > 0);
    let parts: Part[] | undefined;
    if (before && (more || aboutSig(before.owed.about) === aboutSig(about))) {
      const { owed } = before;
      const again: Part = {
        key: owed.key,
        words: owed.words.trim(),
        drafts: among(owed.files),
        about: owed.about,
        after: owed.after,
      };
      // What goes after it is never under its key, even if it reads the same.
      if (more) dropAttempt(sentProject, sendBox(sentPlace));
      parts = more ? [again, fresh(before.rest, others)] : [again];
    }
    dropOwed(project, sentPlace);
    parts ??= [fresh(words, drafts)];
    sentAt.current = performance.now();
    setError(null);
    // The message stands in the thread and the box is free for the next one as it is pressed; the
    // server's answer only takes its place, or gives everything back.
    for (const part of parts) {
      sendOff(
        {
          key: part.key,
          project,
          place: sentPlace,
          words: part.words,
          files: part.drafts.map((each) => each.key),
          after: part.after,
          message: onItsWay(part.key, {
            text: part.words,
            files: part.drafts.map(({ file }) => file),
            at: new Date(Date.now() + (app.skew ?? 0)).toISOString(),
            ...part.about,
          }),
        },
        { sig: filesSig(part.drafts), about: part.about },
      );
    }
    setText('');
    setMenu(false);
    onSending?.();
    // On the desk the next message is typed at once. On a touch device the keyboard that stayed up
    // covered the nav and the composer: it goes away, and a tap on the field brings it back.
    if (touch()) field.current?.blur();
    else field.current?.focus();
    void deliver(parts, sentProject, sentPlace);
  };

  const post = async ({ key, words, drafts, about }: Part) => {
    // A file that can no longer be read (moved, deleted, a photo the phone took back) makes the
    // browser refuse the whole send, which reads as the server being down: it is named instead
    // (D-2abb67).
    const name = await unreadableOf(drafts.map(({ file }) => file));
    if (name !== null) throw new Error(t('hablar.unreadable', { name }));
    // Marked pictures go drawn over, with their notes; the words go as typed.
    const marked = await withMarks(drafts);
    const { context, topic, cites } = about;
    try {
      const sent = await postMessage(
        {
          text: words,
          files: marked.files,
          marks: marked.marks,
          ...(context ? { context } : {}),
          ...(topic === undefined ? {} : { topic }),
          ...(cites === undefined ? {} : { cites }),
        },
        key,
      );
      // An answer cut off before its body is one not heard.
      if (!sent) throw new Unheard(unreachable());
      return sent;
    } catch (failure) {
      // These words and files arrived under this key already, the answer unheard.
      if (alreadyIn(failure)) return { noteCodes: [] };
      throw failure;
    }
  };

  // One after the other: what goes after does not arrive before.
  const deliver = async (parts: Part[], sentProject: string | undefined, sentPlace: string) => {
    for (const [index, part] of parts.entries()) {
      let sent: Awaited<ReturnType<typeof post>>;
      try {
        sent = await post(part);
      } catch (failure) {
        refused(
          parts.slice(index).map(({ key }) => ({
            key,
            // What never left cannot be there.
            unheard: key === part.key && failure instanceof Unheard,
          })),
          failure instanceof Error ? failure.message : String(failure),
        );
        return;
      }
      dropAttempt(sentProject, sendBox(sentPlace));
      // The message always goes in; what was left out of it (a topic or a quote that is gone, a
      // joined topic followed) is said, briefly, in Otea's own words.
      for (const note of sent.noteCodes ?? []) toast({ msg: noteWords(note) });
      // Only what was sent goes: files added while it was on its way stay, and are the next
      // send, under a key of their own.
      const sentKeys = new Set(part.drafts.map((each) => each.key));
      setDrafts((now) => now.filter((draft) => !sentKeys.has(draft.key)));
      sentFiles([...sentKeys]);
      landed(part.key, 'id' in sent ? sent : undefined);
      onSent({ topic: part.about.topic, cites: part.about.cites });
    }
  };

  const submit = voice.sends(send);
  // While it is on a turn and nothing is being written, the button stops it.
  const onTurn =
    link !== undefined && (link.state === 'working' || (live !== null && live.over === undefined));
  const stops = onTurn && words === '' && drafts.length === 0 && !voice.listening && !busy;
  const stop = () => {
    // The second press of a double one on Enviar lands here: it is no wish to stop.
    if (performance.now() - sentAt.current < DOUBLE_MS) return;
    const seen = live !== null && live.over === undefined ? live.id : undefined;
    postAssistantStop(seen).catch((failure: unknown) => {
      const message = failure instanceof Error ? failure.message : String(failure);
      toast({ msg: t('live.stop.failed', { message }), fail: 'stop' });
    });
  };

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
    edited();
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

  // What stands beside the field, or in the box's own row under it.
  const controls = (
    <>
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
        // The box's one button. What else it offers comes out over the box in a menu, and the tap
        // that picks a row is the tap that acts (the file picker too).
        <button
          ref={plus}
          type="button"
          // in the desk's row it is a button like the others; alone on a phone it is the sheet's
          className={rowed ? 'bx-plus' : 'hb-plus'}
          aria-haspopup="menu"
          aria-expanded={opened}
          aria-label={t(link ? 'live.add' : 'hablar.suggestions')}
          disabled={!canWrite}
          // The field keeps the focus a tap would take, so a keyboard that is up stays up.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!opened) setTyping(document.documentElement.dataset.talkKeys !== undefined);
            setControl(null);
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
          edge="stem"
          place={overButton(
            plus.current,
            box.current,
            app.phone ? MENU_WIDTH.phone : MENU_WIDTH.desk,
          )}
          role="menu"
          label={t(link ? 'live.add' : 'hablar.suggestions')}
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
          {inOpenTopic ? null : (
            <MenuItem className="hb-mi" disabled={!canWrite} onMouseDown={holdField} onPick={jot}>
              <Icon name="note" />
              {t('nav.jot')}
            </MenuItem>
          )}
          {link && app.phone ? (
            <>
              <MenuRule />
              {link.models?.length ? (
                <MenuItem
                  className="hb-mi"
                  disabled={!canWrite || elsewhere}
                  aria-haspopup="dialog"
                  onPick={() => {
                    if (plus.current) setControl({ kind: 'model', anchor: plus.current });
                  }}
                >
                  <BoxIcon name="chip" />
                  {Object.values(modelWords(link)).filter(Boolean).join(' · ')}
                </MenuItem>
              ) : null}
              {offered(link, app.session.canConfigure).length ? (
                <MenuItem
                  className="hb-mi"
                  disabled={!canWrite || elsewhere}
                  aria-haspopup="menu"
                  onPick={() => {
                    if (plus.current) setControl({ kind: 'permission', anchor: plus.current });
                  }}
                >
                  <BoxIcon name={link.permission ?? 'auto'} />
                  {permissionWords(link.permission)}
                  {link.later ? <span className="bx-later">{t('live.perm.later')}</span> : null}
                </MenuItem>
              ) : null}
              {link.permissions?.length === 0 ? <MenuNote>{t('live.perm.own')}</MenuNote> : null}
            </>
          ) : null}
          {inOpenTopic ? null : (
            <>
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
            </>
          )}
        </Pop>
      ) : null}
      {voice.button}
      {stops ? (
        <button
          type="button"
          className="hb-send bx-stop"
          aria-label={t('live.stop')}
          disabled={!canWrite || offline || elsewhere}
          onClick={stop}
        >
          <span className="lb">{t('live.stop')}</span>
          <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="7" y="7" width="10" height="10" rx="2" />
          </svg>
        </button>
      ) : (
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
      )}
    </>
  );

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
      data-link={link ? (app.phone ? 'phone' : 'desk') : undefined}
      data-cut={cut || undefined}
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
      {cut && link ? <LinkFailureStrip link={link} waiting={waiting} /> : null}
      {elsewhere ? (
        <p className="bx-else" role="status">
          {t('live.elsewhere')}
        </p>
      ) : null}
      {/* In an open topic the box writes in it: the general suggestions are not of it. */}
      {folded || link ? null : (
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
            const why = lost(key);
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
                    {why ? ` · ${lostWords(why)}` : null}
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
                    edited();
                    if (text === '' && drafts.length === 1) dropOwed(project, place);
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
            edited();
            // A box emptied by hand has let go of what was given back to it.
            if (next === '' && drafts.length === 0) dropOwed(project, place);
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
        {rowed ? null : controls}
      </div>
      {rowed && link ? (
        <div className="bx-row">
          <BoxButtons
            link={link}
            menu={control}
            disabled={!canWrite || elsewhere}
            onMenu={setControl}
          />
          <span className="bx-sp" />
          {controls}
        </div>
      ) : null}
      {link ? (
        <BoxMenus
          link={link}
          menu={elsewhere ? null : control}
          place={overButton(control?.anchor ?? null, box.current, MENU_WIDTH.phone)}
          onSet={set}
          onClose={() => setControl(null)}
        />
      ) : null}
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
      ) : !canWrite && app.session.reading !== true ? (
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
