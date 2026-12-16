import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type AnswerWords,
  answerAssistantQuestion,
  correctTurn,
  fetchRolePrompt,
  unanswerAssistantQuestion,
} from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { NOTHING_WAITING } from '../../assistant-waiting.ts';
import { useCopy } from '../../components/AgentPrompt.tsx';
import { CopyCommand, CopyGlyph } from '../../components/CopyCommand.tsx';
import {
  awayOf,
  cardCounts,
  cardsOf,
  type Filter,
  type Message,
  type MessageContext,
  type MessageKind,
  rowsOf,
  saysWorking,
  type Turn,
  turnAt,
  turnsOf,
} from '../../conversation.ts';
import { useRemote } from '../../hooks.ts';
import { t } from '../../i18n/i18n.ts';
import { Button, toast } from '../../kit/index.ts';
import { Resizer } from '../../kit/Resizer.tsx';
import { sideBounds } from '../../kit/resize.ts';
import { F, lerp } from '../../motion/curves.ts';
import { drive } from '../../motion/drive.ts';
import { reduced } from '../../motion/reduced.ts';
import { AssistantOrb } from '../../orb/AssistantOrb.tsx';
import type { PendingEntry } from '../../pending.ts';
import { bandejaAsking } from '../../pending.ts';
import { useProgress } from '../../progress.ts';
import { useMedia } from '../../shell/use-media.ts';
import type { Item } from '../../types.ts';
import { AssistantMark } from './AssistantMark.tsx';
import { CopiedSay } from './Away.tsx';
import { useBandeja } from './Bandeja.tsx';
import { Composer } from './Composer.tsx';
import { Side } from './Side.tsx';
import { StatusLine } from './StatusLine.tsx';
import { TeEspera } from './TeEspera.tsx';
import { Turns } from './Turns.tsx';
import { useConversation } from './use-conversation.ts';

// Hablar (#/hablar): the conversation with the project's assistant on the two lanes, its composer
// below, «Lo que salió» beside it (a column from 1240 px, a tab before that), and a line when the
// assistant is away. The person writes here; the assistant answers from its own session.

const NEAR_BOTTOM = 160;

// Until when a box is settling to a place: what the page does about its height waits for it.
const settling = new WeakMap<HTMLElement, number>();

// Puts a box at a place at once (the page's own move).
function putBox(box: HTMLElement, top: number) {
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

export function footOf(box: HTMLElement): number {
  const end = box.scrollHeight;
  const turns = [...box.querySelectorAll<HTMLElement>('.hb-lanes > .hb-turn')];
  const last = turns.at(-1);
  if (!last || last.offsetHeight + 16 <= box.clientHeight) return end;
  const topOf = (el: HTMLElement) =>
    el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  const newest = ASKS.has(last.dataset.k ?? '')
    ? turns.findLast((turn) => !ASKS.has(turn.dataset.k ?? ''))
    : last;
  if (!newest) return Math.max(0, Math.min(end, topOf(last) - 16));
  if (newest.offsetHeight + 16 > box.clientHeight) {
    return Math.max(0, Math.min(end, topOf(newest) - 16));
  }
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
  drive(duration, (k) => {
    box.scrollTop = lerp(from, place(), F.settle(k));
  });
}

// The project has no assistant: what to ask of an agent, and the one command it runs. It stays in
// sight above the conversation, whatever has been written, since nothing answers until there is one.
function NoAssistant({ writes }: { writes: boolean }) {
  const app = useApp();
  // The text is read before the tap, so the copy is the tap's own (a browser lends the clipboard
  // to a click, not to what a request answers later).
  const load = useCallback((signal: AbortSignal) => fetchRolePrompt('assistant', {}, signal), []);
  const prompt = useRemote(load, app.version, 'live');
  const text = prompt.status === 'ready' ? prompt.value.prompt : '';
  const [copied, copy] = useCopy(text);
  return (
    <div className="hb-nosec" data-enter="fade">
      <div className="hb-nohead">
        <AssistantMark />
        <h2 className="hb-h">{t('hablar.none.title')}</h2>
      </div>
      <p>{t('hablar.none.text')}</p>
      <ol className="hb-steps">
        <li>{t('hablar.none.step1')}</li>
        <li>{t('hablar.none.step2')}</li>
        <li>{t('hablar.none.step3')}</li>
      </ol>
      <Button variant="primary" disabled={text === ''} onClick={copy}>
        <CopyGlyph />
        {copied ? t('hablar.none.copied') : t('hablar.none.copy')}
      </Button>
      <CopiedSay copied={copied} />
      <p className="hb-or">{t('hablar.none.orRun')}</p>
      <CopyCommand command="otea prompt --role assistant" />
      {writes ? <p className="hb-after">{t('hablar.none.after')}</p> : null}
    </div>
  );
}

export function HablarView({
  turn,
  bandeja,
  compact = false,
  context = null,
  chip = null,
}: {
  turn?: number | undefined;
  // A Bandeja note to open at (B-3): the column or the tab shows, and the note lights.
  bandeja?: string | undefined;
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
  // What needs you in the Bandeja counts beside what came out: a question waits for your tap. The
  // number is pending's, the one the rest of the desk counts with.
  const asking = bandejaAsking(app.pending);
  const [tab, setTab] = useState<'chat' | 'out'>(bandeja === undefined ? 'chat' : 'out');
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
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<number | undefined>();
  const [target, setTarget] = useState<{ root: number; n: number } | undefined>();
  const scroller = useRef<HTMLDivElement>(null);
  const near = useRef(true);
  const messages = convo.status === 'ready' ? convo.messages : undefined;
  const takeovers = convo.status === 'ready' ? convo.takeovers : undefined;
  // The assistant as every screen shows it (app.assistant): read once, never again from here.
  const assistant = app.assistant ?? null;
  const items = useMemo(
    () => new Map<string, Item>(app.all.map((item) => [item.id, item])),
    [app.all],
  );
  const turns = useMemo(() => turnsOf(messages ?? [], app.feed), [messages, app.feed]);
  const rows = useMemo(() => rowsOf(messages ?? [], turns), [messages, turns]);
  const progress = useProgress(turns, assistant, app.feed, app.now, app.skew);
  const cards = useMemo(
    () => cardsOf(turns, items, app.now, filter),
    [turns, items, app.now, filter],
  );
  const counts = useMemo(() => cardCounts(turns, items, app.now), [turns, items, app.now]);
  // On the phone, without the PC, what shows of the assistant is the last the phone kept, and it may
  // say «conectado» or «desconectado» for a PC nobody can reach: the offline line says it all, and
  // the assistant's state and its away strip wait for the next answer. (The desk has room for both
  // lines and keeps them.)
  const offline = app.sync.offline && app.phone;
  const away = offline ? null : awayOf(assistant);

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

  // Opens a turn the search found: here when it is on the page, else through its address, which
  // reads earlier pages until it is.
  const openHit = useCallback(
    (root: number) => {
      if (turns.some((each) => each.root === root)) goTo(root);
      else app.go({ view: 'hablar', turn: root });
    },
    [turns, goTo, app.go],
  );

  // Goes to the question at the foot of the conversation (an item's, or a note's), where it is
  // answered. False when it is not there (the conversation does not hold it): the caller opens the
  // item or the note instead.
  const toAsk = useCallback((ref: string): boolean => {
    const box = scroller.current;
    const el = document.getElementById(`hb-ask-${ref}`);
    if (!box || !el) return false;
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    near.current = false;
    scrollBox(box, top - 16);
    setLitAsk(ref);
    return true;
  }, []);

  const toAskRef = useRef(toAsk);
  toAskRef.current = toAsk;

  // What «Te espera» points at: the question where it is answered, else the item, else the note.
  const jump = (entry: PendingEntry) => {
    if (entry.kind === 'assistant' && entry.turn !== undefined) return goTo(entry.turn);
    // A board nobody works is named by the board, which is no item: its page lists what waits.
    if (entry.kind === 'worker') return app.go({ view: 'board', board: entry.ref });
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
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    // Leaving the foot on purpose: the page does not pull the person back to it while it settles,
    // and once it has, where they stand says whether it follows the foot again.
    near.current = false;
    scrollBox(box, top - 16);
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
    scrollBox(box, 'foot');
  }, [last, progress?.root]);

  // Whether the person is at the foot, read from their own scrolling only: the page growing under
  // them (a picture loads, a fold opens) moves the scroll too, and says nothing about where they are.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let touched = Number.NEGATIVE_INFINITY;
    const touch = () => {
      touched = performance.now();
    };
    const scrolled = () => {
      if (performance.now() - touched > 1200) return;
      near.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM;
    };
    const inputs = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'] as const;
    for (const name of inputs) box.addEventListener(name, touch, { passive: true });
    box.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      for (const name of inputs) box.removeEventListener(name, touch);
      box.removeEventListener('scroll', scrolled);
    };
  }, []);

  // The page grows under the newest message as it settles (a picture, a font, a fold): while the
  // person is at the foot, the foot stays in sight.
  const flow = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: observes again once the page is there (ready)
  useEffect(() => {
    const box = scroller.current;
    const inner = flow.current;
    if (!box || !inner || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!near.current || wanted !== undefined) return;
      if (performance.now() < (settling.get(box) ?? 0)) return;
      putBox(box, footOf(box));
    });
    // Its whole box: a toast's room at the foot is the thread's padding, which the content box
    // does not see.
    observer.observe(inner, { box: 'border-box' });
    // The box itself too: the composer growing under it takes room from the foot.
    observer.observe(box);
    return () => observer.disconnect();
  }, [wanted, ready]);

  const onKind = (each: Turn, kind: MessageKind, quiet = false) => {
    if (convo.status !== 'ready') return;
    const was = each.kind;
    convo.corrected(each.root, kind);
    correctTurn(each.root, kind).then(
      () => {
        convo.reload();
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
        });
      },
    );
  };

  // A tap on a question of the assistant's goes back to it as your own message; the page reads the
  // conversation again so what you chose is in the thread at once.
  const onAnswer = (message: Message, given: AnswerWords) =>
    answerAssistantQuestion(message.id, given).then(() => {
      near.current = true;
      if (convo.status === 'ready') convo.reload();
    });
  // Deshacer: the answer goes, and the question asks again.
  const onRetract = (message: Message) =>
    unanswerAssistantQuestion(message.id).then(() => {
      if (convo.status === 'ready') convo.reload();
    });

  const name = app.project?.name ?? '';
  const none = convo.status === 'ready' && app.assistant === null;
  const firstRun = none && turns.length === 0 && noteAsks.length === 0;
  const status = !offline && assistant && assistant.state !== 'offline' ? assistant : null;
  return (
    <div
      className="hb"
      data-tab={tab}
      data-empty={turns.length === 0 || undefined}
      data-compact={compact || undefined}
    >
      <section className="hb-main">
        {/* The assistant going away and coming back, said once and politely when it changes (the
            line under the title shows it to the eye; this is what a reader hears). Listening and
            working are both «connected»: the assistant's rhythm is not news. */}
        <p className="visually-hidden" role="status">
          {assistant
            ? t(
                assistant.state === 'offline' ? 'hablar.status.offline' : 'hablar.status.connected',
                {
                  name: assistant.name,
                },
              )
            : ''}
        </p>
        {compact ? null : (
          <header className="head" data-enter="head">
            {/* The title says «Asistente»; the kicker says whose: the project, as every page's does. */}
            <div className="kicker">
              <b>{name}</b>
            </div>
            {/* The assistant's living mark stands beside the title: it says to the eye what the
                line under it says in words. */}
            <div className="hb-title">
              <AssistantOrb size={48} className="hb-orb" />
              <h1 className="display">{t('hablar.display')}</h1>
            </div>
            {/* «Your assistant knows this project» is not true while there is none: the card below
                says what is, and its one action is to copy the assistant's text. */}
            {none ? null : <p className="dek">{t('hablar.dek')}</p>}
            {status ? (
              <StatusLine
                status={status}
                working={saysWorking(progress)}
                silent={progress?.silent === true}
              />
            ) : null}
          </header>
        )}
        <div
          className="hb-tabs"
          role="tablist"
          aria-label={t('hablar.tabs')}
          data-enter="fade"
          onKeyDown={(event) => {
            const to =
              event.key === 'ArrowRight' || event.key === 'ArrowLeft'
                ? tab === 'chat'
                  ? 'out'
                  : 'chat'
                : event.key === 'Home'
                  ? 'chat'
                  : event.key === 'End'
                    ? 'out'
                    : undefined;
            if (to === undefined) return;
            event.preventDefault();
            setTab(to);
            document.getElementById(`hb-tab-${to}`)?.focus();
          }}
        >
          <button
            type="button"
            role="tab"
            id="hb-tab-chat"
            aria-selected={tab === 'chat'}
            aria-controls="hb-panel-chat"
            tabIndex={tab === 'chat' ? 0 : -1}
            onClick={() => setTab('chat')}
          >
            {t('hablar.tab.chat')}
          </button>
          <button
            type="button"
            role="tab"
            id="hb-tab-out"
            aria-selected={tab === 'out'}
            aria-controls="hb-panel-out"
            tabIndex={tab === 'out' ? 0 : -1}
            onClick={() => setTab('out')}
          >
            {t('hablar.out.count', { count: counts.all + asking })}
          </button>
        </div>
        {none ? <NoAssistant writes={!firstRun} /> : null}
        <TeEspera
          pending={app.pending}
          onJump={jump}
          compact={compact}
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
        {turns.length > 0 || noteAsks.length > 0 ? (
          // The lanes' names stay over the thread as it scrolls: whose lane is whose is read
          // before any text.
          <div className="lane-head hb-head" aria-hidden="true">
            <span className="ag">{t('lanes.assistant')}</span>
            <span className="you">{t('lanes.you')}</span>
          </div>
        ) : null}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the thread scrolls; with nothing in it to focus yet, the keys still reach it */}
        <div className="hb-chat" id="hb-panel-chat" ref={scroller} tabIndex={0}>
          {convo.status === 'loading' ? (
            <p className="hb-pane">{t('hablar.loading')}</p>
          ) : convo.status === 'failed' ? (
            <p className="hb-pane action-error">{convo.message}</p>
          ) : (
            <div className="hb-flow" ref={flow} role="log" aria-label={t('hablar.conversation')}>
              {turns.length === 0 && noteAsks.length === 0 ? (
                none ? null : (
                  <p className="hb-pane">{t('hablar.empty')}</p>
                )
              ) : (
                <>
                  {convo.earlier ? (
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
                    turns={turns}
                    rows={rows}
                    takeovers={takeovers ?? []}
                    noteOrders={convo.status === 'ready' ? convo.noteOrders : []}
                    progress={progress}
                    items={items}
                    found={found}
                    onKind={onKind}
                    onGo={goTo}
                    onAnswer={onAnswer}
                    onRetract={onRetract}
                    noteAsks={noteAsks}
                    onNoteAnswered={notes.reload}
                    litAsk={litAsk}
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
            onSent={() => {
              // What you just said is where you are now: the page follows it to the foot.
              near.current = true;
              if (convo.status === 'ready') convo.reload();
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
      <aside className="hb-side" id="hb-panel-out" aria-label={t('hablar.out')}>
        <Side
          cards={cards}
          counts={counts}
          filter={filter}
          onFilter={setFilter}
          onGo={goTo}
          onHit={openHit}
          onKind={(root, kind) => {
            const turn = turns.find((each) => each.root === root);
            if (turn) onKind(turn, kind);
          }}
          now={app.now}
          bandeja={{ ...notes, lit: litNote, answerBelow: threadShows }}
          search={search}
          onSearch={setSearch}
        />
      </aside>
    </div>
  );
}
