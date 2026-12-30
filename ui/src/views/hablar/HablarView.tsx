import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { rankLookup } from '../../activity.ts';
import type { RuleList } from '../../api.ts';
import {
  type AssistantAnswer,
  answerAssistantQuestion,
  correctTurn,
  joinTopic,
  moveTurnTo,
  renameTopic,
  unanswerAssistantQuestion,
  undoTopicAct,
} from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { calledAssistant } from '../../assistant/called.ts';
import { connectIntent, useConnectWanted } from '../../assistant/connect-intent.ts';
import { NOTHING_WAITING } from '../../assistant-waiting.ts';
import { ConnectSteps } from '../../components/ConnectSteps.tsx';
import { usePaperworkNote } from '../../components/PaperworkFirstNote.tsx';
import { usePhoneNote } from '../../components/PhoneNote.tsx';
import { useQuotaLow } from '../../components/Quota.tsx';
import { UpdateReady } from '../../components/UpdateReady.tsx';
import {
  assistantWorks,
  awayOf,
  type Message,
  type MessageContext,
  type MessageKind,
  rowsOf,
  type Turn,
  turnAt,
  turnsOf,
} from '../../conversation.ts';
import { formatTime } from '../../format.ts';
import { useRoom } from '../../hooks.ts';
import { t } from '../../i18n/i18n.ts';
import { toast } from '../../kit/index.ts';
import { Resizer } from '../../kit/Resizer.tsx';
import { sideBounds } from '../../kit/resize.ts';
import { assistantUnknown } from '../../listening.ts';
import { useLiveHead, useLiveLeft } from '../../live.ts';
import { F, lerp } from '../../motion/curves.ts';
import { drive } from '../../motion/drive.ts';
import { reduced } from '../../motion/reduced.ts';
import { AssistantOrb } from '../../orb/AssistantOrb.tsx';
import {
  bandejaAsking,
  entryRoute,
  type PendingEntry,
  permitsAsked,
  rowKeyOf,
} from '../../pending.ts';
import { useFoldOnRead } from '../../phone/fold.ts';
import { useProgress } from '../../progress.ts';
import { useReportNote } from '../../report/news.tsx';
import { DotBar } from '../../scrollbar/DotBar.tsx';
import { hablarHash, type RulesAt, rulesAt } from '../../selection.ts';
import { useMedia } from '../../shell/use-media.ts';
import {
  type Cited,
  citedOf,
  dayWord,
  TOPIC_PAGE,
  type TopicTools,
  TopicToolsContext,
  useCitedMessages,
  useTopicPage,
  useTopics,
} from '../../topics.ts';
import type { Item } from '../../types.ts';
import { RulesPanel } from '../rules/RulesPanel.tsx';
import { AssistantMark } from './AssistantMark.tsx';
import { ConnectStrip } from './Away.tsx';
import { useBandeja } from './Bandeja.tsx';
import { Composer } from './Composer.tsx';
import { coverOf, NEAR_BOTTOM, watchFoot } from './foot-watch.ts';
import { forgetSend, heardOf, isUnsent, useOutbox, withLeft, withOutgoing } from './outbox.ts';
import { SidesSwitch } from './SidesSwitch.tsx';
import { StatusLine } from './StatusLine.tsx';
import { type Shelf, storedShelf, storeShelf, tabKeys } from './shelf.ts';
import { TeEspera } from './TeEspera.tsx';
import { NotesLine, Temas } from './Temas.tsx';
import { TopicHead } from './TopicHead.tsx';
import { type Picked, type PickKind, TopicPicker } from './TopicPicker.tsx';
import { Turns } from './Turns.tsx';
import type { TopLayer } from './top-layer.ts';
import { useConversation } from './use-conversation.ts';
import { useSides } from './use-sides.ts';

// Hablar (#/hablar): the conversation with the project's assistant on the two lanes, its composer
// below, «Lo que salió» beside it (a column from 1240 px, a tab before that), and a line when the
// assistant is away. The person writes here; the assistant answers from its own session.

// How long a topic's read that failed in passing waits before it is tried again.
const RETRY_MS = 4000;

// Until when a box is settling to a place: what the page does about its height waits for it.
const settling = new WeakMap<HTMLElement, number>();

// The scroll running on a box, so a place put at once (a topic closing) is not run over by it.
const running = new WeakMap<HTMLElement, { cancel(): void }>();

// Puts a box at a place at once (the page's own move).
function putBox(box: HTMLElement, top: number) {
  running.get(box)?.cancel();
  box.scrollTop = top;
}

// Where the foot of the conversation is as the person should find it: its very end, unless what
// stands at the foot (the newest turn, or the questions waiting) is taller than the box, as on a
// phone on its side. Then its top shows, and the rest is a scroll away: a card cut at the top, with
// its first line gone, reads as broken.
//
// The questions waiting stand at the very end, and they never hold the view: when they are taller
// than the box, the foot is the newest message above them (a message sent, then the reply, are what
// the person looks for) with the card's first lines peeking in under it. A question is reached by
// «Te toca ahora» or by scrolling.
const PEEK = 40;
const ASKS = new Set(['asks', 'note-asks']);

export { coverOf };

// Where the box scrolls to so that `el` starts a little under what covers the box's top.
export function placeOf(box: HTMLElement, el: HTMLElement): number {
  const at = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  return Math.max(0, at - 16 - coverOf(box));
}

export function footOf(box: HTMLElement): number {
  const end = box.scrollHeight;
  const turns = [...box.querySelectorAll<HTMLElement>('.hb-lanes > .hb-turn')];
  const last = turns.at(-1);
  // What of the box can be read: under the block over it there is nothing to read. Height lent for a
  // while to the composer's edge (voice/strip.ts) does not change which foot the person finds.
  const seen = box.clientHeight + Number(box.dataset.lent ?? 0) - coverOf(box);
  if (!last || last.offsetHeight + 16 <= seen) return end;
  // Words being written, and the message they became, are followed at their end; a request for
  // permission is answered there.
  if (last.dataset.k === 'live' || last.dataset.watched !== undefined) return end;
  const topOf = (el: HTMLElement) =>
    el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  const newest = ASKS.has(last.dataset.k ?? '')
    ? turns.findLast((turn) => !ASKS.has(turn.dataset.k ?? ''))
    : last;
  if (!newest) return Math.min(end, placeOf(box, last));
  if (newest.offsetHeight + 16 > seen) return Math.min(end, placeOf(box, newest));
  const bottom = topOf(newest) + newest.offsetHeight;
  return Math.max(0, Math.min(end, bottom + PEEK - box.clientHeight));
}

// Scrolls a box to a place the way the app moves things: it settles, never jumps. The foot is
// followed as it moves: the page can grow under the newest message while it settles.
function scrollBox(box: HTMLElement, top: number | 'foot') {
  const from = box.scrollTop;
  const place = () => Math.max(0, top === 'foot' ? footOf(box) : top);
  const to = place();
  if (reduced() || Math.abs(to - from) < 8) {
    putBox(box, to);
    return;
  }
  const duration = Math.min(900, 360 + 36 * Math.sqrt(Math.abs(to - from)));
  settling.set(box, performance.now() + duration + 60);
  running.get(box)?.cancel();
  running.set(
    box,
    drive(duration, (k) => {
      box.scrollTop = lerp(from, place(), F.settle(k));
    }),
  );
}

// The project has no assistant: the three steps that bring one, as the line over the conversation
// says them when it goes away (components/ConnectSteps.tsx). It stays in sight above the conversation,
// whatever has been written, since nothing answers until there is one.
function NoAssistant({
  writes,
  again,
  armed,
  onCopied,
}: {
  writes: boolean;
  // It had one that spoke here: «not yet» would be false.
  again: boolean;
  armed: boolean;
  onCopied: () => void;
}) {
  // «Conectar asistente» led here: the steps already stand open, so the intent is spent.
  const wanted = useConnectWanted();
  useEffect(() => {
    if (wanted) connectIntent.take();
  }, [wanted]);
  return (
    <div className="hb-nosec" data-enter="fade" data-guide="start">
      <div className="hb-nohead">
        <AssistantMark />
        <h2 className="hb-h">{t(again ? 'hablar.none.again' : 'hablar.none.title')}</h2>
      </div>
      <ConnectSteps mode="first" armed={armed} onCopied={onCopied} />
      {writes ? <p className="hb-after">{t('hablar.none.after')}</p> : null}
    </div>
  );
}

export function HablarView({
  turn,
  bandeja,
  topic,
  rules,
  compact = false,
  context = null,
  chip = null,
}: {
  turn?: number | undefined;
  // A topic open in the place of the conversation (#/hablar/t12): its messages only.
  topic?: string | undefined;
  // A Bandeja note to open at (B-3): the column or the tab shows, and the note lights.
  bandeja?: string | undefined;
  // The «Reglas» tab, asked by the address (#/hablar/rules): a list, and a rule to light.
  rules?: RulesAt | undefined;
  // In the slide-over beside another view: the conversation and its box only (the panel has its own
  // head, and «Historial» is a click away in Hablar), and what the person is looking at goes with
  // what they write.
  compact?: boolean;
  context?: MessageContext | null;
  chip?: ReactNode;
}) {
  const app = useApp();
  const convo = useConversation();
  const notes = useBandeja();
  const rulesKey = compact || !rules ? undefined : `${rules.list ?? ''}/${rules.rule ?? ''}`;
  const [tab, setTab] = useState<'chat' | 'out'>(
    bandeja === undefined && rulesKey === undefined ? 'chat' : 'out',
  );
  const [shelf, setShelf] = useState<Shelf>(() =>
    rulesKey === undefined ? storedShelf() : 'rules',
  );
  const [ruleList, setRuleList] = useState<RuleList>(rules?.list ?? 'project');
  // An address that asks for the rules shows them; leaving it by Back returns to the conversation.
  // A tab pressed over such an address only drops it, and stays where the press went.
  const hadRules = useRef(rulesKey !== undefined);
  const pressed = useRef(false);
  const askedList = rules?.list;
  useLayoutEffect(() => {
    if (rulesKey !== undefined) {
      setShelf('rules');
      setTab('out');
      if (askedList) setRuleList(askedList);
    } else if (hadRules.current && !pressed.current) {
      // The side panel stays on what is open in it: only a press changes that.
      setTab('chat');
    }
    hadRules.current = rulesKey !== undefined;
    pressed.current = false;
  }, [rulesKey, askedList]);
  const readdress = (at?: RulesAt) => {
    // The address already says it: no change would follow to take the press back.
    if (rulesKey === undefined) return;
    if (at && rulesKey === `${at.list ?? ''}/${at.rule ?? ''}`) return;
    pressed.current = true;
    window.location.replace(
      hablarHash({
        ...(turn === undefined ? {} : { turn }),
        ...(bandeja === undefined ? {} : { bandeja }),
        ...(topic === undefined ? {} : { topic }),
        ...(at ? { rules: at } : {}),
      }),
    );
  };
  const chooseTab = (to: 'chat' | Shelf) => {
    setTab(to === 'chat' ? 'chat' : 'out');
    if (to !== 'chat') {
      setShelf(to);
      storeShelf(to);
    }
    readdress();
  };
  const moveTo = (ref: string) => readdress(rulesAt(ref));
  const chooseList = (list: RuleList) => {
    setRuleList(list);
    readdress({ list });
  };
  // Where a question is answered: at the foot of the conversation, whenever it shows (always from
  // 1240 px, on the phone's Conversación tab). The list of what came out then only says where each
  // question stands; with the conversation hidden (the phone's other tab) the list holds the form.
  // A question never has two forms.
  const wide = useMedia('(min-width: 1240px)');
  const threadShows = wide || tab === 'chat';
  // The notes a refiner asked you about: their questions stand at the foot of the thread.
  const noteAsks = useMemo(
    () => (threadShows ? (notes.entries ?? []).filter(({ state }) => state === 'asking') : []),
    [notes.entries, threadShows],
  );
  const [litAsk, setLitAsk] = useState<string | undefined>();
  const [litNote, setLitNote] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<number | undefined>();
  const [target, setTarget] = useState<{ root: number; n: number } | undefined>();
  const scroller = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLElement>(null);
  const side = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  // One note at a time over the thread, so the conversation keeps its height: the project's first
  // note before the phone's, since it says what Otea does with what you approve (the on-screen guide
  // already waits for it) and the phone keeps its way in on the rail. What waits behind is not shown,
  // so nothing counts it as seen. A topic open, or the narrow panel, shows neither.
  const notable = topic === undefined && !compact;
  const firstNote = usePaperworkNote(notable);
  const phoneNote = usePhoneNote();
  const reportNote = useReportNote();
  const later = reportNote ?? phoneNote;
  const note = notable && firstNote !== undefined ? (firstNote ?? later) : null;
  // While the first is being read the phone's already says that one of the two comes, so what waits
  // for you starts folded and never opens for an instant.
  const noted = notable && Boolean(firstNote ?? later);
  // A short phone page: the top is one block over the thread and folds while the thread is read.
  const room = useRoom();
  useFoldOnRead(tab === 'out' ? side : scroller, top, app.phone && room && !compact, tab);
  // The height of that block, for the thread's room under it (hablar.css reads `--hb-top-h`).
  useLayoutEffect(() => {
    const block = top.current;
    const host = root.current;
    if (!block || !host) return;
    const read = () => host.style.setProperty('--hb-top-h', `${block.offsetHeight}px`);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(read);
    watch.observe(block);
    return () => watch.disconnect();
  }, []);
  const near = useRef(true);
  const takeovers = convo.status === 'ready' ? convo.takeovers : undefined;
  // The assistant as every screen shows it (app.assistant): read once, never again from here.
  const assistant = app.assistant ?? null;
  const items = useMemo(
    () => new Map<string, Item>(app.all.map((item) => [item.id, item])),
    [app.all],
  );

  // ---- topics: the list, the one open, what is being picked, cited and corrected ----
  // The topics as the server read them (src/app/topics.ts): names, counts, dates, where each stands.
  const [again, setAgain] = useState(0);
  // The turns with no topic a search lists: the first few, or all on ask.
  const [looseAll, setLooseAll] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new search lists the first few again
  useEffect(() => setLooseAll(false), [search]);
  const { all: topics, shown: listed, searching } = useTopics(search, again, looseAll);
  // A topic open in the place of the conversation: its latest messages, a page more on ask.
  const [limit, setLimit] = useState(TOPIC_PAGE);
  const opened = compact ? undefined : topic;
  // A message wanted in the open topic (a search hit, a quote), and how far back one read must reach
  // to hold it: asked once, never page by page.
  const [want, setWant] = useState<number | undefined>();
  const [reach, setReach] = useState<number | undefined>();
  const page = useTopicPage(opened, limit, again, reach);
  const inTopic = opened !== undefined;
  const topicRead = inTopic && page.status === 'ready' ? page.value : undefined;
  // The messages the thread draws: the whole conversation's, or only the open topic's, and the
  // person's own on their way (outbox.ts).
  const loaded = inTopic
    ? topicRead?.messages
    : convo.status === 'ready'
      ? convo.messages
      : undefined;
  const outbox = useOutbox();
  const project = app.project?.id ?? '';
  const left = useLiveLeft();
  const messages = useMemo(
    () =>
      loaded ? withLeft(withOutgoing(loaded, outbox, project, opened), left, opened) : undefined,
    [loaded, outbox, project, opened, left],
  );
  useEffect(() => {
    if (loaded) heardOf(new Set(loaded.map(({ id }) => id)));
  }, [loaded]);
  // The states' order, which tells a send-back with comments only from an approval.
  const rankOf = useMemo(() => rankLookup(app.all, app.collections), [app.all, app.collections]);
  const turns = useMemo(
    () => turnsOf(messages ?? [], app.feed, rankOf),
    [messages, app.feed, rankOf],
  );
  // Otea holds the assistant.
  const direct = app.assistantLink?.mode === 'direct';
  const rows = useMemo(() => rowsOf(messages ?? [], turns, direct), [messages, turns, direct]);
  // The newest message the conversation is known to hold.
  const newest = Math.max(
    0,
    ...(convo.status === 'ready' ? convo.messages : []).map(({ id }) => id),
    ...outbox.flatMap((each) => (each.project === project && each.id ? [each.id] : [])),
  );
  // What the assistant works on is judged over the whole conversation, whatever page is open; a topic
  // shows it only when the message it works on stands in that topic, so it never says what is false.
  const whole = convo.status === 'ready' ? convo.messages : undefined;
  const wholeTurns = useMemo(
    () => turnsOf(whole ?? [], app.feed, rankOf),
    [whole, app.feed, rankOf],
  );
  // With the PC out of reach there is only a copy of what the assistant was doing: no stretch is
  // judged from it.
  const unknown = assistantUnknown(app);
  const judged = useProgress(
    inTopic ? wholeTurns : turns,
    unknown ? null : assistant,
    app.feed,
    app.now,
    app.skew,
  );
  const progress = inTopic
    ? judged && turns.some((each) => each.root === judged.root)
      ? judged
      : undefined
    : judged;
  const namesOf = useMemo(
    () =>
      new Map(
        (topics.status === 'ready' ? topics.value.topics : []).map(({ id, name }) => [id, name]),
      ),
    [topics],
  );
  const holds = useMemo(
    () => new Set(topicRead?.topic.items.map(({ id }) => id) ?? []),
    [topicRead],
  );
  const quoted = useCitedMessages(messages ?? []);
  // What the next message cites, and the topic picked with «#» or «Retomar un tema».
  // The quote is the place's own (the main conversation, or each topic).
  const [citedBy, setCitedBy] = useState<Record<string, Cited>>({});
  const place = opened ?? '';
  const cited = citedBy[place];
  const setCited = (next: Cited | undefined, at = place) =>
    setCitedBy((was) => {
      const rest = { ...was };
      if (next === undefined) delete rest[at];
      else rest[at] = next;
      return rest;
    });
  const [tagged, setTagged] = useState<{ id: string; name: string } | undefined>();
  const [pick, setPick] = useState<
    { kind: PickKind; anchor: HTMLElement; message?: Message; above: boolean } | undefined
  >();
  // Where the whole conversation was when a topic opened, and what had the focus, so going back
  // puts both as they were.
  const carry = useRef<((from: string, to: string) => void) | null>(null);
  const savedTop = useRef<number | undefined>(undefined);
  // The head's own name has scrolled out of the page: the slim line then says it.
  const [titleOut, setTitleOut] = useState(false);
  const [headOut, setHeadOut] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  // Without the PC, what shows of the assistant is the last that was read, and it may say
  // «conectado» or «desconectado» for a PC nobody can reach: the offline line says it all, and the
  // assistant's state and its away strip wait for the next answer (`unknown`).
  // Otea holds the assistant: its state is the connection's, and nobody has to bring it.
  const link = app.assistantLink?.mode === 'direct' ? app.assistantLink : undefined;
  const live = useLiveHead();
  // A request for permission stops its turn: the header says so instead of that it works.
  const permits = permitsAsked(app.pending);
  const held =
    link === undefined || unknown
      ? undefined
      : link.state === 'failed'
        ? 'offline'
        : link.state === 'starting'
          ? 'starting'
          : permits > 0
            ? 'permission'
            : link.state === 'working' || (live !== null && live.over === undefined)
              ? 'working'
              : 'connected';
  // On the phone, which has no line of the plan in sight, a plan about to run out takes the place of
  // «is connected».
  const planLow = useQuotaLow();
  const heldName = calledAssistant(app)?.name ?? link?.harnessName ?? '';
  // What it writes or asks before anything was said stands on the page like any other turn.
  const begins = link !== undefined && (live !== null || (link.asks?.length ?? 0) > 0);
  const away = unknown || link ? null : awayOf(assistant);
  // The person copied the text to bring the assistant: the connection piece stays up until the state
  // says it is connected (and they say «Listo»).
  const [armed, setArmed] = useState(false);
  // What is open over the conversation's head: the connection's steps or the list of what waits, never
  // both (top-layer.ts).
  const [layer, setLayer] = useState<TopLayer>(null);

  // A link to a Bandeja note (a notice): the tab that holds it shows, the note scrolls into view and
  // lights for a moment, once its entries are read.
  const noteAsked = useRef<string | undefined>(undefined);
  const notesReady = notes.entries !== undefined;
  // With the conversation beside (from 1240 px) the question is answered at its foot, which is
  // there once the conversation is read too: the link waits for both.
  const convoReady = convo.status === 'ready';
  const linkReady = notesReady && (!wide || convoReady);
  useEffect(() => {
    if (bandeja === undefined) noteAsked.current = undefined;
    if (!linkReady || bandeja === undefined || noteAsked.current === bandeja) return;
    noteAsked.current = bandeja;
    setTab('out');
    setShelf('topics');
    setLitNote(bandeja);
    // The page goes to the question at the foot; else the note's row scrolls into view.
    const frame = requestAnimationFrame(() => {
      if (wide && toAskRef.current(bandeja)) return;
      document.getElementById(`bn-${bandeja}`)?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [bandeja, linkReady, wide]);
  // A light goes out a moment after it came on, whatever else the page did meanwhile.
  useEffect(() => {
    if (litNote === undefined) return;
    const timer = setTimeout(() => setLitNote(undefined), 2400);
    return () => clearTimeout(timer);
  }, [litNote]);
  useEffect(() => {
    if (litAsk === undefined) return;
    const timer = setTimeout(() => setLitAsk(undefined), 2400);
    return () => clearTimeout(timer);
  }, [litAsk]);

  // Goes to a turn: the conversation shows, scrolls there and the turn lights for a moment.
  const goTo = useCallback((root: number) => {
    setTab('chat');
    setTarget((was) => ({ root, n: (was?.n ?? 0) + 1 }));
  }, []);

  // Goes to the question at the foot of the conversation (an item's, or a note's), where it is
  // answered. False when it is not there (the conversation does not hold it): the caller opens the
  // item or the note instead.
  const toAsk = useCallback((ref: string): boolean => {
    const box = scroller.current;
    const el = document.getElementById(`hb-ask-${ref}`);
    if (!box || !el) return false;
    near.current = false;
    scrollBox(box, placeOf(box, el));
    setLitAsk(ref);
    return true;
  }, []);

  const toAskRef = useRef(toAsk);
  toAskRef.current = toAsk;

  // What «Te espera» points at: the question where it is answered, else the item, else the note.
  const jump = (entry: PendingEntry) => {
    if (entry.kind === 'assistant' && entry.turn !== undefined) return goTo(entry.turn);
    // A board nobody works is named by the board, which is no item: its page lists what waits.
    if (entry.kind === 'worker') return app.go(entryRoute(entry));
    // Otea's offer to do the paperwork is a setting of the project, answered there.
    if (entry.kind === 'proposal') return app.go({ view: 'settings' });
    // Its card stands at the foot of the conversation, with a topic open too.
    if (entry.kind === 'permission') {
      setTab('chat');
      if (toAsk(rowKeyOf(entry))) return;
      return app.go({ view: 'hablar' });
    }
    if (entry.kind === 'question' || entry.kind === 'note') {
      if (toAsk(entry.ref)) return;
    }
    if (/^B-\d+$/i.test(entry.ref)) return app.go({ view: 'hablar', bandeja: entry.ref });
    return app.openItem(entry.ref);
  };

  useLayoutEffect(() => {
    if (!target) return;
    const box = scroller.current;
    const el = box?.querySelector<HTMLElement>(`#hb-turn-${target.root}`);
    if (!box || !el) return;
    // Leaving the foot on purpose: the page does not pull the person back to it while it settles,
    // and once it has, where they stand says whether it follows the foot again.
    near.current = false;
    scrollBox(box, placeOf(box, el));
    setFound(target.root);
    const arrived = setTimeout(() => {
      near.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM;
    }, 1100);
    const timer = setTimeout(() => setFound(undefined), 2400);
    return () => {
      clearTimeout(arrived);
      clearTimeout(timer);
    };
  }, [target]);

  // A link that asks for a turn (an item's backlink) is followed once the turn is read: earlier
  // pages are read until it is there.
  const asked = useRef<number | undefined>(undefined);
  const wanted = turn;
  const ready = convo.status === 'ready';
  const earlier = convo.status === 'ready' && convo.earlier;
  const loadingEarlier = convo.status === 'ready' && convo.loadingEarlier;
  const earlierFailed = convo.status === 'ready' && convo.earlierFailed;
  const loadEarlier = convo.status === 'ready' ? convo.loadEarlier : undefined;
  useEffect(() => {
    if (wanted === undefined) asked.current = undefined;
    if (!ready || wanted === undefined || asked.current === wanted) return;
    const at = turnAt(turns, { turn });
    if (at) {
      asked.current = wanted;
      goTo(at.root);
      // The link has done its work: the address is the conversation's again, so the page follows
      // its foot as before.
      app.go({ view: 'hablar' });
    } else if (earlier && !loadingEarlier && !earlierFailed) loadEarlier?.();
    else if (!earlier || earlierFailed) {
      // Nothing more to read, or a page that did not come: it is not asked for again on its own
      // (the button beside the conversation asks for it).
      asked.current = wanted;
      app.go({ view: 'hablar' });
    }
  }, [
    ready,
    wanted,
    turns,
    turn,
    earlier,
    loadingEarlier,
    earlierFailed,
    loadEarlier,
    goTo,
    app.go,
  ]);

  // The newest message stays in sight as it arrives, unless the person scrolled up to read.
  const last = messages?.at(-1)?.id;
  const lastSeen = useRef<number | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a message arrives or the assistant starts thinking
  useLayoutEffect(() => {
    const box = scroller.current;
    // The first read of the conversation is placed at its foot at once (the lanes draw there).
    const first = lastSeen.current === undefined;
    lastSeen.current = last;
    if (!box || first || !near.current || wanted !== undefined) return;
    // Coming back from a topic the whole conversation is put where it was (below): the foot's own
    // animation must not run over it.
    if (opened === undefined && savedTop.current !== undefined) return;
    scrollBox(box, 'foot');
  }, [last, progress?.root]);

  // Whether the person is at the foot, read from their own scrolling only (foot-watch.ts): the page
  // growing or shrinking under them (a picture loads, a fold opens, a card is put away) moves the
  // scroll too, and says nothing about where they are.
  useEffect(() => {
    const box = scroller.current;
    return box ? watchFoot(box, near) : undefined;
  }, []);

  // The page grows under the newest message as it settles (a picture, a font, a fold): while the
  // person is at the foot, the foot stays in sight.
  const flow = useRef<HTMLDivElement>(null);
  // The lanes together or apart: the device's choice, and the move from one to the other (the side
  // panel takes it too).
  const history = convo.status === 'ready' ? convo.messages.length > 0 : undefined;
  const look = useSides({ hb: root, main: column, chat: scroller, flow, history });
  // biome-ignore lint/correctness/useExhaustiveDependencies: observes again once the page is there (ready)
  useEffect(() => {
    const box = scroller.current;
    const inner = flow.current;
    if (!box || !inner || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      // The lanes moving across hold the thread where the move puts it.
      if (box.dataset.sidesRun !== undefined) return;
      if (!near.current || wanted !== undefined) return;
      if (performance.now() < (settling.get(box) ?? 0)) return;
      putBox(box, footOf(box));
    });
    // Its whole box: a toast's room at the foot is the thread's padding, which the content box
    // does not see.
    observer.observe(inner, { box: 'border-box' });
    // The box itself too: the composer growing under it takes room from the foot.
    observer.observe(box);
    // A topic's head scrolls with the messages: its items filling in grow the page as well.
    const head = box.querySelector('.tm-head');
    if (head) observer.observe(head);
    return () => observer.disconnect();
  }, [wanted, ready, topicRead?.topic.id]);

  const onKind = (each: Turn, kind: MessageKind, quiet = false) => {
    if (convo.status !== 'ready') return;
    const was = each.kind;
    convo.corrected(each.root, kind);
    correctTurn(each.root, kind).then(
      () => {
        reloadAll();
        // What the tap did, and the way back: the assistant is woken by it.
        if (!quiet) {
          toast({
            msg: t('hablar.kind.done', { kind: t(`hablar.kind.${kind}`) }),
            ...(was === null ? {} : { undo: () => onKind(each, was, true) }),
          });
        }
      },
      (error: unknown) => {
        convo.uncorrected(each.root);
        toast({
          msg: t('hablar.kind.failed', {
            message: error instanceof Error ? error.message : String(error),
          }),
          fail: 'kind',
        });
      },
    );
  };

  // A tap on a question of the assistant's goes back to it as your own message; the page reads the
  // conversation again so what you chose is in the thread at once.
  const onAnswer = (message: Message, given: AssistantAnswer) =>
    answerAssistantQuestion(message.id, given).then(() => {
      near.current = true;
      reloadAll();
    });
  // Deshacer: the answer goes, and the question asks again.
  const onRetract = (message: Message) =>
    unanswerAssistantQuestion(message.id).then(() => {
      reloadAll();
    });

  // ---- topics: opening one, going back, the corrections and their notices ----
  const reloadAll = useCallback(() => {
    setAgain((n) => n + 1);
    if (convo.status === 'ready') convo.reload();
  }, [convo]);
  // The answer being written never stands before the message it answers: one not read yet (sent from
  // the phone, or another tab) is read at once, and the row is drawn once a read begun since has
  // answered, whatever it holds.
  const sought = useRef<{ turn: string; asked: number }>(undefined);
  const behind =
    convo.status === 'ready' && live !== null && live.answers.some((id) => id > newest)
      ? live.id
      : undefined;
  if (convo.status === 'ready' && behind !== undefined && sought.current?.turn !== behind)
    sought.current = { turn: behind, asked: convo.asked() };
  const unread =
    convo.status === 'ready' && behind !== undefined && convo.read <= (sought.current?.asked ?? 0)
      ? behind
      : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each turn that waits
  useEffect(() => {
    if (unread !== undefined) reloadAll();
  }, [unread]);
  // The record of an answer that just ended is read at once: waiting for the next look would leave
  // the written words standing where the record goes.
  const recorded = live?.over?.message ?? undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each answer recorded
  useEffect(() => {
    if (recorded !== undefined && !messages?.some(({ id }) => id === recorded)) reloadAll();
  }, [recorded]);
  // One the server has under its key, without saying which: a read begun since says what there is,
  // and what none holds is not drawn any more.
  const checking = useRef(new Map<string, number>());
  useEffect(() => {
    if (convo.status !== 'ready') return;
    for (const each of outbox) {
      if (each.state !== 'arrived' || each.project !== project) continue;
      const asked = checking.current.get(each.key);
      if (asked === undefined) {
        checking.current.set(each.key, convo.asked());
        reloadAll();
      } else if (
        convo.read > asked &&
        messages?.some(({ rowKey, id }) => rowKey === each.key && isUnsent(id))
      )
        forgetSend(each.key);
    }
  }, [outbox, convo, project, messages, reloadAll]);
  const openTopic = useCallback(
    (id: string, at?: number) => {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!inTopic) savedTop.current = scroller.current?.scrollTop;
      setTab('chat');
      setLimit(TOPIC_PAGE);
      near.current = at === undefined;
      setWant(at);
      setReach(at);
      app.go({ view: 'hablar', topic: id });
    },
    [app.go, inTopic],
  );
  const back = useCallback(() => app.go({ view: 'hablar' }), [app.go]);
  // The moment of the whole conversation a turn stands at: through the turn's address, which reads
  // earlier pages until it is there.
  const here = useCallback((root: number) => app.go({ view: 'hablar', turn: root }), [app.go]);
  const see = useCallback(
    (root: number) => (turns.some((each) => each.root === root) ? goTo(root) : here(root)),
    [turns, goTo, here],
  );
  // The whole conversation is where it was when a topic closes; the focus goes back to what opened
  // the topic, and to the topic's title when one opens.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (opened === undefined) {
      if (box && savedTop.current !== undefined) {
        near.current = false;
        putBox(box, savedTop.current);
      }
      savedTop.current = undefined;
      const from = opener.current;
      opener.current = null;
      if (from?.isConnected) from.focus({ preventScroll: true });
    }
  }, [opened]);
  // The focus goes to the topic's title once the topic is read (its head is there then), so a
  // screen reader says where it is and the keys start from it.
  const titled = topicRead?.topic.id;
  useLayoutEffect(() => {
    // Only when a person opened it (a tap or a key): an address that is loaded steals no focus. A
    // pointer draws no ring on it, the keyboard does (the app's own modality, `data-input`).
    if (titled !== undefined && opener.current !== null)
      document.getElementById('tm-title')?.focus({ preventScroll: true });
  }, [titled]);
  // The head's name leaves the page as it scrolls: the slim line says it from then on.
  const headed = topicRead?.topic.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: observes the title once per topic read
  useEffect(() => {
    setTitleOut(false);
    setHeadOut(false);
    const box = scroller.current;
    const title = document.getElementById('tm-title');
    const head = box?.querySelector('.tm-head');
    if (headed === undefined || !box || !title || typeof IntersectionObserver === 'undefined')
      return;
    const watch = new IntersectionObserver(
      (seen) => {
        for (const { target, isIntersecting } of seen)
          (target === title ? setTitleOut : setHeadOut)(!isIntersecting);
      },
      {
        root: box,
      },
    );
    watch.observe(title);
    if (head) watch.observe(head);
    return () => watch.disconnect();
  }, [headed]);
  // A message wanted in the open topic: read more of the topic until it is there, then go to it.
  useEffect(() => {
    if (want === undefined || topicRead === undefined) return;
    const found = topicRead.messages.find((each) => each.id === want);
    if (found) {
      setWant(undefined);
      goTo(found.root);
    } else if (topicRead.more && reach !== want) setReach(want);
    else if (!topicRead.more || (page.status === 'ready' && page.reached === want))
      setWant(undefined);
  }, [want, reach, topicRead, page, goTo]);
  // A read that failed in passing (a 500, the connection) is tried again by itself, and the page
  // offers «Reintentar»: the box is never blocked for good. A topic that is gone is not retried.
  const passing =
    inTopic &&
    page.status === 'failed' &&
    !(topics.status === 'ready' && !namesOf.has(opened ?? ''));
  useEffect(() => {
    if (!passing) return;
    const timer = setTimeout(() => setAgain((n) => n + 1), RETRY_MS);
    return () => clearTimeout(timer);
  }, [passing]);

  // What the person did to a topic or a turn: the notice says it in the app's own words, with the
  // way back, and the page reads the topics again.
  const told = (message: string, act: number) => {
    reloadAll();
    toast({
      msg: message,
      undo: () => {
        undoTopicAct(act).then(
          () => {
            reloadAll();
            toast({ msg: t('topics.done.undone') });
          },
          (error: unknown) =>
            toast({
              msg: t('topics.failed.undo', {
                message: error instanceof Error ? error.message : String(error),
              }),
              fail: 'topics',
            }),
        );
      },
    });
  };
  const failed = (error: unknown) =>
    toast({
      msg: t('topics.failed.act', {
        message: error instanceof Error ? error.message : String(error),
      }),
      fail: 'topics',
    });
  const onPicked = (picked: Picked) => {
    const asked = pick;
    setPick(undefined);
    if (!asked) return;
    if (asked.kind === 'tag') {
      if ('topic' in picked) setTagged({ id: picked.topic.id, name: picked.topic.name });
      requestAnimationFrame(() =>
        document.querySelector<HTMLTextAreaElement>('.hb-composer textarea')?.focus(),
      );
      return;
    }
    if (asked.kind === 'join') {
      if (!('topic' in picked) || !topicRead) return;
      const from = topicRead.topic.name;
      joinTopic(topicRead.topic.id, picked.topic.id).then((done) => {
        const into = done.topic?.name ?? picked.topic.name;
        told(t('topics.done.join', { from, into }), done.undo.act);
        if (done.topic) {
          // What was being written in the joined topic goes with it: the words after the other's own,
          // its files and its quote (the other's own quote stays if it has one).
          const [gone, kept] = [topicRead.topic.id, done.topic.id];
          carry.current?.(gone, kept);
          setCitedBy((was) => {
            const rest = { ...was };
            const quote = rest[gone];
            delete rest[gone];
            if (quote && !rest[kept]) rest[kept] = quote;
            return rest;
          });
          app.go({ view: 'hablar', topic: done.topic.id });
        }
      }, failed);
      return;
    }
    const message = asked.message;
    if (!message) return;
    const also = asked.kind === 'also';
    moveTurnTo(message.id, {
      ...('topic' in picked ? { to: picked.topic.id } : { name: picked.create }),
      ...(also ? { also: true } : opened === undefined ? {} : { from: opened }),
    }).then((done) => {
      const name = done.topic?.name ?? ('topic' in picked ? picked.topic.name : picked.create);
      // A new name equal to an existing topic's went to the one that exists, and the notice says so.
      const reused = 'create' in picked && done.reused;
      const fresh = 'create' in picked && !done.reused;
      const key = also
        ? reused
          ? 'topics.done.alsoReused'
          : 'topics.done.also'
        : reused
          ? 'topics.done.moveReused'
          : fresh
            ? 'topics.done.moveNew'
            : 'topics.done.move';
      told(t(key, { name }), done.undo.act);
      // A topic the move emptied is gone: the page follows the turn to where it went.
      if (opened !== undefined && done.emptied.includes(opened) && done.topic) {
        app.go({ view: 'hablar', topic: done.topic.id });
      }
    }, failed);
  };
  // The same tools while what they say stays the same: every row reads them, and a new object would
  // draw the whole thread again.
  const cite = (message: Message) => {
    setCited(citedOf(message));
    requestAnimationFrame(() =>
      document.querySelector<HTMLTextAreaElement>('.hb-composer textarea')?.focus(),
    );
  };
  const does = useRef({ open: openTopic, see, here, cite });
  does.current = { open: openTopic, see, here, cite };
  const tools = useMemo<TopicTools>(
    () => ({
      inTopic: opened,
      names: namesOf,
      holds,
      open: (id) => does.current.open(id),
      see: (root) => does.current.see(root),
      here: (root) => does.current.here(root),
      cite: (message) => does.current.cite(message),
      move: (message, kind, anchor) => setPick({ kind, anchor, message, above: false }),
      quoted,
      pendingTopic: (message) => message.topics.length === 0,
    }),
    [opened, namesOf, holds, quoted],
  );
  // The days of an open topic and what lies between its turns, standing in time among its messages.
  const extras = useMemo(() => {
    if (!topicRead) return [];
    const out: { key: string; at: number; node: ReactNode }[] = [];
    let day = '';
    for (const message of topicRead.messages) {
      const at = Date.parse(message.at);
      const key = formatTime(message.at).slice(0, 10);
      if (key !== day) {
        day = key;
        out.push({
          key: `day-${message.id}`,
          at: at - 2,
          node: <div className="tm-day">{dayWord(message.at, app.now)}</div>,
        });
      }
    }
    // The first message of each turn: what passed between two turns stands before it, never between
    // the person's words and the reply to them.
    const roots = new Map<number, Message>();
    for (const message of topicRead.messages)
      if (!roots.has(message.root)) roots.set(message.root, message);
    for (const gap of topicRead.gaps) {
      const next = roots.get(gap.before);
      if (!next) continue;
      out.push({
        key: `gap-${gap.before}`,
        at: Date.parse(next.at) - 1,
        node: (
          <p className="tm-gap">
            {gap.days > 1 ? t('topics.gap.days', { count: gap.days }) : null}
            <button type="button" onClick={() => here(gap.first)}>
              {gap.topics > 0
                ? t('topics.gap.topics', { count: gap.topics })
                : t('topics.gap.turns', { count: gap.turns })}
            </button>
          </p>
        ),
      });
    }
    return out;
  }, [topicRead, app.now, here]);

  const name = app.project?.name ?? '';
  const none = convo.status === 'ready' && app.assistant === null && link === undefined;
  const firstRun = none && turns.length === 0 && noteAsks.length === 0;
  // The first connection takes the «no assistant yet» page away: the steps whose text was copied
  // stay open in the line that takes their place, so the third one says it did.
  const wasNone = useRef(none);
  useLayoutEffect(() => {
    if (wasNone.current && !none && armed) setLayer('connect');
    wasNone.current = none;
  }, [none, armed]);
  // The head of a topic: a header over the thread on the desk, the first thing of the page (it
  // scrolls away with it) on a phone, where the room is the messages'.
  const topicHead = inTopic ? (
    topicRead ? (
      <TopicHead
        topic={topicRead.topic}
        items={items}
        canWrite={app.session.canWrite}
        onRename={(next) =>
          renameTopic(topicRead.topic.id, next).then(
            (done) => told(t('topics.done.rename'), done.undo.act),
            failed,
          )
        }
        onJoin={(anchor) => setPick({ kind: 'join', anchor, above: false })}
      />
    ) : (
      <header className="head tm-head" data-enter="head">
        <h1 className="tm-h1" tabIndex={-1} id="tm-title">
          {t('topics.title')}
        </h1>
      </header>
    )
  ) : null;
  const status = !unknown && !link && assistant && assistant.state !== 'offline' ? assistant : null;
  // The day of the message at the top of what is in sight, said while the thread's bar is dragged.
  const dayInSight = (box: HTMLElement): string => {
    const top = box.getBoundingClientRect().top + 30;
    for (const when of box.querySelectorAll<HTMLTimeElement>('.hb-who time[datetime]')) {
      if (when.getBoundingClientRect().bottom > top) return dayWord(when.dateTime, app.now);
    }
    return '';
  };
  // The button over the right lane: only where there is a thread to move, and not in the narrow panel.
  const switchLanes =
    !compact && (turns.length > 0 || noteAsks.length > 0) ? (
      <SidesSwitch history={history} />
    ) : null;
  return (
    <TopicToolsContext.Provider value={tools}>
      <div
        className="hb"
        ref={root}
        data-topic={inTopic || undefined}
        data-tab={tab}
        data-empty={turns.length === 0 || undefined}
        data-none={none || undefined}
        data-compact={compact || undefined}
        data-sides={look}
      >
        <section className="hb-main" ref={column}>
          {/* The assistant going away and coming back, said once and politely when it changes (the
            line under the title shows it to the eye; this is what a reader hears). Listening and
            working are both «connected»: the assistant's rhythm is not news. */}
          <p className="visually-hidden" role="status">
            {held
              ? held === 'starting'
                ? t('link.state.starting', { name: link?.harnessName ?? heldName })
                : t(`hablar.status.${held === 'working' ? 'connected' : held}`, { name: heldName })
              : assistant && !unknown
                ? t(
                    assistant.state === 'offline'
                      ? 'hablar.status.offline'
                      : 'hablar.status.connected',
                    {
                      name: assistant.name,
                    },
                  )
                : ''}
          </p>
          {/* What stands over the thread. On the desk it is the page's own flow (display: contents); on a
              short phone page it is one block over the thread, which folds away while the thread is
              read downwards (phone/fold.ts, hablar.css) without moving a line of what is read. */}
          <div className="hb-top" ref={top}>
            {inTopic ? null : compact ? null : (
              <header className="head" data-enter="head" data-toast-clear="">
                {/* The title says «Asistente»; the kicker says whose: the project, as every page's does. */}
                <div className="kicker">
                  <b>{name}</b>
                </div>
                {/* The assistant's living mark stands beside the title: it says to the eye what the
                line under it says in words. */}
                <div className="hb-title">
                  <AssistantOrb
                    size={app.phone && room ? 34 : 48}
                    className={held === 'offline' ? 'hb-orb hb-off' : 'hb-orb'}
                  />
                  <h1 className="display">{t('hablar.display')}</h1>
                  {held ? (
                    <p className="hb-status hb-held" data-state={held}>
                      {app.phone && held === 'connected' && planLow ? (
                        <span className="quota-low">{planLow}</span>
                      ) : (
                        <span>
                          {held === 'starting'
                            ? t('link.state.starting', { name: link?.harnessName ?? heldName })
                            : t(`hablar.status.${held}`, { name: heldName })}
                        </span>
                      )}
                    </p>
                  ) : status ? (
                    <StatusLine status={status} working={assistantWorks(status, progress)} />
                  ) : null}
                  {switchLanes}
                </div>
                {/* «Your assistant knows this project» is not true while there is none: the card below
                says what is, and its one action is to copy the assistant's text. */}
                {none ? null : <p className="dek">{t('hablar.dek')}</p>}
              </header>
            )}
            {/* The connection stands alone, first: the strip of what waits is its own. */}
            {/* With the computer out of reach the page has only a copy: it says nothing from it. */}
            {!unknown && (away || (armed && !none)) ? (
              <ConnectStrip
                away={{
                  since: away?.since,
                  waiting: assistant?.waiting ?? NOTHING_WAITING,
                  name: assistant?.name,
                }}
                armed={armed}
                open={layer === 'connect'}
                onOpen={(open) => setLayer(open ? 'connect' : null)}
                onCopied={() => setArmed(true)}
                onDone={() => setArmed(false)}
              />
            ) : null}
            <div
              className="hb-tabs"
              role="tablist"
              aria-label={t('hablar.tabs')}
              data-enter="fade"
              onKeyDown={tabKeys(
                ['chat', 'topics', 'rules'],
                tab === 'chat' ? 'chat' : shelf,
                (to) => `hb-tab-${to}`,
                chooseTab,
              )}
            >
              {(
                [
                  ['chat', t('hablar.tab.chat')],
                  [
                    'topics',
                    t('topics.tab', {
                      count: topics.status === 'ready' ? topics.value.totals.topics : 0,
                    }),
                  ],
                  ['rules', t('rules.title')],
                ] as const
              ).map(([value, name]) => {
                const on = value === (tab === 'chat' ? 'chat' : shelf);
                return (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    id={`hb-tab-${value}`}
                    aria-selected={on}
                    aria-controls={value === 'chat' ? 'hb-panel-chat' : 'hb-panel-out'}
                    tabIndex={on ? 0 : -1}
                    onClick={() => chooseTab(value)}
                    data-guide={value === 'rules' ? 'rules-tab' : undefined}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
            {/* One slim line under the bar, always in sight in a topic: the way back, and the name once the
              head's own has scrolled out (before that it stands once, in the head). Where it stands and
              its items scroll with the messages. */}
            {inTopic ? (
              <div className="tm-bar" data-toast-clear="" data-out={titleOut || undefined}>
                <button type="button" className="tm-barback" onClick={back}>
                  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                    <path d="M9.5 3.5 5 8l4.5 4.5" />
                  </svg>
                  <span>{t('topics.back')}</span>
                </button>
                <span className="tm-barsep" aria-hidden="true">
                  ·
                </span>
                <span className="tm-barname" aria-hidden="true">
                  {topicRead?.topic.name ?? ''}
                </span>
                {switchLanes}
              </div>
            ) : null}
            {none ? (
              <NoAssistant
                writes={!firstRun}
                again={(messages ?? []).some((message) => message.author === 'assistant')}
                armed={armed}
                onCopied={() => setArmed(true)}
              />
            ) : null}
            {/* In a topic the strip of what waits is out (its own item's question stands in «Dónde
              quedó» and leads to it); only the line that says the assistant is away stays. */}
            <TeEspera
              pending={inTopic ? undefined : app.pending}
              onJump={jump}
              compact={compact}
              noted={noted}
              shortPage={room}
              layer={layer}
              onLayer={setLayer}
              away={
                away
                  ? {
                      since: away.since,
                      waiting: assistant?.waiting ?? NOTHING_WAITING,
                      name: assistant?.name,
                    }
                  : undefined
              }
            />
            {/* A note about the project stands over the conversation alone: never between the tabs and
              the topics or the rules. */}
            {wide || tab === 'chat' ? note : null}
            {inTopic ? null : <UpdateReady />}
            {/* In a topic the legend comes once the whole head has scrolled away: only then does it stand
              right over the rails it names. It lies over the thread and takes no room of its own
              (topics.css): a pane that changes its height as it comes and goes moves what is read. */}
            {(turns.length > 0 || noteAsks.length > 0) && (!inTopic || headOut) ? (
              // The lanes' names stay over the thread as it scrolls: whose lane is whose is read
              // before any text.
              <div className="lane-head hb-head" aria-hidden="true">
                <span className="ag">{t(app.phone ? 'lanes.agents' : 'lanes.assistant')}</span>
                <span className="you">{t('lanes.you')}</span>
              </div>
            ) : null}
          </div>
          <div
            className="hb-chat"
            id="hb-panel-chat"
            ref={scroller}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the thread scrolls; with nothing in it to focus yet, the keys still reach it
            tabIndex={0}
            data-guide="talk-thread"
          >
            {inTopic ? topicHead : null}
            {inTopic && page.status === 'loading' ? (
              <p className="hb-pane">{t('topics.page.loading')}</p>
            ) : inTopic && page.status === 'failed' ? (
              <div className="hb-pane action-error" role="alert">
                <p>
                  {topics.status === 'ready' && !namesOf.has(opened ?? '')
                    ? t('topics.page.gone')
                    : t('topics.page.failed')}
                </p>
                {passing ? (
                  <button type="button" className="tm-back" onClick={() => setAgain((n) => n + 1)}>
                    {t('topics.page.retry')}
                  </button>
                ) : null}
                <button type="button" className="tm-back" onClick={back}>
                  {t('topics.page.back')}
                </button>
              </div>
            ) : convo.status === 'loading' ? (
              <p className="hb-pane">{t('hablar.loading')}</p>
            ) : convo.status === 'failed' ? (
              <p className="hb-pane action-error">{convo.message}</p>
            ) : (
              <div
                className="hb-flow"
                ref={flow}
                role="log"
                aria-label={
                  inTopic
                    ? t('topics.page', { name: topicRead?.topic.name ?? '' })
                    : t('hablar.conversation')
                }
              >
                {turns.length === 0 && (inTopic || (noteAsks.length === 0 && !begins)) ? (
                  none || inTopic ? null : (
                    <p className="hb-pane">{t('hablar.empty')}</p>
                  )
                ) : (
                  <>
                    {inTopic ? (
                      topicRead?.more ? (
                        <button
                          type="button"
                          className="hb-earlier"
                          onClick={() => setLimit((was) => was + TOPIC_PAGE)}
                        >
                          {t('topics.earlier')}
                        </button>
                      ) : null
                    ) : convo.earlier ? (
                      <button
                        type="button"
                        className="hb-earlier"
                        disabled={convo.loadingEarlier}
                        onClick={convo.loadEarlier}
                      >
                        {convo.loadingEarlier ? t('hablar.olderLoading') : t('hablar.older')}
                      </button>
                    ) : null}
                    <Turns
                      sides={look}
                      turns={turns}
                      rows={rows}
                      takeovers={inTopic ? [] : (takeovers ?? [])}
                      renewals={convo.status === 'ready' ? convo.renewals : []}
                      noteOrders={convo.status === 'ready' && !inTopic ? convo.noteOrders : []}
                      progress={progress}
                      items={items}
                      found={found}
                      onKind={onKind}
                      onGo={goTo}
                      onAnswer={onAnswer}
                      onRetract={onRetract}
                      noteAsks={inTopic ? [] : noteAsks}
                      onNoteAnswered={notes.reload}
                      litAsk={litAsk}
                      unread={unread}
                      quiet={inTopic}
                      extras={extras}
                      scroller={scroller}
                      onFirst={() => {
                        const box = scroller.current;
                        if (box && wanted === undefined) putBox(box, footOf(box));
                      }}
                    />
                  </>
                )}
              </div>
            )}
          </div>
          {/* With no assistant and nothing said yet there is nobody to write to: the card's one action
            is to copy its text, and the box (with its suggestions) comes when the assistant does. */}
          {firstRun ? null : (
            <Composer
              context={context}
              chip={chip}
              compact={compact}
              place={place}
              carry={carry}
              waiting={
                convo.status === 'ready' &&
                convo.messages.some((m) => m.author === 'person' && m.delivery === 'pending')
              }
              // In a topic the words go to the topic open now, or nowhere while it is not read.
              blocked={inTopic && !topicRead}
              topic={
                inTopic
                  ? { id: opened, name: topicRead?.topic.name ?? namesOf.get(opened) ?? '' }
                  : tagged
              }
              {...(tagged && !inTopic ? { onUntag: () => setTagged(undefined) } : {})}
              {...(inTopic || (topics.status === 'ready' && topics.value.topics.length === 0)
                ? {}
                : {
                    onTag: (anchor: HTMLElement) => setPick({ kind: 'tag', anchor, above: true }),
                  })}
              cite={cited ? { id: cited.id, text: cited.text } : undefined}
              onUncite={() => setCited(undefined)}
              newest={convo.status === 'ready' ? newest : undefined}
              // What you just said is where you are now: the page follows it to the foot.
              onSending={() => {
                near.current = true;
              }}
              onSent={(sent) => {
                near.current = true;
                // Only what went with the message is cleared: a topic or a quote chosen while it was on
                // its way is the next message's.
                setCitedBy((was) => {
                  if (was[place]?.id !== sent.cites) return was;
                  const rest = { ...was };
                  delete rest[place];
                  return rest;
                });
                // A tag chosen in the main conversation is the main conversation's: a send in a topic
                // does not take it off.
                if (place === '') setTagged((was) => (was?.id === sent.topic ? undefined : was));
                reloadAll();
              }}
            />
          )}
        </section>
        {compact ? null : (
          <Resizer
            at="side"
            cssVar="--hb-side-w"
            storeKey="otea.historyWidth"
            def={340}
            dir={-1}
            label={t('resize.side')}
            bounds={sideBounds}
          />
        )}
        <aside
          className="hb-side"
          id="hb-panel-out"
          ref={side}
          aria-label={t(shelf === 'rules' ? 'rules.title' : 'topics.title')}
        >
          <div
            className="hb-sidetabs"
            role="tablist"
            aria-label={t('hablar.side.tabs')}
            onKeyDown={tabKeys(['topics', 'rules'], shelf, (to) => `hb-shelf-${to}`, chooseTab)}
          >
            {(['topics', 'rules'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                id={`hb-shelf-${value}`}
                aria-selected={shelf === value}
                aria-controls="hb-shelf"
                tabIndex={shelf === value ? 0 : -1}
                onClick={() => chooseTab(value)}
                data-guide={value === 'rules' ? 'rules-tab' : undefined}
              >
                {t(value === 'rules' ? 'rules.title' : 'topics.title')}
              </button>
            ))}
          </div>
          <div id="hb-shelf" role="tabpanel" aria-labelledby={`hb-shelf-${shelf}`}>
            {shelf === 'rules' ? (
              compact ? null : (
                <>
                  {/* What waits is never hidden: a note that asks shows here as over the topics. */}
                  {bandejaAsking(app.pending) > 0 ? (
                    <NotesLine
                      openAt={bandeja !== undefined}
                      bandeja={{ ...notes, lit: litNote, answerBelow: threadShows && !inTopic }}
                    />
                  ) : null}
                  <RulesPanel
                    list={ruleList}
                    onList={chooseList}
                    onMoved={moveTo}
                    lit={rules?.rule}
                  />
                </>
              )
            ) : (
              <Temas
                list={listed}
                search={search}
                onSearch={setSearch}
                current={opened}
                onOpen={openTopic}
                onHit={openTopic}
                onLoose={here}
                onLooseAll={() => setLooseAll(true)}
                searching={searching}
                // With a topic open the thread holds no note's question: the list is where it is answered.
                bandeja={{ ...notes, lit: litNote, answerBelow: threadShows && !inTopic }}
                notesOpen={bandeja !== undefined}
              />
            )}
          </div>
        </aside>
        <DotBar target={scroller} day={dayInSight} peek={false} {...(compact ? { z: 60 } : {})} />
        {compact ? null : <DotBar target={side} />}
        <TopicPicker
          open={pick !== undefined}
          anchor={pick?.anchor ?? null}
          kind={pick?.kind ?? 'tag'}
          above={pick?.above ?? false}
          {...(topicRead ? { name: topicRead.topic.name } : {})}
          topics={topics.status === 'ready' ? topics.value.topics : []}
          exclude={
            pick?.kind === 'join' && opened
              ? [opened]
              : pick?.kind === 'move' && pick.message
                ? pick.message.topics
                : []
          }
          onPick={onPicked}
          onClose={() => setPick(undefined)}
        />
      </div>
    </TopicToolsContext.Provider>
  );
}
