import {
  type CSSProperties,
  Fragment,
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { LinkAsk } from '../../../../src/core/assistant-link.ts';
import { canPutAway } from '../../../../src/core/conversation.ts';
import { drawingsOf } from '../../../../src/core/said-diagrams.ts';
import { type AssistantAnswer, postLinkBack, reopenDropped, undoMove } from '../../api.ts';
import { useApp, useAppPick } from '../../app/context.tsx';
import { SentContext } from '../../assistant/ContextChip.tsx';
import type { BandejaEntry } from '../../bandeja.ts';
import { useCopy } from '../../components/AgentPrompt.tsx';
import { CopyGlyph } from '../../components/CopyCommand.tsx';
import {
  askedByPerson,
  asksOf,
  blocksOf,
  branchOf,
  fencesOf,
  isTrace,
  type Message,
  type MessageKind,
  type NoteOrders,
  type Progress,
  quotedSnippet,
  type Row as RowOf,
  replyView,
  type TextBlock,
  type Turn,
} from '../../conversation.ts';
import { ageLabel, agoLabel, formatTime, momentParts } from '../../format.ts';
import { useWrite } from '../../hooks.ts';
import { language, t } from '../../i18n/i18n.ts';
import { MenuItem, MenuLabel, Pop } from '../../kit/index.ts';
import { drawIn } from '../../lanes/draw-in.ts';
import { lightMarkup } from '../../lanes/light.ts';
import { NodeGlyph } from '../../lanes/NodeGlyph.tsx';
import { settleLive, useLiveHead, useLiveLeft } from '../../live.ts';
import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { share } from '../../share.ts';
import { useTopicTools } from '../../topics.ts';
import type { Item } from '../../types.ts';
import { closedOf } from '../../written.ts';
import {
  aboutRule,
  RuleSaid,
  RulesRead,
  useGeneralChoices,
  useTaskChoices,
} from '../rules/RuleSaid.tsx';
import { Answer, CutShort } from './Answer.tsx';
import { AssistantMark } from './AssistantMark.tsx';
import { Attachments } from './Attachments.tsx';
import { BandejaAsk } from './Bandeja.tsx';
import { AskBody, AskCard, Branch } from './Branch.tsx';
import { CodeBlock } from './CodeBlock.tsx';
import { LiveReply, Permission, Stopped } from './Live.tsx';
import { Plain } from './Plain.tsx';
import { MessageMenu, Quote, TopicMark, useWhen } from './TopicMarks.tsx';

// The conversation on the two lanes: the assistant's on the left (a ring in its own colour), yours
// on the right (a blue disc). Each turn is what you said, what the assistant answered and, for a
// request, the branch of items that came out of it. The lanes draw with ink when the view opens, a
// new message unfolds from its node, and the assistant's lane carries light while it thinks.

const X_ASSISTANT = 16.5;
const X_YOU = 40.5;
// The lanes' names stand over the thread (HablarView: «sec» and «tú» stay in sight as it scrolls),
// so the lanes start at the top of the thread.
const HEAD = 0;

// What names a message's row: one sent from this page is the same row from the send on.
const nameOf = (message: Message): string => message.rowKey ?? String(message.id);

// What was already on the page when it first drew: nothing in it is new. `fresh(key)` says whether a
// message, a reply or a chip arrived since, so only that animates in. The one function for good: it
// is asked as a thing first appears.
function useFresh(keys: readonly string[]): (key: string) => boolean {
  const known = useRef<Set<string> | null>(null);
  const was = useRef<Set<string> | null>(null);
  was.current = known.current;
  useEffect(() => {
    known.current = new Set(keys);
  });
  return useCallback((key: string) => was.current !== null && !was.current.has(key), []);
}

// A message comes out of its node: its body unfolds from the lane, the node grows. Reduced motion:
// a 160 ms crossfade in place.
// `delay`: the node grows first; what the person just sent shows at once.
function unfold(body: HTMLElement | null, node: Element | null, delay = 140) {
  if (!body) return;
  if (reduced()) {
    body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift });
    return;
  }
  body.animate(
    [
      { opacity: 0, transform: 'translateX(-12px) scale(0.97)', filter: 'blur(1px)' },
      { opacity: 1, transform: 'none', filter: 'blur(0px)' },
    ],
    { duration: 480, delay, easing: C.glide, fill: 'backwards' },
  );
  node?.animate(
    [
      { opacity: 0, transform: 'scale(0.3)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 440, easing: C.settle, fill: 'backwards' },
  );
}

function AssistantNode({ busy }: { busy: boolean }) {
  return (
    <svg
      className="nd assistant"
      width="24"
      height="24"
      viewBox="-12 -12 24 24"
      aria-hidden="true"
      data-busy={busy ? '' : undefined}
    >
      <circle className="ko" r="6" />
      <g className="lk">
        <circle className="trk" r="8.2" fill="none" strokeWidth="1.25" />
        <circle r="4.4" fill="var(--ground)" stroke="var(--assistant)" strokeWidth="1.5" />
        <circle
          className="orb"
          r="8.2"
          fill="none"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeDasharray="13.9 51.5"
        />
      </g>
    </svg>
  );
}

type RowProps = {
  lane: 'assistant' | 'you';
  // The body's identity: a new one is a new body (a thinking row becoming the reply).
  bodyKey: string;
  fresh: boolean;
  busy?: boolean;
  // On its way out: it folds away into its node's line, the way it came.
  leaving?: boolean;
  // The answer that takes the place of the hollow drawn for it.
  landed?: boolean;
  // The person's own, just sent: it shows with no wait.
  atOnce?: boolean;
  className?: string | undefined;
  children: ReactNode;
};

// A row that goes folds shut over its own height, its words fading first; reduced motion: a 160 ms
// crossfade, then it is gone.
function fold(row: HTMLElement) {
  if (reduced()) {
    row.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 160,
      easing: C.drift,
      fill: 'forwards',
    });
    return;
  }
  const height = row.offsetHeight;
  row.style.overflow = 'hidden';
  row.animate(
    [
      { height: `${height}px`, opacity: 1 },
      { height: '0px', opacity: 0, paddingTop: '0px', paddingBottom: '0px' },
    ],
    { duration: 460, easing: C.glide, fill: 'forwards' },
  );
}

function Row({
  lane,
  bodyKey,
  fresh,
  busy = false,
  leaving = false,
  landed = false,
  atOnce = false,
  className,
  children,
}: RowProps) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (leaving && row.current) fold(row.current);
  }, [leaving]);
  return (
    <div
      ref={row}
      className={['hb-row', lane, className].filter(Boolean).join(' ')}
      style={{ '--x': `${lane === 'assistant' ? X_ASSISTANT : X_YOU}px` } as CSSProperties}
    >
      {lane === 'assistant' ? <AssistantNode busy={busy} /> : <NodeGlyph look="yours" />}
      <Body key={bodyKey} fresh={fresh} landed={landed} atOnce={atOnce}>
        {children}
      </Body>
    </div>
  );
}

// The answer where its hollow was: its words are drawn out, and the hollow stays as its edge a
// moment (hablar.css). Nothing moves to get there.
function land(body: HTMLElement | null) {
  if (!body) return;
  if (reduced()) {
    body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift });
    return;
  }
  body.animate([{ clipPath: 'inset(-8px 100% -8px -12px)' }, { clipPath: 'inset(-8px -12px)' }], {
    duration: 340,
    easing: C.settle,
  });
}

function Body({
  fresh,
  landed,
  atOnce,
  children,
}: {
  fresh: boolean;
  landed: boolean;
  atOnce: boolean;
  children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  // Decided as it first appears: the hollow is gone from then on.
  const [fromHollow] = useState(fresh && landed);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when it first appears
  useLayoutEffect(() => {
    if (!fresh) return;
    if (fromHollow) land(body.current);
    else {
      const node = body.current?.parentElement?.querySelector('.nd') ?? null;
      unfold(body.current, node, atOnce ? 0 : undefined);
    }
  }, []);
  return (
    <div className={fromHollow ? 'hb-body hb-landed' : 'hb-body'} ref={body}>
      {children}
    </div>
  );
}

// What was there a moment ago and is gone now stays a little longer, then goes (`leaving`): the
// question you just answered shows what you answered before it folds away, instead of vanishing
// under your finger.
function useLingering<T extends { id: string }>(
  current: readonly T[],
  stay = 1800,
): { item: T; leaving: boolean }[] {
  const seen = useRef(new Map<string, T>());
  const [gone, setGone] = useState<ReadonlyMap<string, { item: T; leaving: boolean }>>(new Map());
  const ids = current.map((item) => item.id).join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the set of items changes
  useEffect(() => {
    const now = new Set(current.map((item) => item.id));
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const [id, item] of seen.current) {
      if (now.has(id)) continue;
      seen.current.delete(id);
      setGone((was) => new Map(was).set(id, { item, leaving: false }));
      timers.push(
        setTimeout(() => setGone((was) => new Map(was).set(id, { item, leaving: true })), stay),
        setTimeout(
          () =>
            setGone((was) => {
              const next = new Map(was);
              next.delete(id);
              return next;
            }),
          stay + 520,
        ),
      );
    }
    for (const item of current) seen.current.set(item.id, item);
    // A timer is let run to its end: the held item must go even if the page re-renders meanwhile.
    return undefined;
  }, [ids]);
  const live = current.map((item) => ({ item, leaving: false }));
  const held = [...gone.values()].filter(
    ({ item }) => !current.some((each) => each.id === item.id),
  );
  return [...live, ...held];
}

// The kind of a turn, as a label that is also the correction. A tap opens the two kinds and the
// change is the choice (with Deshacer after it): a chip the size of a word never flips a request
// into a consultation on a stray touch (field study 6).
function KindLabel({
  turn,
  onKind,
}: {
  turn: Turn;
  onKind: (turn: Turn, kind: MessageKind) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const kind = turn.kind;
  // A turn the assistant answered without saying what it is: «sin clasificar», and one tap says.
  if (kind === null && (turn.replies.length === 0 || !askedByPerson(turn))) return null;
  if (kind === 'consultation' && !askedByPerson(turn)) return null;
  const word = (k: MessageKind) => t(`hablar.kind.${k}`);
  const shown = kind === null ? t('hablar.kind.none') : word(kind);
  const snippet = quotedSnippet(turn.person[0]?.text ?? turn.messages[0]?.text ?? '', 50);
  return (
    <>
      <button
        type="button"
        className="hb-kind fix"
        data-kind={kind ?? 'none'}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-label={
          kind === null
            ? t('hablar.kind.sort', { snippet })
            : t('hablar.kind.fix', { kind: word(kind), snippet })
        }
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      >
        <span>{shown}</span>
        <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true">
          <path d="M2.5 4 5 6.5 7.5 4" />
        </svg>
      </button>
      <Pop
        open={anchor !== null}
        anchor={anchor}
        place="below-left"
        label={t('hablar.kind.menu')}
        onClose={() => setAnchor(null)}
      >
        <MenuLabel>{t('hablar.kind.menu')}</MenuLabel>
        {(['request', 'consultation'] as const).map((each) => (
          <MenuItem
            key={each}
            on={each === kind}
            onClick={() => {
              setAnchor(null);
              if (each !== kind) onKind(turn, each);
            }}
          >
            {word(each)}
          </MenuItem>
        ))}
      </Pop>
    </>
  );
}

function PersonMessage({
  message,
  now,
  extra,
}: {
  message: Message;
  now: number;
  extra?: ReactNode;
}) {
  const when = useWhen();
  return (
    <>
      <div className="hb-who">
        <span className="mk you">{t('mark.you')}</span>
        <time dateTime={message.at}>{when(message.at, now)}</time>
        {message.sending ? (
          <span className="hb-pend">{t('hablar.sending')}</span>
        ) : message.delivery === 'pending' && message.heardAt === null ? (
          <span className="hb-pend">{t('hablar.pending')}</span>
        ) : null}
        {extra}
        {/* What the server has not said it has can be neither cited nor moved. */}
        {message.sending ? null : <MessageMenu message={message} />}
      </div>
      <Quote message={message} />
      <div className="hb-mine">
        {message.text === '' ? null : <Plain text={message.text} />}
        <Attachments files={message.attachments} />
        {/* What you were looking at when you wrote it: a tap goes there. */}
        {message.context ? <SentContext context={message.context} /> : null}
      </div>
      {/* Stopped before a word was written: it waits for no answer. */}
      {message.stopped ? <Stopped /> : null}
    </>
  );
}

// What you chose or answered: your own row, «Elegiste: …» (and on which item or note, when it only
// records an answer to an agent's question).
function Chose({ message, now, asked }: { message: Message; now: number; asked: Message | null }) {
  const { choice } = message;
  const when = useWhen();
  if (choice === null) return null;
  const words =
    choice.mode === 'delegated'
      ? t('hablar.chose.delegated')
      : choice.mode === 'dismissed'
        ? t('hablar.chose.dismissed')
        : t(choice.mode === 'option' ? 'hablar.chose.option' : 'hablar.chose.text', {
            text: message.text,
          });
  return (
    <>
      <div className="hb-who">
        <span className="mk you">{t('mark.you')}</span>
        <time dateTime={message.at}>{when(message.at, now)}</time>
        {message.delivery === 'pending' && message.heardAt === null ? (
          <span className="hb-pend">{t('hablar.pending')}</span>
        ) : null}
      </div>
      <div className="hb-mine hb-chose" data-mode={choice.mode}>
        {/* What it answers comes first: under another open question it read as that one's answer. */}
        {choice.about === null ? null : (
          <span className="hb-on">
            {t('hablar.chose.on', { about: choice.about })}
            {choice.asked ? ` · «${quotedSnippet(choice.asked, 90)}»` : ''}
          </span>
        )}
        {choice.about === null && asked?.text ? (
          <span className="hb-on">«{quotedSnippet(asked.text, 90)}»</span>
        ) : null}
        <Plain text={words} />
      </div>
    </>
  );
}

// The assistant's reply. Where Otea holds the assistant, it is drawn whole, as it was watched being
// written. In the manual way: a one-line conclusion in the voice's serif and, under it, the rest; a
// long rest folds behind «ver más» (the assistant's rule is a line, then at most 3 short ones:
// FOLD_LINES and FOLD_CHARS in conversation.ts guard for when it is longer).
function Reply({
  message,
  now,
  head,
  answers,
  onGo,
}: {
  message: Message;
  now: number;
  head: ReactNode;
  // The older message it answers, when it is not the one right above it.
  answers: Message | null;
  onGo: (root: number) => void;
}) {
  const held = useAppPick((app) => app.assistantLink?.mode === 'direct');
  const direct = held && message.author === 'assistant';
  // Why it is not verified, said in words on a tap (a tooltip cannot be opened on a phone).
  const [why, setWhy] = useState(false);
  const when = useWhen();
  return (
    <>
      <div className="hb-who">
        <AssistantMark />
        <span className="hb-name">
          {message.author === 'assistant' ? t('hablar.assistant') : message.by}
        </span>
        <time dateTime={message.at}>{when(message.at, now)}</time>
        {message.author === 'assistant' && message.unverified ? (
          <button
            type="button"
            className="hb-unverified"
            aria-expanded={why}
            onClick={() => setWhy(!why)}
          >
            {t(message.unchecked ? 'hablar.unchecked' : 'hablar.unverified')}
          </button>
        ) : null}
        {head}
        <MessageMenu message={message} />
      </div>
      <Quote message={message} />
      {why ? (
        <p className="hb-unverified-why">
          {t(message.unchecked ? 'hablar.unchecked.why' : 'hablar.unverified.why')}
        </p>
      ) : null}
      {answers === null ? null : (
        <button type="button" className="hb-re" onClick={() => onGo(answers.root)}>
          {t('hablar.re', { snippet: quotedSnippet(answers.text, 60) })}
        </button>
      )}
      {direct || drawingsOf(message.text).length > 0 ? (
        <div>
          {/* A stopped one is drawn as it was while written; what is kept does not change. A
              message with a drawing is drawn whole in the manual way too: nothing of it folds. */}
          <Answer text={message.stopped ? closedOf(message.text) : message.text} />
        </div>
      ) : (
        <Folded message={message} />
      )}
      {message.stopped ? <Stopped /> : null}
      <Attachments files={message.attachments} />
    </>
  );
}

// The manual way's words: what the assistant was told to write is short, so a long one folds.
function Folded({ message }: { message: Message }) {
  // The texts to paste (fenced blocks) are drawn apart and never folded; the words are the reply.
  const parts = useMemo(() => blocksOf(message.text), [message.text]);
  const reply = useMemo(() => replyView(parts.rest), [parts.rest]);
  const [open, setOpen] = useState(false);
  const id = `hb-more-${message.id}`;
  return (
    <>
      {reply.lead === '' ? null : (
        <p className="hb-bluf">
          <Plain text={reply.lead} />
        </p>
      )}
      {reply.head === '' ? null : (
        <div className="hb-more-open">
          <Prose text={reply.head} />
        </div>
      )}
      {reply.tail === '' ? null : (
        <>
          <div className="hb-fold" data-open={open ? '' : undefined}>
            <div id={id} className="hb-more" aria-hidden={open ? undefined : true} inert={!open}>
              <Prose text={reply.tail} />
            </div>
          </div>
          {/* What it asks, in sight while it is folded; opened, it is read in its place. */}
          {reply.asks === '' || open ? null : (
            <p className="hb-asks">
              <Plain text={reply.asks} />
            </p>
          )}
          <button
            type="button"
            className="hb-toggle"
            aria-expanded={open}
            aria-controls={id}
            // The words say «ver más»; the name says of what, since a page has many.
            aria-label={`${open ? t('hablar.less') : t('hablar.more')}: ${reply.lead}`}
            onClick={() => setOpen(!open)}
          >
            {open ? t('hablar.less') : t('hablar.more')}
          </button>
        </>
      )}
      {parts.blocks.map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the blocks of a said message never move
        <PasteBlock key={index} block={block} />
      ))}
    </>
  );
}

// Words and, where the reply fenced some, its code drawn as code.
function Prose({ text }: { text: string }) {
  const parts = useMemo(() => fencesOf(text), [text]);
  if (parts.length === 1 && !parts[0]?.code) return <Plain text={text} />;
  return (
    <>
      {parts.map((part, index) =>
        part.code ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a said message never move
          <CodeBlock key={index} text={part.text} />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a said message never move
          <Plain key={index} text={part.text} />
        ),
      )}
    </>
  );
}

// A text for another session to read, as the assistant pasted it: its caption, the text in a box
// that scrolls on its own, and a button that copies all of it.
function PasteBlock({ block }: { block: TextBlock }) {
  const [copied, copy] = useCopy(block.text);
  // The text is for the other session to read: its commands are not put in the person's face, they
  // copy as they are and can be read on a tap (D-a78ae0).
  const [shown, setShown] = useState(false);
  return (
    <div className="hb-block">
      <div className="hb-bhead">
        <span className="hb-bn" aria-hidden="true">
          {block.number}
        </span>
        {/* The number is the badge's: «1. Trabajador…» reads «Trabajador…» beside it. */}
        <span className="hb-bcap">{block.caption || t('hablar.block')}</span>
        <button type="button" className="hb-bcopy" onClick={copy}>
          <CopyGlyph />
          {copied ? t('hablar.block.copied') : t('hablar.block.copy')}
        </button>
      </div>
      <button
        type="button"
        className="hb-toggle hb-btoggle"
        aria-expanded={shown}
        onClick={() => setShown(!shown)}
      >
        {shown ? t('hablar.block.hide') : t('hablar.block.show')}
      </button>
      {shown ? <pre className="hb-bpre">{block.text}</pre> : null}
    </div>
  );
}

// The row under the person's message while the assistant holds it: only what Otea knows. Nothing
// made: «read · thinking…». Something made: how many so far, linked, and when the last act was; never
// a total, an estimate or a guess. Gone quiet: it says so, and what it made.
function Thinking({ progress, byHand }: { progress: Progress; byHand: boolean }) {
  const { made, lastAct, lastSign, silent, now } = progress;
  const count = made.length;
  // A sentence with the items in it, each linked: the sentence's own words around the ids.
  const MARK = '\u0001';
  const sentence = (key: 'hablar.silent.made' | 'hablar.working') => {
    const [before = '', after = ''] = t(key, {
      count,
      items: MARK,
      span: ageLabel(new Date(lastSign).toISOString(), now),
    }).split(MARK);
    return (
      <>
        {before}
        <Plain text={made.join(', ')} />
        {after}
      </>
    );
  };
  return (
    <>
      <div className="hb-who">
        <AssistantMark />
        <span className="hb-name">{t('hablar.assistant')}</span>
      </div>
      {silent ? (
        <div className="hb-thinking hb-silent" role="status">
          <p>{count > 0 ? sentence('hablar.silent.made') : t('hablar.silent')}</p>
          {/* what to do in the session the person opened: there is none when Otea holds it */}
          {byHand ? <p className="hb-silent-do">{t('hablar.silent.do')}</p> : null}
        </div>
      ) : (
        <>
          <div className="hb-thinking" role="status">
            {count === 0 ? (
              t('hablar.thinking')
            ) : (
              <span>
                {sentence('hablar.working')}
                {lastAct === null
                  ? null
                  : t('hablar.working.last', {
                      when: agoLabel(new Date(lastAct).toISOString(), now),
                    })}
              </span>
            )}
          </div>
          {/* The answer to come, drawn as a hollow while the assistant holds the message. */}
          <svg className="hb-hollow" aria-hidden="true">
            <rect width="100%" height="100%" rx="12" pathLength="1" />
          </svg>
        </>
      )}
    </>
  );
}

// What puts back what the first tap of a card did, read as the tap is made: a discard is reopened;
// a send-back moves the item to the step it stood in (the page's own Deshacer of a move).
function revertOf(
  action: NonNullable<Message['action']>,
  items: ReadonlyMap<string, Item>,
): () => Promise<void> {
  if (action.kind === 'drop') return () => reopenDropped(action.item);
  const from = items.get(action.item)?.state;
  return from === undefined
    ? () => Promise.reject(new Error(t('hablar.ask.noundo')))
    : () => undoMove(action.item, from);
}

type EntryProps = {
  row: RowOf;
  items: ReadonlyMap<string, Item>;
  now: number;
  fresh: (key: string) => boolean;
  found: boolean;
  // The first row drawn of its turn: where a link to the turn lands.
  begins: boolean;
  onKind: (turn: Turn, kind: MessageKind) => void;
  onGo: (root: number) => void;
  onAnswer: (message: Message, given: AssistantAnswer) => Promise<void>;
  onRetract: (message: Message) => Promise<void>;
  // The turn whose hollow stood until now: its next answer takes its place.
  hollow: number | undefined;
  // The message that was watched being written: the thread's foot stays on its end.
  watched: boolean;
  // What the row's words are said in, and the day they are dated against.
  lang: string;
  day: string;
};

// One message of the thread, where it was said. The turn it belongs to only lends it what it
// shares: the kind label (always on the person's own first message: it is what they said that the
// kind sorts, never what the assistant answered) and the branch of items that came out of it
// (under that first reply).
function Entry({
  row,
  items,
  now,
  fresh,
  found,
  begins,
  onKind,
  onGo,
  onAnswer,
  onRetract,
  hollow,
  watched,
}: EntryProps) {
  const { message, turn } = row;
  const when = useWhen();
  const tools = useTopicTools();
  const elsewhere = useAppPick((app) => !app.session.canConfigure);
  // The list of all projects is this computer's: a choice that would change it is not offered
  // elsewhere. A proposal's second option adds to it; a clash's may take a rule out of it.
  const clashChoices = useGeneralChoices(message);
  const makes = useTaskChoices(message);
  const onGeneral =
    message.asks === 'rule' && message.options.length === 3
      ? [2]
      : message.asks === 'rule_clash'
        ? clashChoices
        : [];
  const withheld = elsewhere ? onGeneral : [];
  const label = (
    <>
      <KindLabel turn={turn} onKind={onKind} />
      <TopicMark turn={turn} />
    </>
  );
  let body: ReactNode;
  if (row.type === 'person') {
    const first = turn.person[0]?.id === message.id;
    body = (
      <Row
        lane="you"
        bodyKey={`m${nameOf(message)}`}
        fresh={fresh(`m${nameOf(message)}`)}
        atOnce={message.sending === true}
      >
        <PersonMessage message={message} now={now} extra={first ? label : null} />
      </Row>
    );
  } else if (row.type === 'choice') {
    body = (
      <Row lane="you" bodyKey={`m${nameOf(message)}`} fresh={fresh(`m${nameOf(message)}`)}>
        <Chose message={message} now={now} asked={row.asked} />
      </Row>
    );
  } else {
    // In a topic the items it holds stand in its head: its replies do not draw them again.
    const chips = row.head
      ? branchOf(turn, items, now).filter(({ id }) => !tools?.holds.has(id))
      : [];
    const card = message.action;
    body = (
      <Row
        lane="assistant"
        bodyKey={`r${message.id}`}
        fresh={fresh(`r${message.id}`)}
        landed={turn.root === hollow}
        className={chips.length > 0 ? 'has-branch' : undefined}
      >
        {aboutRule(message) ? (
          // The guide lights the question with its options: lit alone, the box would cover it.
          <div
            data-guide={row.question === 'open' ? 'rules' : undefined}
            data-guide-open={row.question === 'open' ? '' : undefined}
          >
            <Reply message={message} now={now} head={null} answers={row.answers} onGo={onGo} />
          </div>
        ) : (
          <Reply message={message} now={now} head={null} answers={row.answers} onGo={onGo} />
        )}
        {row.question === 'open' ? (
          <AskBody
            bare
            by={message.by}
            about=""
            text={message.text}
            options={message.options}
            recommended={message.recommended ?? undefined}
            {...(message.action === null
              ? {}
              : {
                  action: {
                    kind: message.action.kind,
                    item: message.action.item,
                    note: message.action.note,
                    to: message.action.to,
                  },
                })}
            optionText={message.optionText}
            pictured={message.asks === 'diagram_style'}
            personOnly={message.asks === 'rule' || message.asks === 'rule_clash'}
            {...(withheld.length ? { withheld } : {})}
            {...(makes.length ? { makes } : {})}
            {...(aboutRule(message) ? { guide: 'rules-options' } : {})}
            retract={() => onRetract(message)}
            dismiss={
              canPutAway({ card: message.action, options: message.options })
                ? () => onAnswer(message, { dismiss: true })
                : undefined
            }
            {...(card === null ? {} : { reverts: () => revertOf(card, items) })}
            send={(given) => onAnswer(message, given)}
          />
        ) : row.question === 'closed' ? (
          <p className="hb-said hb-closed">
            {t(
              message.closed?.why === 'withdrawn'
                ? 'hablar.ask.withdrawn'
                : message.closed?.why === 'moot'
                  ? 'hablar.ask.moot'
                  : 'hablar.ask.settled',
            )}
          </p>
        ) : null}
        {withheld.length && row.question === 'open' ? (
          <p className="rl-note-line">
            {t(
              message.asks === 'rule'
                ? 'rules.said.generalOnComputer'
                : 'rules.said.clashOnComputer',
            )}
          </p>
        ) : null}
        {aboutRule(message) ? <RuleSaid message={message} /> : null}
        {row.head ? (
          <Branch turn={turn} chips={chips} fresh={(id) => fresh(`c${turn.root}:${id}`)} />
        ) : null}
      </Row>
    );
  }
  // Each message is an article named by who said it and when, so a screen reader can move from one
  // to the next by heading and says whose words it is on landing.
  const who =
    message.author === 'person'
      ? t('mark.you')
      : message.author === 'assistant'
        ? t('hablar.assistant')
        : message.by;
  const heading = `hb-h-${message.id}`;
  return (
    <article
      className="hb-turn"
      id={begins ? `hb-turn-${turn.root}` : undefined}
      aria-labelledby={heading}
      data-k={`m:${message.id}`}
      data-watched={watched ? '' : undefined}
      data-found={found ? '' : undefined}
    >
      <h2 id={heading} className="visually-hidden">
        {who}, {when(message.at, now)}
      </h2>
      {body}
    </article>
  );
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((each, at) => each === b[at]);

// What a row takes from its turn: the kind and its label, the topic mark, the branch of items.
const sameTurn = (a: Turn, b: Turn): boolean =>
  a === b ||
  (a.root === b.root &&
    a.kind === b.kind &&
    a.kindBy === b.kindBy &&
    a.waits === b.waits &&
    share(a.person[0], b.person[0]) === a.person[0] &&
    share(a.messages[0], b.messages[0]) === a.messages[0] &&
    a.replies.length > 0 === b.replies.length > 0 &&
    sameList(a.links, b.links) &&
    sameList(a.made, b.made) &&
    sameList(a.acted, b.acted));

// Whether a row would be drawn the same: a long thread draws again only the rows that changed, not
// with each word of an answer, each read or each beat of the clock. The items and the time of day
// count only where the row draws them (its branch of cards, or the card that acts on one).
function sameEntry(was: EntryProps, next: EntryProps): boolean {
  const a = was.row;
  const b = next.row;
  if (a.type !== b.type || share(a.message, b.message) !== a.message || !sameTurn(a.turn, b.turn))
    return false;
  if (a.type === 'reply' && b.type === 'reply') {
    if (a.head !== b.head || a.question !== b.question) return false;
    if (share(a.answers, b.answers) !== a.answers) return false;
  }
  if (a.type === 'choice' && b.type === 'choice' && share(a.asked, b.asked) !== a.asked)
    return false;
  if (was.found !== next.found || was.begins !== next.begins || was.watched !== next.watched)
    return false;
  if (was.lang !== next.lang || was.day !== next.day) return false;
  const cards = [
    ...(b.type === 'reply' && b.head ? b.turn.links : []),
    ...(b.message.action ? [b.message.action.item] : []),
  ];
  return (
    cards.length === 0 ||
    (was.now === next.now && cards.every((id) => was.items.get(id) === next.items.get(id)))
  );
}

const Said = memo(Entry, sameEntry);

// Where the lanes' light and lines go, measured from the nodes on the page.
type Geometry = { H: number; you: number | null; sec: number | null };

function sameGeometry(a: Geometry, b: Geometry): boolean {
  return a.H === b.H && a.you === b.you && a.sec === b.sec;
}

// The thread the drawing `ink` stands in, measured each time the thread is drawn and each time its
// size changes. Only the drawing hears of it: a line that grows draws no row again.
function useGeometry(ink: RefObject<SVGSVGElement | null>): Geometry {
  const [geometry, setGeometry] = useState<Geometry>({ H: 0, you: null, sec: null });
  const measure = useCallback(() => {
    const el = ink.current?.parentElement;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const centre = (node: Element | undefined) =>
      node ? Math.round(node.getBoundingClientRect().top - top + 12) : null;
    const youNodes = el.querySelectorAll('.hb-row.you > .nd');
    const next: Geometry = {
      H: el.offsetHeight,
      you: centre([...youNodes].at(-1)),
      sec: centre(el.querySelector('.nd.assistant[data-busy]') ?? undefined),
    };
    setGeometry((was) => (sameGeometry(was, next) ? was : next));
  }, [ink]);
  useLayoutEffect(measure);
  useEffect(() => {
    const el = ink.current?.parentElement;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ink, measure]);
  return geometry;
}

// The assistant's own light on its lane, as the agents' (30 px each way and a small halo), in its
// colour.
function assistantLight(y: number): string {
  return `<g class="gl" transform="translate(${X_ASSISTANT} ${y})"><rect x="-2" y="-30" width="4" height="60" fill="url(#gS)" style="filter:blur(2.4px);opacity:var(--glow-lit)"/><rect x="-.75" y="-30" width="1.5" height="60" fill="url(#gS)"/><circle r="10" opacity=".26" style="filter:blur(4.5px)"/><circle r="6.5" opacity=".32" style="filter:blur(2px)"/></g>`;
}

// `onDrawn`: told when the thread has a height and turns, so its lanes can draw in.
function LaneInk({ ready, onDrawn }: { ready: boolean; onDrawn: (thread: HTMLElement) => void }) {
  const ink = useRef<SVGSVGElement>(null);
  const { H, you, sec } = useGeometry(ink);
  const done = useRef(false);
  useLayoutEffect(() => {
    const thread = ink.current?.parentElement;
    if (done.current || !ready || H === 0 || !thread) return;
    done.current = true;
    onDrawn(thread);
  }, [ready, H, onDrawn]);
  const light = useMemo(
    () =>
      lightMarkup({
        H,
        W: 58,
        lastOpen: H,
        fuseAt: H,
        closed: false,
        y0: you,
        y1: you,
        ys: you === null ? [] : [you],
        ws: [],
        as: [],
        atasco: false,
        pinches: [],
      }).halos,
    [H, you],
  );
  return (
    <svg ref={ink} className="ink" width="58" height={Math.max(H, 1)} aria-hidden="true">
      <g className="lines">
        <path
          className="ln lag"
          d={`M${X_ASSISTANT} ${HEAD}V${H}`}
          fill="none"
          stroke="var(--lane)"
          strokeWidth="1"
        />
        <path
          className="ln lyou"
          d={`M${X_YOU} ${HEAD}V${H}`}
          fill="none"
          stroke="var(--you)"
          strokeWidth="1"
        />
      </g>
      <g className="glow">
        <g
          className="secs"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: the light's markup, built from numbers
          dangerouslySetInnerHTML={{ __html: sec === null ? '' : assistantLight(sec) }}
        />
        <g
          className="halos"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: the light's markup, built from numbers
          dangerouslySetInnerHTML={{ __html: light }}
        />
      </g>
    </svg>
  );
}

// «La sesión del asistente cambió a las 14:20»: the time on the day it happened, the day too before.
function sessionChanged(iso: string, now: number): string {
  const { day, time } = momentParts(iso, now);
  return day ? t('hablar.session.changedOn', { day, time }) : t('hablar.session.changed', { time });
}

// Otea began a new session by itself after a while without use: what it keeps, and the way back
// while the server says it can still be taken. No count, mark or notice goes with it.
function Renewed({ at }: { at: string }) {
  const app = useApp();
  const write = useWrite();
  const back = app.assistantLink?.earlier === at && app.session.canWrite;
  return (
    <p className="hb-system" data-guide="renewed">
      {t('hablar.session.renewed')}
      {back ? (
        <>
          {' '}
          <button
            type="button"
            className="hb-back"
            disabled={write.busy}
            onClick={() => write.run(postLinkBack)}
          >
            {t('hablar.session.back')}
          </button>
        </>
      ) : null}
      {write.error ? (
        <span className="action-error" role="alert">
          {' '}
          {write.error}
        </span>
      ) : null}
    </p>
  );
}

export type TurnsProps = {
  // The lanes together (both on the left) or apart (yours on the right edge): the thread's look.
  sides?: 'together' | 'apart';
  turns: readonly Turn[];
  // The thread, message by message, in the order it was said.
  rows: readonly RowOf[];
  // When the assistant role passed to a new session: one quiet line each, where it happened.
  takeovers?: readonly string[];
  // Which of those Otea did by itself (a new session after a while without use, or the way back).
  renewals?: readonly { at: string; back?: true }[];
  // The notes that carried orders for the agents, which a refiner did not follow: one quiet line
  // each, where it happened.
  noteOrders?: readonly NoteOrders[];
  // What the desk says of the turn the assistant holds (`progressOf`), if it holds one.
  progress: Progress | undefined;
  items: ReadonlyMap<string, Item>;
  // The turn a link asked for, to find: it shows lit for a moment.
  found: number | undefined;
  onKind: (turn: Turn, kind: MessageKind) => void;
  // Goes to the turn a message answers.
  onGo: (root: number) => void;
  // The person's tap on a question of the assistant's.
  onAnswer: (message: Message, given: AssistantAnswer) => Promise<void>;
  // Deshacer after such a tap, while the assistant has not heard it.
  onRetract: (message: Message) => Promise<void>;
  // The notes of the Bandeja a refiner asked you about: their questions stand at the foot as an
  // agent's question on an item does, and are answered there. Read again once one is.
  noteAsks?: readonly BandejaEntry[];
  onNoteAnswered?: () => void;
  // The question «Te espera» sent you to: it lights for a moment.
  litAsk?: string | undefined;
  // The turn whose row waits for the message it answers to be read.
  unread?: string | undefined;
  // A topic's thread: only its messages, so what the whole conversation answers in one place (an
  // agent's question, a session change, the assistant thinking) is not said again here.
  quiet?: boolean;
  // Lines that stand in time among the messages (a day, the days between two of a topic's turns).
  extras?: readonly { key: string; at: number; node: ReactNode }[];
  // The element that scrolls the conversation: the lanes draw in against it.
  scroller: RefObject<HTMLElement | null>;
  // Said when the turns are first there, just before the lanes draw in (the page scrolls to the
  // newest turn first, so the lanes draw where the person looks).
  onFirst?: () => void;
};

export function Turns({
  sides = 'together',
  turns,
  rows,
  takeovers = [],
  renewals = [],
  noteOrders = [],
  progress,
  items,
  found,
  onKind,
  onGo,
  onAnswer,
  onRetract,
  noteAsks = [],
  onNoteAnswered,
  litAsk,
  unread,
  quiet = false,
  extras = [],
  scroller,
  onFirst,
}: TurnsProps) {
  const app = useApp();
  // The rows' handlers never change: a row drawn once keeps them.
  const handlers = useRef({ onKind, onGo, onAnswer, onRetract });
  handlers.current = { onKind, onGo, onAnswer, onRetract };
  const [does] = useState(
    (): Pick<EntryProps, 'onKind' | 'onGo' | 'onAnswer' | 'onRetract'> => ({
      onKind: (turn, kind) => handlers.current.onKind(turn, kind),
      onGo: (root) => handlers.current.onGo(root),
      onAnswer: (message, given) => handlers.current.onAnswer(message, given),
      onRetract: (message) => handlers.current.onRetract(message),
    }),
  );
  // The questions of agents that wait for you, on any item the thread produced: each stands in time,
  // where it was asked (below), not under the message that began its turn.
  const asks = useMemo(
    () =>
      quiet
        ? []
        : [
            ...new Map(
              turns.flatMap((turn) => asksOf(turn, items)).map((item) => [item.id, item]),
            ).values(),
          ],
    [turns, items, quiet],
  );
  const asked = useLingering(asks);
  // ---- the turn being written (Otea holds the assistant) ----
  const head = useLiveHead();
  const direct = app.assistantLink?.mode === 'direct';
  // A topic shows it only when it answers a message of that topic.
  const live =
    direct &&
    head &&
    head.id !== unread &&
    (!quiet || head.answers.some((id) => rows.some((r) => r.message.id === id)))
      ? head
      : null;
  const [written, setWritten] = useState<string>();
  const record = live?.over?.message ?? null;
  // Over and all written: the record takes its place (the message, or the mark of a stop on what it
  // was answering), or there is nothing to record. Never both on the page.
  const swapped =
    live?.over !== undefined &&
    written === live.id &&
    (record !== null
      ? rows.some((r) => r.message.id === record)
      : !live.over.stopped ||
        live.answers.length === 0 ||
        rows.some((r) => r.message.stopped === true && live.answers.includes(r.message.id)));
  const writing = live !== null && !swapped;
  const drawnRows = writing && record !== null ? rows.filter((r) => r.message.id !== record) : rows;
  const taken = useRef<number>(undefined);
  if (swapped && record !== null) taken.current = record;
  useEffect(() => {
    if (swapped && live) settleLive(live.id);
  }, [swapped, live]);
  const waiting = app.assistantLink?.asks ?? NO_ASKS;
  // At the foot of an open topic too, whichever message it is about: the turn stands still until
  // it is answered.
  const permits = useLingering(waiting);
  // One row says what the assistant is at: the words as they come, not the row that waits for them.
  // A lost connection is said on the box, so nothing here waits on it.
  const thinking =
    writing || (direct && app.assistantLink?.state === 'failed') ? undefined : progress;
  const keys = useMemo(
    () => [
      ...drawnRows.map(({ message }) =>
        message.author === 'person' ? `m${nameOf(message)}` : `r${message.id}`,
      ),
      ...turns.flatMap((turn) => turn.links.map((id) => `c${turn.root}:${id}`)),
      ...(thinking === undefined ? [] : [`t${thinking.root}`]),
      ...asks.map((item) => `a${item.id}`),
      ...noteAsks.map((entry) => `n${entry.ref}`),
      ...(writing ? [`l${live?.id}`] : []),
    ],
    [drawnRows, turns, thinking, asks, noteAsks, writing, live],
  );
  const isFresh = useFresh(keys);
  // What took the live row's place is not new: it does not unfold again.
  const left = useLiveLeft();
  const fresh = (key: string) =>
    key !== `r${taken.current}` && key !== `r${left?.message}` && isFresh(key);
  // The turn whose hollow is on the page, as the last commit left it: read while this one draws.
  const holding = thinking && !thinking.silent ? thinking.root : undefined;
  const hollow = useRef<number | undefined>(undefined);
  const stood = hollow.current;
  useEffect(() => {
    hollow.current = holding;
  });
  const begun = new Set<number>();
  // The lanes draw in once, when the first turns are there.
  const first = useRef(onFirst);
  first.current = onFirst;
  const draw = useCallback(
    (thread: HTMLElement) => {
      first.current?.();
      drawIn(thread, scroller.current ? { scope: scroller.current } : {});
    },
    [scroller],
  );
  const day = formatTime(new Date(app.now).toISOString()).slice(0, 10);
  const lang = language();
  // The questions that wait for you keep time with the thread (D-b9d3da): each stands where it was
  // asked, so what is said after it (a message sent, its reply) lands below it, at the foot, and
  // never out of view above it. «Te toca ahora» pins them over the thread and leads to the card.
  // A question newer than everything said, or with no time, stands last.
  const standing = [
    ...asked.map(({ item, leaving }) => ({
      at: Date.parse(item.asks?.at ?? ''),
      node: (
        <section className="hb-turn" data-k="asks" key={`a${item.id}`}>
          <Row
            lane="assistant"
            bodyKey={`a${item.id}`}
            fresh={fresh(`a${item.id}`)}
            leaving={leaving}
          >
            <div id={`hb-ask-${item.id}`} data-lit={litAsk === item.id || undefined}>
              <AskCard item={item} gone={!asks.some((each) => each.id === item.id)} />
            </div>
          </Row>
        </section>
      ),
    })),
    ...noteAsks.map((entry) => ({
      at: Date.parse(entry.asking?.at ?? ''),
      node: (
        <section className="hb-turn" data-k="note-asks" key={`n${entry.ref}`}>
          <Row lane="assistant" bodyKey={`n${entry.ref}`} fresh={fresh(`n${entry.ref}`)}>
            <div id={`hb-ask-${entry.ref}`} data-lit={litAsk === entry.ref || undefined}>
              <BandejaAsk entry={entry} onAnswered={() => onNoteAnswered?.()} />
            </div>
          </Row>
        </section>
      ),
    })),
    ...extras.map(({ key, at, node }) => ({
      at,
      node: <Fragment key={key}>{node}</Fragment>,
    })),
    // The assistant's session changed: one quiet line where it happened, asking and blocking nothing.
    ...takeovers.map((iso) => {
      const renewal = renewals.find(({ at }) => at === iso);
      return {
        at: Date.parse(iso),
        node:
          renewal && !renewal.back ? (
            <Renewed at={iso} key={`s${iso}`} />
          ) : (
            <p className="hb-system" key={`s${iso}`}>
              {renewal ? t('hablar.session.renewedBack') : sessionChanged(iso, app.now)}
            </p>
          ),
      };
    }),
    // A note carried orders for the agents: not followed, said once, with what it ordered. Its
    // words are the refiner's, data, on one line.
    ...noteOrders.map(({ ref, orders, at }) => ({
      at: Date.parse(at),
      node: (
        <p className="hb-system" data-k="note-orders" key={`o${ref}`}>
          {t('hablar.noteOrders', { ref, orders })}
        </p>
      ),
    })),
  ].sort((a, b) => (Number.isNaN(a.at) ? Infinity : a.at) - (Number.isNaN(b.at) ? Infinity : b.at));
  const upTo = (at: number): ReactNode[] => {
    const out: ReactNode[] = [];
    while (standing.length > 0 && standing[0] && standing[0].at < at) {
      const next = standing.shift();
      if (next) out.push(next.node);
    }
    return out;
  };
  // What the person sent while an answer is being written stands under it, as in any chat: the words
  // grow above and it does not move them.
  const under = ({ message }: RowOf): boolean =>
    writing &&
    message.author === 'person' &&
    !isTrace(message) &&
    !live.answers.includes(message.id) &&
    // One on its way is no part of an answer to what was already heard.
    ((message.sending === true && live.answers.length > 0) ||
      Date.parse(message.at) >= Date.parse(live.since));
  const later = drawnRows.filter(under);
  // One list, so a row keeps its element wherever it comes to stand.
  const thread: ReactNode[] = [];
  const entry = (row: RowOf) => {
    const begins = !begun.has(row.turn.root);
    begun.add(row.turn.root);
    thread.push(
      ...upTo(Date.parse(row.message.at)),
      <Said
        key={`row:${nameOf(row.message)}`}
        row={row}
        items={items}
        now={app.now}
        day={day}
        lang={lang}
        fresh={fresh}
        found={row.turn.root === found}
        begins={begins}
        {...does}
        hollow={stood}
        watched={row.message.id === taken.current}
      />,
    );
  };
  for (const row of drawnRows) if (!under(row)) entry(row);
  if (thinking !== undefined)
    thread.push(
      <section className="hb-turn" data-k="thinking" key="thinking">
        <Row lane="assistant" bodyKey={`t${thinking.root}`} fresh={fresh(`t${thinking.root}`)} busy>
          <Thinking progress={thinking} byHand={!direct} />
        </Row>
      </section>,
    );
  const next = later[0] ? Date.parse(later[0].message.at) : Number.POSITIVE_INFINITY;
  thread.push(...(later.length > 0 ? upTo(next) : standing.splice(0).map(({ node }) => node)));
  if (writing || permits.length > 0)
    thread.push(
      <section className="hb-turn" data-k="live" key="live">
        <Row
          lane="assistant"
          bodyKey={`l${live?.id}`}
          fresh={writing && fresh(`l${live?.id}`)}
          busy={writing && live.over === undefined}
        >
          {writing ? (
            <CutShort.Provider value={live?.over?.stopped === true}>
              <LiveReply asks={waiting.length > 0} onWritten={setWritten} />
            </CutShort.Provider>
          ) : null}
          {permits.map(({ item }) => (
            <Permission
              key={item.id}
              ask={item}
              gone={!waiting.some((each) => each.id === item.id)}
              under={writing}
            />
          ))}
        </Row>
      </section>,
    );
  for (const row of later) entry(row);
  thread.push(...standing.map(({ node }) => node));
  return (
    <div className="lanes hb-lanes" data-sides={sides}>
      <LaneInk ready={turns.length > 0} onDrawn={draw} />
      <RulesRead
        need={turns.some((turn) => turn.messages.some(aboutRule))}
        clash={turns.some((turn) => turn.messages.some((m) => m.asks === 'rule_clash'))}
      >
        {thread}
      </RulesRead>
    </div>
  );
}

const NO_ASKS: readonly LinkAsk[] = [];
