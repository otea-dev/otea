import {
  type CSSProperties,
  lazy,
  type RefObject,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { optionsNeedingWords } from '../../../../src/core/own-words.ts';
import { withoutDrawings } from '../../../../src/core/said-diagrams.ts';
import {
  type AnswerWords,
  type AssistantAnswer,
  postUnanswer,
  Refused,
  reopenDropped,
} from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { ShortText } from '../../components/ShortText.tsx';
import { Ticked } from '../../components/Ticked.tsx';
import { type Chip, foldBranch, splitQuestion, type Turn } from '../../conversation.ts';
import { t } from '../../i18n/i18n.ts';
import { AgentMark, Button, cleared, Swap, toast } from '../../kit/index.ts';
import { NodeGlyph } from '../../lanes/NodeGlyph.tsx';
import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { useAboveKeyboard } from '../../phone/above-keyboard.ts';
import type { Item } from '../../types.ts';
import { useDictation } from '../../voice/Dictation.tsx';
import { shortSaid } from '../detail/frame.ts';
import {
  askDraftKeyOf,
  draftStore,
  dropDraft,
  keepDraft,
  readAskDraft,
} from '../detail/note-draft.ts';
import { backToMessage, HOLD_FOOT, revealEnd } from './foot-watch.ts';

// The pictures of the diagram-style question, loaded only when it is on screen.
const StyleOptionPicture = lazy(() => import('../../diagram-live/StyleOptionPicture.tsx'));

// What a request produced, hanging from the assistant's reply: a branch of chips, each an item
// with its node as it looks now (working, queued, waiting for you, done), and the questions of
// agents that wait for your answer, answered in place.

// A look that changes restyles in place: the new node grows out of where the old one was, and its
// words swap; nothing moves and nothing blinks. Reduced motion: a 160 ms crossfade.
function useRestyle(node: RefObject<HTMLElement | null>, look: string) {
  const was = useRef(look);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the look changes
  useLayoutEffect(() => {
    if (was.current === look) return;
    was.current = look;
    const el = node.current;
    if (!el) return;
    if (reduced()) {
      el.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 160, easing: C.drift });
      return;
    }
    el.animate(
      [
        { opacity: 0, transform: 'scale(0.55)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 420, easing: C.glide },
    );
  }, [look]);
}

import { DraftKind } from '../../board-review/DraftKind.tsx';

function ItemChip({ chip }: { chip: Chip }) {
  const app = useApp();
  const glyph = useRef<HTMLSpanElement>(null);
  useRestyle(glyph, chip.look ?? 'draft');
  const body = (
    <>
      <span className="hb-nd" ref={glyph} aria-hidden="true">
        {chip.look ? <NodeGlyph look={chip.look} size={22} /> : <i className="hb-draft" />}
      </span>
      <span className="hb-id">{chip.id}</span>
      <span className="hb-ttl">{chip.title}</span>
      <DraftKind item={chip.id} />
      <Swap k={chip.state} className="hb-st" as="span">
        <span data-state={chip.state}>
          {chip.agent ? <AgentMark name={chip.agent} decorative /> : null}
          {t(chip.state, { first: chip.first ?? '' })}
        </span>
      </Swap>
    </>
  );
  // A board draft has no item to open yet: it is named, not linked.
  if (!chip.look) return <div className="hb-chip">{body}</div>;
  return (
    <button type="button" className="hb-chip" onClick={() => app.openItem(chip.id)}>
      {body}
    </button>
  );
}

// How long the fold takes to open (hablar.css `.hb-fold`), and a little more.
const FOLD_MS = 440;

// The lists the person opened, by their turn, each with the cards that stood in sight as it opened:
// they stay open while the page lives.
const openLists = new Map<string, readonly string[]>();

// The branch: it draws with ink from the reply down, a chip after another; a chip that comes later
// draws its own elbow when it arrives (`fresh`). Only a few cards stand in sight (`foldBranch`); the
// rest open above the one quiet button that ends the list, so the branch stays whole and nothing
// over the cards in sight moves.
export function Branch({
  turn,
  chips,
  fresh,
}: {
  turn: Turn;
  chips: readonly Chip[];
  fresh: (id: string) => boolean;
}) {
  const app = useApp();
  const at = `${app.project?.id ?? ''}:${turn.root}`;
  const [kept, setKept] = useState(() => openLists.get(at));
  const restId = useId();
  if (chips.length === 0) return null;
  const { shown, rest } = foldBranch(turn, chips, kept);
  const open = kept !== undefined;
  const label = open
    ? t('hablar.less')
    : shown.length === 0
      ? t('hablar.branch.all', { count: rest.length })
      : t('common.more', { count: rest.length });
  const toggle = (button: HTMLElement) => {
    const next = open ? undefined : shown.map((chip) => chip.id);
    if (next) openLists.set(at, next);
    else openLists.delete(at);
    const was = button.getBoundingClientRect().top;
    button.dispatchEvent(new CustomEvent(HOLD_FOOT, { bubbles: true }));
    // drawn at once: a list that closed is measured right after
    flushSync(() => setKept(next));
    if (!next) {
      backToMessage(button, was);
      return;
    }
    // The cards open above the button: once they have, «ver menos» is brought back into sight.
    const first = document.getElementById(restId)?.querySelector('li');
    if (!first) return;
    setTimeout(
      () => {
        if (button.isConnected && openLists.has(at)) revealEnd(button, first);
      },
      reduced() ? 0 : FOLD_MS,
    );
  };
  return (
    <>
      {shown.length === 0 ? null : <Leaves chips={shown} fresh={fresh} joined={open} />}
      {rest.length === 0 ? null : (
        <>
          <div className="hb-fold hb-rest" data-open={open ? '' : undefined}>
            <div
              id={restId}
              className="hb-branch-rest"
              aria-hidden={open ? undefined : true}
              inert={!open}
            >
              <Leaves chips={rest} fresh={() => false} />
            </div>
          </div>
          <button
            type="button"
            className="hb-toggle hb-branch-more"
            data-alone={!open && shown.length === 0 ? '' : undefined}
            aria-expanded={open}
            aria-controls={restId}
            // A page has many: the name says of what.
            aria-label={`${label}: ${t('hablar.branch')}`}
            onClick={(event) => toggle(event.currentTarget)}
          >
            {label}
          </button>
        </>
      )}
    </>
  );
}

// `joined`: more of the branch follows, so its line goes on past the last chip.
function Leaves({
  chips,
  fresh,
  joined = false,
}: {
  chips: readonly Chip[];
  fresh: (id: string) => boolean;
  joined?: boolean;
}) {
  return (
    <ul className="hb-branch" aria-label={t('hablar.branch')} data-joined={joined ? '' : undefined}>
      {chips.map((chip, position) => (
        <Leaf key={chip.id} chip={chip} position={position} fresh={fresh(chip.id)} />
      ))}
    </ul>
  );
}

// A chip on the branch. Whether it draws in is decided once, when it appears: a later render never
// takes its ink away half-way.
function Leaf({ chip, position, fresh }: { chip: Chip; position: number; fresh: boolean }) {
  const [draws] = useState(fresh);
  return (
    <li style={{ '--i': position } as CSSProperties} data-fresh={draws || undefined}>
      <ItemChip chip={chip} />
    </li>
  );
}

// An agent's question on an item the turn produced (otea ask): its options to tap, your own words,
// or the decision left to it. Answering is the item page's own write; the card says what you
// answered until the live feed takes the question away.
export function AskCard({ item, gone = false }: { item: Item; gone?: boolean }) {
  const app = useApp();
  const asks = item.asks;
  if (!asks) return null;
  return (
    <AskBody
      // A new question on the item is a new card: what was answered before is not this answer.
      key={asks.question}
      by={asks.by}
      about={item.id}
      text={asks.text}
      options={asks.options ?? []}
      recommended={asks.recommended}
      optionText={asks.optionText ?? []}
      drops={asks.drops ?? []}
      later={asks.later ?? []}
      joined
      gone={gone}
      // The card says what you answered, with its Deshacer, until the live feed takes the question.
      retract={() => postUnanswer(item.id)}
      // A tap on an option that drops the item is taken back by reopening it.
      reverts={() => () => reopenDropped(item.id)}
      send={(given) => app.answer(item.id, { ...given, question: asks.question })}
    />
  );
}

// The question a card is named by: its first sentence, a drawing said as words.
const askedName = (text: string) =>
  splitQuestion(withoutDrawings(text, t('live.diagram').toLowerCase())).lead;

// A question to you with its options to tap, your own words, or the decision left to whoever asked:
// what an item's question and a Bandeja entry's question both look like. `send` records the answer
// (the item's or the entry's own write); the card says what you answered until its question goes.
export function AskBody({
  by,
  about,
  text,
  options,
  recommended,
  gone = false,
  bare = false,
  action,
  optionText = [],
  drops = [],
  later = [],
  joined = false,
  pictured = false,
  personOnly = false,
  guide,
  withheld = [],
  makes = [],
  retract,
  dismiss,
  reverts,
  send,
  elsewhere,
}: {
  // A question of another project, answered from Te toca of every project: its draft is kept as
  // that project's, and what is said of its answer names it.
  elsewhere?: { id: string; name: string };
  by: string;
  // What it is about: the item's id, the entry's.
  about: string;
  text: string;
  options: readonly string[];
  recommended: number | undefined;
  gone?: boolean;
  // Only the buttons: the question is the words just above (the assistant's own question).
  bare?: boolean;
  // The question sends an item back for you when you tap its first option, with this note: the card
  // shows the note, lets you edit it, and never leaves the decision to the assistant.
  action?: { kind: 'send_back' | 'drop' | 'return'; item: string; note: string; to: string };
  // The numbers (from 1) of the options that need your own words: tapping one opens the text box
  // instead of answering at once.
  optionText?: readonly number[];
  // The numbers (from 1) of the options whose tap drops the item: said on the button, and no Deshacer
  // after it (the tap already did what it says).
  drops?: readonly number[];
  // The numbers (from 1) of the options whose tap sets the item aside for later: said on the button,
  // and no Deshacer after it either (Retomar takes the item up again).
  later?: readonly number[];
  // The answer to an option that needs words goes as one text (the option, a dash, your words): an
  // item's question and a note's have no field for what you add to an option.
  joined?: boolean;
  // The question of how the person likes their diagrams: each answer is shown drawn.
  pictured?: boolean;
  // Only the person decides this one: it is never left to the assistant (a rule it proposes).
  personOnly?: boolean;
  // The name the on-screen guide lights this card by.
  guide?: string;
  // The numbers (from 1) of the options this browser cannot answer (the rules of all your projects,
  // from the phone): not offered, so none is a tap that is refused.
  withheld?: readonly number[];
  // The numbers (from 1) of the options whose tap makes a task: no Deshacer after it, which the
  // server would refuse (the task is dropped on its board).
  makes?: readonly number[];
  // Takes the answer back (Deshacer), while the assistant has not heard it: the question asks again.
  retract?: () => Promise<void>;
  // «Ya no hace falta»: puts the assistant's own question away (core/conversation.ts canPutAway).
  dismiss?: (() => Promise<void>) | undefined;
  // What a tap that moves the item does (the first option of a card, an option that drops) can be
  // undone with: called just before that tap is sent, it reads where the item stands and returns
  // what puts it back (Deshacer), which the toast of the tap offers.
  reverts?: () => () => Promise<void>;
  send: (given: AnswerWords) => Promise<void>;
}) {
  const app = useApp();
  // The words not sent yet are kept on this browser, so a page that loads again opens the box as it
  // was left (D-aceba0): which option they explain, and what was written.
  const project = elsewhere?.id ?? app.project?.id ?? '';
  const askAt = askDraftKeyOf(project, about, text);
  const named = (words: string) => (elsewhere ? `${elsewhere.name} · ${words}` : words);
  const failKey = elsewhere ? `answer:${elsewhere.id}` : 'answer';
  // A card of the person's rules refused elsewhere: said of the rules, not of the settings.
  const failed = (error: unknown) =>
    toast({
      msg: named(
        personOnly && error instanceof Refused && error.kind === 'desk_only'
          ? t('rules.said.clashOnComputer')
          : error instanceof Error
            ? error.message
            : String(error),
      ),
      fail: failKey,
    });
  const [kept] = useState(() => readAskDraft(draftStore(), askAt));
  const [free, setFree] = useState<string | null>(kept?.words ?? null);
  // Writing an answer of your own on a phone: its box stands over the keyboard, as the one at the foot.
  const own = useRef<HTMLDivElement>(null);
  useAboveKeyboard(own, app.phone && free !== null, true);
  // On a phone the answer can be spoken into its box.
  const freeBox = useRef<HTMLTextAreaElement>(null);
  const voice = useDictation({
    field: freeBox,
    box: askAt,
    disabled: !app.phone,
    onText: (change) => setFree((was) => change(was ?? '')),
  });
  // The options that need your words: the ones marked, and any that promises them (a label that
  // says «te escribo…» is never sent as it reads).
  // The first option of a card that acts does what it says: its note has a box of its own.
  const words = optionsNeedingWords(options, optionText).filter((n) => !(action && n === 1));
  // The option picked that needs words: the text box is its explanation.
  const [picked, setPicked] = useState<number | null>(kept?.picked ?? null);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (project === '') return;
    if (said === null && free !== null && free.trim() !== '')
      keepDraft(draftStore(), askAt, JSON.stringify({ picked, words: free }));
    else dropDraft(draftStore(), askAt);
  }, [project, askAt, said, free, picked]);
  const [busy, setBusy] = useState(false);
  const blocked = busy || gone || app.sync.offline || !app.session.canWrite;
  const answer = (given: AssistantAnswer, shown: string) => {
    // Only offered where `dismiss` is.
    const go = 'dismiss' in given ? dismiss?.() : send(given);
    if (go === undefined) return;
    setBusy(true);
    // The tap that moves the item for you: what it did can be taken back by moving it again.
    const moves =
      'option' in given && (drops.includes(given.option) || (action && given.option === 1));
    const putBack = moves ? reverts?.() : undefined;
    go.then(
      () => {
        cleared(failKey);
        setSaid(shown);
        if (moves) {
          if (putBack === undefined) return;
          toast({
            msg: named(shortSaid(shown, 44)),
            undo: () =>
              void putBack().then(
                () => setSaid(t('hablar.ask.undone', { item: action?.item ?? about })),
                failed,
              ),
          });
          return;
        }
        if (
          retract === undefined ||
          action ||
          ('option' in given && (later.includes(given.option) || makes.includes(given.option)))
        )
          return;
        toast({
          msg: named(shortSaid(shown, 44)),
          undo: () =>
            void retract().then(() => {
              setSaid(null);
              setBusy(false);
              setFree(null);
              setPicked(null);
            }, failed),
        });
      },
      (error: unknown) => {
        setBusy(false);
        failed(error);
      },
    );
  };
  // What your own words are sent as.
  const give = () => {
    const mine = free?.trim() ?? '';
    if (blocked || mine === '') return;
    if (picked !== null)
      return answer(
        // The assistant's question takes the option and what you add apart; an item's or a note's
        // takes them as one text.
        joined
          ? { text: `${options[picked - 1] ?? ''} — ${mine}` }
          : { option: picked, explain: mine },
        t('hablar.ask.answered', { text: `${options[picked - 1] ?? ''} — ${mine}` }),
      );
    if (action)
      return answer(
        { option: 1, note: mine },
        t('hablar.ask.answered', { text: options[0] ?? '' }),
      );
    return answer({ text: mine }, t('hablar.ask.answered', { text: mine }));
  };
  const sendOwn = voice.sends(give);
  // Beside a microphone the send stands last, the microphone before it.
  const cancelOwn = (
    <button
      type="button"
      onClick={() => {
        voice.cancel();
        setFree(null);
        setPicked(null);
      }}
    >
      {t('common.cancel')}
    </button>
  );
  return (
    // A fieldset is a group: its accessible name is the question the buttons answer, by its first
    // sentence (the whole of a long one is read in the page, not at every focus), and what it is
    // about when it is about something: three «¿Cómo seguimos?» are three names.
    <fieldset
      className="hb-ask"
      aria-label={about ? `${askedName(text)} · ${about}` : askedName(text)}
      data-answered={said !== null ? '' : undefined}
      data-bare={bare ? '' : undefined}
      data-guide={guide}
      data-guide-open={guide ? '' : undefined}
    >
      {bare ? null : (
        <>
          <div className="hb-who">
            <AgentMark name={by} decorative />
            <span>
              {t('sheet.qa.asks', { agent: by })} · {about}
            </span>
          </div>
          <ShortText text={text} leadClass="hb-q" question />
        </>
      )}
      {said !== null || gone ? (
        <p className="hb-said">
          <Ticked text={said ?? t('hablar.ask.gone')} />
        </p>
      ) : (
        <>
          {action ? (
            <p className="hb-does">
              {action.kind === 'drop'
                ? t(action.to === '' ? 'hablar.act.does.drop' : 'hablar.act.does.dropAs', {
                    item: action.item,
                    to: action.to,
                  })
                : t('hablar.act.does', { item: action.item, to: action.to })}
            </p>
          ) : null}
          {action && free === null ? (
            <blockquote className="hb-note" aria-label={t('hablar.act.note')}>
              {action.note}
            </blockquote>
          ) : null}
          {options.length > 0 && !(action && free !== null) && picked === null ? (
            <div className="hb-opts" data-pictures={pictured ? '' : undefined}>
              {options.map((text, index) =>
                withheld.includes(index + 1) ? null : (
                  <button
                    key={text}
                    type="button"
                    className="hb-opt"
                    data-rec={recommended === index + 1 ? '' : undefined}
                    data-words={words.includes(index + 1) ? '' : undefined}
                    disabled={blocked}
                    onClick={() => {
                      // An option that needs your words opens the box: nothing is sent yet.
                      if (words.includes(index + 1)) {
                        setPicked(index + 1);
                        setFree('');
                        return;
                      }
                      answer({ option: index + 1 }, t('hablar.ask.answered', { text }));
                    }}
                  >
                    {pictured ? (
                      <Suspense fallback={null}>
                        <StyleOptionPicture option={text} />
                      </Suspense>
                    ) : null}
                    <span>
                      <Ticked text={text} />
                    </span>
                    {recommended === index + 1 ? (
                      <span className="hb-rec">{t('pick.recommended')}</span>
                    ) : null}
                    {drops.includes(index + 1) ? (
                      <span className="hb-rec">{t('pick.drops')}</span>
                    ) : null}
                    {later.includes(index + 1) ? (
                      <span className="hb-rec">{t('pick.later')}</span>
                    ) : null}
                  </button>
                ),
              )}
            </div>
          ) : null}
          {free === null ? (
            <div className="hb-foot">
              {action ? (
                <button type="button" disabled={blocked} onClick={() => setFree(action.note)}>
                  {t('hablar.act.edit')}
                </button>
              ) : (
                <>
                  <button type="button" disabled={blocked} onClick={() => setFree('')}>
                    {t('hablar.ask.other')}
                  </button>
                  {personOnly ? null : (
                    <button
                      type="button"
                      disabled={blocked}
                      onClick={() => answer({ delegate: true }, t('sheet.qa.delegated'))}
                    >
                      {t('sheet.qa.delegate')}
                    </button>
                  )}
                  {dismiss ? (
                    <button
                      type="button"
                      disabled={blocked}
                      onClick={() => answer({ dismiss: true }, t('hablar.ask.putAway'))}
                    >
                      {t('hablar.ask.notNeeded')}
                    </button>
                  ) : null}
                </>
              )}
            </div>
          ) : (
            <div className="hb-own" ref={own}>
              {picked === null ? null : (
                <p className="hb-does">
                  {t('hablar.ask.explain', { text: options[picked - 1] ?? '' })}
                </p>
              )}
              <textarea
                ref={freeBox}
                rows={2}
                value={free}
                aria-label={action ? t('hablar.act.note') : t('hablar.ask.other')}
                placeholder={t('sheet.qa.placeholder')}
                onChange={(event) => setFree(event.target.value)}
              />
              <div className="hb-foot">
                {voice.button ? cancelOwn : null}
                {voice.button}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={blocked || (free.trim() === '' && !voice.listening) || voice.closing}
                  onClick={sendOwn}
                >
                  {voice.closing
                    ? t('voice.sending')
                    : action
                      ? t(action.kind === 'drop' ? 'hablar.act.send.drop' : 'hablar.act.send', {
                          item: action.item,
                        })
                      : t('sheet.qa.send')}
                </Button>
                {voice.button ? null : cancelOwn}
              </div>
              {voice.box}
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
