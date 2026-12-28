import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { optionsNeedingWords } from '../../../../src/core/own-words.ts';
import { type AnswerWords, refusalOf } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { ShortText } from '../../components/ShortText.tsx';
import { mayTryAgain, TryAgain } from '../../components/TryAgain.tsx';
import { Unheard } from '../../components/Unheard.tsx';
import { mainPath } from '../../derive/path.ts';
import { agoText, leaseLeftText } from '../../derive/when.ts';
import { t, tx } from '../../i18n/i18n.ts';
import { Button, Icon, MenuItem, MenuLabel, MenuNote, Pop, Swap } from '../../kit/index.ts';
import type { Look } from '../../lanes/looks.ts';
import { assistantHereNow, handsToAgent, hearing, unheard } from '../../listening.ts';
import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { parseOptions } from '../../options.ts';
import { OrbBand } from '../../orb/OrbBand.tsx';
import { keepInView } from '../../phone/keep-in-view.ts';
import { statusWord } from '../../presence.ts';
import type { ItemView, TypeView } from '../../types.ts';
import { useDictation } from '../../voice/Dictation.tsx';
import type { PressHow } from './caution.ts';
import { closerOf, type Facts } from './facts.ts';
import { reopenedToastOf, resumedToastOf, stuckToastOf, toastOf } from './frame.ts';
import { decisionHeld, dropDecision, holdDecision, keepFocusFrom } from './item-motion.ts';
import { type Lands, type MoveChoice, type MovePlan, moveSaysOf } from './moves.ts';
import {
  answerDraftKeyOf,
  draftStore,
  dropDraft,
  keepDraft,
  pickDraftKeyOf,
  readDraft,
} from './note-draft.ts';
import { PickForm, type PickMade } from './PickForm.tsx';
import type { Pick } from './pick.ts';
import { ReviewNotices } from './ReviewNotices.tsx';
import type { ReviewNotice } from './review-notices.ts';
import { ApproveButton, ASK_MS, BarStatus, useHeldKey } from './v2/DecisionBar.tsx';
import { WaitingOnBar } from './WaitingOnBar.tsx';

// The moves and what stands in for them (SPEC §10.3, mock:2689-2702): the moves with the line that
// says what the hovered one does; a question answered in place; the stuck item's commands; Retomar
// on an item an agent set aside; the dashed block of a move waiting for children; the receipt of an
// agent's or a closed item's turn.
// When the item changes, the old block and the new are both present while one leaves and the other
// arrives, and the box's height glides (mock:3150-3162).

export type ActsMode = 'moves' | 'pick' | 'qa' | 'stuck' | 'aside' | 'wait' | 'receipt' | 'read';

export function actsModeOf(o: {
  look: Look;
  canWrite: boolean;
  question: boolean;
  plan: MovePlan;
  // An agent's question waits for your answer (otea ask): answered in place, with no move.
  asks?: boolean;
  // An agent set it aside for later (P7-R3-1): Retomar takes it up again.
  aside?: boolean;
  // The PC does not answer: the session cannot act, but an agent's question it kept still shows,
  // to answer once the PC is back (TS-31).
  offline?: boolean;
}): ActsMode {
  if (!o.canWrite) return o.offline && o.look === 'yours' && o.asks ? 'qa' : 'read';
  if (o.aside && (o.look === 'queued' || o.look === 'waiting' || o.look === 'stuck'))
    return 'aside';
  if (o.look === 'yours') {
    if (o.asks) return 'qa';
    if (o.question && o.plan.quiet.some((c) => c.kind === 'sendback')) return 'qa';
    if (!o.plan.primary && o.plan.quiet.some((c) => c.blocked)) return 'wait';
    return 'moves';
  }
  if (o.look === 'stuck') return 'stuck';
  if (o.look === 'waiting') return 'wait';
  return 'receipt';
}

type ActsProps = {
  item: ItemView;
  type: TypeView | undefined;
  facts: Facts;
  // Who the standfirst already said did a done item: an agent's name, or null for the person. The
  // receipt then does not say the same one closed it.
  didIt?: string | null | undefined;
  look: Look;
  plan: MovePlan;
  mode: ActsMode;
  word: (state: string) => string;
  notesOpen: MoveChoice | null;
  onNotes: (choice: MoveChoice, button: HTMLButtonElement) => void;
  // On a Studio board: one "Descartar…" opens the motives dialog instead of a button per state,
  // and a move the board refuses (Aprobar while a wait no longer holds) says why instead.
  onDrop?: (() => void) | undefined;
  refuse?: ((choice: MoveChoice) => string | null) | undefined;
  // A move that is allowed but worth a second look (Aprobar with an "at least N of" group short),
  // asked by the sheet (useCaution) so the reader and this page share it: `ask` presses the move
  // and says the line while it waits for a second press; `warning` is the line standing now.
  ask?: ((choice: MoveChoice, how?: PressHow) => string | null) | undefined;
  warning?: string | undefined;
  // On a Studio board: the agent and round a way back lands on.
  back?: ((state: string) => Lands) | undefined;
  // While an agent does the step: «Dejar una nota» in the receipt's place, and the line that says
  // what it does.
  note?: LeaveNote | undefined;
  // Under the moves, when review comments would stay as notes of the round: one line, never a
  // hold on Aprobar.
  staying?: string | undefined;
  // Beside Aprobar: what the person should know before it (the attached diff is not what lands,
  // what the assistant advised). Advice and warnings, never a hold on the move.
  notices?: readonly ReviewNotice[] | undefined;
  // The redesigned page's decision bar (harness only): the files of the round not opened yet, and a
  // note that stands with the notices (a round that only merges main in).
  unseen?: { n: number; total: number; unshown?: number } | undefined;
  barExtra?: ReactNode;
  // With the rounds compared: which of them the moves act on.
  acting?: string | undefined;
  // The notes left while reviewing, which go with no send-back.
  barNotes?: number | undefined;
  // Parts the step requires that nothing was attached to, counted in the bar's status.
  required?: number | undefined;
  // What the bar's status says while Aprobar asks (what was not done, short), and how to let the
  // question settle back.
  askingLine?: string | undefined;
  settle?: (() => void) | undefined;
  // A board draft that waits to be read: where Studio opens it. It takes the main button's place and
  // only opens.
  reviewDraft?: string | undefined;
  // The draft a Pedido asked for is gone, the Pedido still open: the bar says so.
  gone?: boolean | undefined;
  // Reviewing an item that carries options (mode 'pick'): the options and the ways on, named for
  // the pick; `plan` then holds the rest (the send-backs, the closes).
  pick?: { pick: Pick; ways: MoveChoice[] } | undefined;
  // The desk's place at the foot of the sheet where the moves are kept in reach while the person
  // reads below them, and only once they scrolled out of sight. None on the phone, which has its dock.
  dock?: HTMLElement | null | undefined;
};

export type LeaveNote = {
  open: boolean;
  says: ReactNode;
  onToggle: (button: HTMLButtonElement) => void;
};

// Both blocks present while one leaves and the other arrives; the height glides 440 settle, and the
// blocks below it follow (mock:3150-3162). A decision answered here leaves as its own movement
// (item-motion.ts), so no second copy of it fades beside that one.
function ActsBox({ k, item, children }: { k: string; item: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const cur = useRef<HTMLDivElement>(null);
  const last = useRef<{ k: string; html: string; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const now = cur.current;
    if (!el || !now) return;
    const before = last.current;
    last.current = { k, html: now.innerHTML, h: el.offsetHeight };
    if (!before || before.k === k) return;
    if (reduced()) {
      now.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 160, easing: C.drift });
      return;
    }
    if (!(before.k.startsWith('qa:') && decisionHeld(item))) {
      const old = document.createElement('div');
      old.innerHTML = before.html;
      old.setAttribute('aria-hidden', 'true');
      old.setAttribute('inert', '');
      Object.assign(old.style, {
        position: 'absolute',
        left: '0',
        right: '0',
        top: '0',
        pointerEvents: 'none',
      });
      el.appendChild(old);
      old
        .animate(
          [
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: 'translateY(-4px)' },
          ],
          { duration: 260, easing: C.glide, fill: 'forwards' },
        )
        .finished.then(
          () => old.remove(),
          () => old.remove(),
        );
    }
    now.animate(
      [
        { opacity: 0, transform: 'translateY(6px)', filter: 'blur(1px)' },
        { opacity: 1, transform: 'none', filter: 'blur(0px)' },
      ],
      { duration: 380, delay: 60, easing: C.glide, fill: 'backwards' },
    );
    const h1 = el.offsetHeight;
    if (Math.abs(h1 - before.h) > 1) {
      el.animate([{ height: `${before.h}px` }, { height: `${h1}px` }], {
        duration: 440,
        easing: C.settle,
      });
      const sheet = el.closest('.sheet-in');
      const below = [
        sheet?.querySelector('.d-said'),
        sheet?.querySelector('.d-details'),
        sheet?.querySelector('.d-main'),
      ].filter((x): x is Element => !!x && getComputedStyle(x).gridColumnStart !== '2');
      for (const x of below)
        x.animate([{ transform: `translateY(${before.h - h1}px)` }, { transform: 'none' }], {
          duration: 440,
          easing: C.settle,
        });
    }
  });
  return (
    <div className="acts" data-c data-k={k} ref={box}>
      <div ref={cur}>{children}</div>
    </div>
  );
}

function SaysLine({ text }: { text: { verb: string; state: string; tail: string } | null }) {
  const k = text ? `${text.verb}|${text.state}|${text.tail}` : '';
  return (
    <Swap k={k} as="div" className="movesays" dy={3} outT={200} inT={300} inDelay={40}>
      {text ? (
        <>
          {text.verb} <b>→ {text.state}</b> · {text.tail}
        </>
      ) : (
        ' '
      )}
    </Swap>
  );
}

// The box's label: "Or in your own words" after the options it is an alternative to; with no
// options, just the answer.
export function freeAnswerLabel(options: boolean): string {
  return options ? t('sheet.qa.free') : t('sheet.qa.answer');
}

export function Acts({
  item,
  type,
  facts,
  didIt,
  look,
  plan,
  mode,
  word,
  notesOpen,
  onNotes,
  onDrop,
  refuse,
  ask,
  warning = '',
  back,
  note,
  staying,
  notices,
  unseen,
  barExtra,
  acting,
  barNotes,
  required,
  askingLine,
  settle,
  reviewDraft,
  gone,
  pick,
  dock,
}: ActsProps) {
  const app = useApp();
  // The decision is always in sight (SPEC M3): a bar at the pane's foot (`dock`), whatever the page shows.
  // The question in Aprobar's label settles back after a few seconds (and when the focus leaves).
  const asked = !!warning;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one timer for each question asked
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => settle?.(), ASK_MS);
    return () => clearTimeout(timer);
  }, [asked, warning]);
  const [pointed, setPointed] = useState<MoveChoice | null>(null);
  const [reassign, setReassign] = useState<HTMLButtonElement | null>(null);
  const [stuckSays, setStuckSays] = useState<'resume' | 'reassign'>('resume');
  const [opt, setOpt] = useState<string | null>(null);
  // The answer typed and not sent, kept per item until it goes: Android Back closed the page and
  // lost it (P6-R3-6).
  const answerKey = answerDraftKeyOf(item.id);
  const [free, setFreeText] = useState(() => readDraft(draftStore(), answerKey));
  useEffect(() => setFreeText(readDraft(draftStore(), answerKey)), [answerKey]);
  // The hand-in on screen when the answer was begun, for one that goes as a move: typing it takes
  // a while, and a later hand-in is not what was answered.
  const begun = useRef<{ key: string; on: string | undefined } | null>(null);
  const beganTyping = () => {
    if (begun.current?.key !== answerKey) begun.current = { key: answerKey, on: item.handIn };
  };
  const setFree = (text: string) => {
    // Erased with no option picked, nothing is begun any more: the next words are of what is shown
    // then.
    if (text === '' && !opt) begun.current = null;
    else beganTyping();
    setFreeText(text);
    keepDraft(draftStore(), answerKey, text);
  };
  // While the answer is typed: its send row kept above the phone's keyboard (DR3-15).
  const sendRow = useRef<HTMLDivElement>(null);
  const following = useRef<(() => void) | null>(null);
  const freeBox = useRef<HTMLTextAreaElement>(null);
  // The question's block, which gathers once its answer stands in the data. The callback is one for
  // good, so what it returns runs only as the block leaves.
  const qa = useRef<HTMLElement | null>(null);
  const qaBlock = useCallback((node: HTMLElement | null) => {
    qa.current = node;
    if (!node) return;
    return () => {
      qa.current = null;
      keepFocusFrom(node);
    };
  }, []);
  useEffect(() => () => following.current?.(), []);
  // On a phone the answer can be spoken into its box (the desk's sheet has the system's dictation).
  const voice = useDictation({
    field: freeBox,
    // Named by the question asked (or the step, where it is a move's words): another one is
    // another box.
    box: `answer:${item.id}:${item.asks?.question ?? item.state}`,
    disabled: !app.phone,
    onText: (change) => {
      beganTyping();
      setFreeText((was) => {
        const next = change(was);
        keepDraft(draftStore(), answerKey, next);
        return next;
      });
    },
  });
  const agent = facts.agent;
  const says = (c: MoveChoice | null) =>
    c ? moveSaysOf(c, { agent, round: facts.round, word, back }) : null;
  // Approving where Otea lands what is approved hands the item to Otea, not to an agent: nobody has
  // to be listening, so «no agent is connected» is not said beside it (an agent only comes in if
  // Otea cannot land it, and the page says so then).
  const oteaNext = (c: { move: { turn: string } }) => {
    const choice = c as MoveChoice;
    const lands = choice.kind === 'approve' ? back?.(choice.move.to) : undefined;
    return lands?.byOtea === true && lands.lands !== undefined && lands.unchanged !== true;
  };

  const [refused, setRefused] = useState<{ k: string; text: string } | null>(null);
  // A refusal stands until the item changes (a field filled, a move).
  const refusalKey = `${item.id}:${item.state}:${item.updatedAt}`;
  // A move on its way takes no second send.
  const going = useRef(false);
  // A move Otea refuses says so in the page's words, never as an error nobody sees.
  const make = (c: MoveChoice, reason = '', made?: PickMade) => {
    if (going.current) return;
    going.current = true;
    const kind = c.deliver
      ? 'deliver'
      : c.move.closes === 'done' && c.kind !== 'own'
        ? 'close'
        : c.kind;
    const k = refusalKey;
    const choice = made
      ? { option: made.option, ...(made.comment ? { comment: made.comment } : {}) }
      : undefined;
    app
      .move(
        item.id,
        c.move.to,
        reason,
        toastOf(kind, item.title, word(c.move.to)),
        choice,
        made?.on,
      )
      .then(
        () => {
          if (made) dropDraft(draftStore(), pickDraftKeyOf(item.id));
        },
        (error: unknown) => {
          if (made) keepDraft(draftStore(), pickDraftKeyOf(item.id), made.comment);
          setRefused({ k, text: refusalOf(error, t('sheet.refused')) });
        },
      )
      .finally(() => {
        going.current = false;
      });
  };
  // A move that did not go: said in the bar, in sight at any height.
  const refusal = refused?.k === refusalKey ? refused.text : '';
  const refusedNow = refusal || warning;
  // Keys held down and the clicks of a double-click are no second press of a held move.
  const keys = useHeldKey();
  const how = (e: { detail: number }): PressHow => ({ detail: e.detail, held: keys.held() });
  const choose = (c: MoveChoice, button: HTMLButtonElement, by?: PressHow) => {
    const no = refuse?.(c);
    if (no) {
      setRefused({ k: refusalKey, text: no });
      return;
    }
    // Held for a second press: its line stands in `warning`.
    if (ask?.(c, by)) return;
    if (c.move.reasonRequired) onNotes(c, button);
    else make(c);
  };
  const hover = (c: MoveChoice) => ({
    onMouseEnter: () => setPointed(c),
    onFocus: () => setPointed(c),
  });
  const btn = (c: MoveChoice, variant: 'primary' | 'quiet' | 'text') => (
    <Button
      key={`${c.kind}:${c.move.to}`}
      variant={variant}
      className={notesOpen === c || notesOpen?.move.to === c.move.to ? 'on' : undefined}
      disabled={!!c.blocked}
      aria-expanded={c.move.reasonRequired ? notesOpen?.move.to === c.move.to : undefined}
      data-move={c.move.to}
      onClick={(e) => choose(c, e.currentTarget, how(e))}
      {...keys.props}
      {...hover(c)}
    >
      {c.label}
    </Button>
  );
  const closeAs = onDrop ? (
    <>
      <span className="vr" />
      <Button size="sm" onClick={onDrop}>
        {t('bi.drop.open')}
      </Button>
    </>
  ) : plan.close.length > 0 ? (
    <>
      <span className="vr" />
      <span className="closeas">{t('sheet.move.closeAs')}</span>
      {plan.close.map((c) => btn(c, 'text'))}
    </>
  ) : null;

  // A live lease the person frees (a subagent that ended still holding it): back to the queue of
  // its step, and the agent that held it claims it again before it writes.
  const freeable = look === 'working' && item.lease ? item.lease.holder : null;
  const freeState = word(item.state);
  const freeSays = freeable ? t('sheet.says.free', { agent: freeable, state: freeState }) : '';
  const freeButton = freeable ? (
    <Button
      variant="text"
      data-free=""
      title={freeSays}
      onClick={() =>
        void app.restart(item.id, stuckToastOf({ title: item.title, state: freeState }))
      }
    >
      {t('sheet.receipt.free')}
    </Button>
  ) : null;

  // «Dejar una nota» while an agent does the step, or stands aside from it.
  const leaveButton = note ? (
    <Button
      variant="quiet"
      className={note.open ? 'on nt-leave' : 'nt-leave'}
      data-guide="leave-note"
      aria-expanded={note.open}
      onClick={(e) => note.onToggle(e.currentTarget)}
    >
      <Icon name="note" />
      {t('notes.leave')}
    </Button>
  ) : null;

  // Nobody waits in otea wait: what the person does here, handed to an agent, waits for one, or
  // for one at work to wait again (P7-R2-9).
  const heard = hearing(app.agents, app.all, app.now, item.collection, assistantHereNow(app), item);
  // The move in view: the one the person opened (a send-back's notes) or points at, else the first.
  // The notice stands beside it and beside the first: a review whose Aprobar closes the item says
  // nothing of listening until the person goes for Devolver.
  const focus = (first: MoveChoice | null) => notesOpen ?? pointed ?? first;
  const oteaOrPersonNext = item.landingBy !== undefined && item.landingBy.by !== 'agent';

  // The PC does not answer: what cannot be done now waits for it, never the desk's sign-in (TS-31).
  const offline = app.sync?.offline === true;
  // Offline, the page and the list are copies kept at two times: when the list has this item further
  // on, the page says it is the older one rather than contradict it (D-03cf35).
  const older =
    offline &&
    app.all.some(
      (other) =>
        other.id === item.id &&
        (other.state !== item.state || Date.parse(other.updatedAt) > Date.parse(item.updatedAt)),
    );
  let body: ReactNode = null;
  if (mode === 'read') {
    body = (
      <p className="receipt">
        {item.archived
          ? t('detail.archived', { board: item.archived.board })
          : offline
            ? t(older ? 'detail.offlineOlder' : 'detail.offline')
            : tx('detail.readOnly', { command: <code>otea open</code> })}
      </p>
    );
  } else if (mode === 'moves') {
    const first = plan.primary ?? plan.quiet[0] ?? plan.close[0] ?? null;
    // Where Otea, or the person, is the next step of what was approved (it could not add it: the person
    // settles it, or the remote makes it wait), no agent is next: listening is said only beside a move
    // the person points at that does hand it to one (a send-back), never beside the first.
    const agentNext = oteaOrPersonNext || reviewDraft ? [focus(null)] : [first, focus(first)];
    // Only a link: the draft is published, or not, on the page it opens.
    const review = reviewDraft ? (
      <a className="btn primary iv2-approve" href={reviewDraft}>
        {t('bi.request.review')}
      </a>
    ) : null;
    // Where the decision bar stands: it is there only with a move to hold.
    const bar = plan.primary || plan.quiet.length > 0 || review ? dock : null;
    body = (
      <>
        {mayTryAgain(item) ? <TryAgain item={item} /> : null}
        {acting && !dock ? <p className="said">{acting}</p> : null}
        {/* The decision is the bar's alone where there is one (the desk): Devolver and Aprobar stand
            once, at the pane's foot. What stays in the page is the other ways (closing as, drop). */}
        {!dock ? (
          <div className="actions" data-guide="review-acts">
            {plan.primary ? btn(plan.primary, 'primary') : null}
            {plan.quiet.map((c) => btn(c, 'quiet'))}
            {review}
            {closeAs}
          </div>
        ) : closeAs ? (
          <div className="actions more">{closeAs}</div>
        ) : null}
        {bar
          ? createPortal(
              <OrbBand className="decide iv2-bar" data-guide="review-acts">
                <fieldset
                  className="iv2-bar-in"
                  aria-label={t('iv2.decision')}
                  onBlur={(e) => {
                    // The question settles when the focus leaves the bar.
                    if (warning && !e.currentTarget.contains(e.relatedTarget as Node)) settle?.();
                  }}
                >
                  {/* A changed file is named where Aprobar is pinned, as in the phone's dock: the
                      page's own notice can be a screen away. */}
                  <ReviewNotices
                    item={`${item.id}~pinned`}
                    notices={(notices ?? []).filter((n) => n.key === 'altered')}
                    className="iv2-b-changed"
                  />
                  <BarStatus
                    item={item.id}
                    notes={barNotes}
                    required={required}
                    reason={plan.primary?.blocked}
                    unseen={unseen}
                    asking={warning ? askingLine : undefined}
                    refused={refusal || undefined}
                    say={gone ? t('bi.request.gone') : undefined}
                    said={refusedNow || undefined}
                    notices={notices ?? []}
                    extra={barExtra}
                  />
                  {acting ? <p className="iv2-b-acting">{acting}</p> : null}
                  <div className="iv2-bar-btns">
                    {plan.quiet.map((c) => btn(c, 'quiet'))}
                    {plan.primary ? (
                      <ApproveButton
                        label={
                          warning
                            ? t('iv2.ask.any', { action: plan.primary.label })
                            : plan.primary.label
                        }
                        asking={!!warning}
                        disabled={!!plan.primary.blocked}
                        data-move={plan.primary.move.to}
                        onClick={(e) => choose(plan.primary as MoveChoice, e.currentTarget, how(e))}
                        {...keys.props}
                        {...hover(plan.primary)}
                      />
                    ) : null}
                    {review}
                  </div>
                </fieldset>
              </OrbBand>,
              bar,
            )
          : null}
        {/* Beside «Review the board», what a move does is said only of the one pointed at. */}
        <SaysLine text={says(pointed ?? (review ? null : first))} />
        <ReviewNotices item={item.id} notices={notices ?? []} />
        {staying && !refusedNow ? <p className="said">{staying}</p> : null}
        {/* A refusal the bar shows and tells is not said again here; the question asked before
            Aprobar still is an alert, the bar showing it short. */}
        {refusedNow && !(refusal && bar) ? (
          <p className={bar ? 'said warn visually-hidden' : 'said warn'} role="alert">
            {refusedNow}
          </p>
        ) : null}
        {heard && handsToAgent(agentNext, oteaNext) && !refusedNow ? (
          <Unheard hearing={heard} />
        ) : null}
      </>
    );
  } else if (mode === 'pick' && pick) {
    body = (
      <PickForm
        pick={pick.pick}
        ways={pick.ways}
        handIn={item.handIn}
        draftKey={pickDraftKeyOf(item.id)}
        onChoose={(way, made, by) => {
          const no = refuse?.(way);
          if (no) setRefused({ k: refusalKey, text: no });
          else if (ask?.(way, by)) return false;
          else make(way, '', made);
          return undefined;
        }}
        says={(way, option) => {
          const line = says(way);
          return line ? (
            <SaysLine text={{ ...line, verb: t('pick.verb', { option: option ?? '' }) }} />
          ) : null;
        }}
      >
        {plan.quiet.length > 0 || closeAs ? (
          <div className="actions more">
            {plan.quiet.map((c) => btn(c, 'quiet'))}
            {closeAs}
          </div>
        ) : null}
        <ReviewNotices item={item.id} notices={notices ?? []} />
        {/* No decision bar here: what was not seen is said once, in the bar's words, and the
            question asked on a press takes its place. */}
        {unseen && unseen.n > 0 && !refusedNow ? (
          <p className="said">
            {t('iv2.short.unseen', { n: unseen.n, total: unseen.total, count: unseen.total })}
          </p>
        ) : null}
        {unseen?.unshown && !refusedNow ? (
          <p className="said">{t('iv2.unshown', { count: unseen.unshown })}</p>
        ) : null}
        {staying && !refusedNow ? <p className="said">{staying}</p> : null}
        {refusedNow ? (
          <p className="said warn" role="alert">
            {refusedNow}
          </p>
        ) : null}
        {heard && handsToAgent([...pick.ways, focus(null)], oteaNext) && !refusedNow ? (
          <Unheard hearing={heard} />
        ) : null}
      </PickForm>
    );
  } else if (mode === 'qa') {
    const back = plan.quiet.find((c) => c.kind === 'sendback');
    const hasOptions = !!type?.fields.some((f) => f.name === 'options');
    const options = hasOptions ? parseOptions(item.fields.options ?? '') : [];
    const answer = [opt, free.trim()].filter(Boolean).join('. ');
    const ago = facts.handed ? agoText(facts.handed.at, app.now) : '';
    // What an agent's question (otea ask) offers: one tap on an option, or on «Decide tú», answers.
    const offered = item.asks?.options ?? [];
    const recommended = item.asks?.recommended;
    // The options that need your own words (marked, or any that promises them): tapping one opens
    // the text box with the option in it, nothing is sent yet.
    const words = optionsNeedingWords(offered, item.asks?.optionText ?? []);
    // The answer says which question it is to: one that changed while the page was open is refused,
    // and the page says so (the item itself comes back fresh with the live feed).
    const refusedBy = (error: unknown) => {
      dropDecision();
      const changed = t('refusal.questionChanged');
      const said =
        error instanceof Error && error.message === changed
          ? changed
          : refusalOf(error, t('sheet.refused'));
      setRefused({ k: refusalKey, text: said });
    };
    const answerWith = (given: AnswerWords) => {
      if (!item.asks) return;
      const said =
        'option' in given
          ? (offered[given.option - 1] ?? '')
          : 'delegate' in given
            ? t('sheet.qa.delegate')
            : given.text;
      const message = toastOf('answer', item.title, '', said);
      holdDecision(item, qa.current, {
        question: item.asks.question,
        option: 'option' in given ? given.option : undefined,
      });
      app
        .answer(item.id, { ...given, question: item.asks.question }, message)
        .then(() => dropDraft(draftStore(), answerKey), refusedBy);
    };
    const give = () => {
      if (!answer || offline) return;
      // An agent's question (otea ask) takes the answer with no move; an old handoff that asked is
      // answered by sending it back with it.
      if (item.asks) return answerWith({ text: answer });
      if (back) holdDecision(item, qa.current, {});
      const on = begun.current?.key === answerKey ? begun.current.on : item.handIn;
      begun.current = null;
      const sent = back
        ? app.move(
            item.id,
            back.move.to,
            answer,
            toastOf('answer', item.title, '', answer),
            undefined,
            on,
          )
        : Promise.reject(new Error('no way to answer'));
      sent.then(() => dropDraft(draftStore(), answerKey), refusedBy);
    };
    // Who goes on with the answer is whoever Otea knows to have it (`item.answerFor`), not the
    // holder: where it knows none, none is promised (B19).
    const goesOn = item.asks ? item.answerFor : (agent ?? '—');
    const sendAnswer = voice.sends(give);
    // Beside a microphone the answer's button stands last, the microphone before it.
    const delegate =
      item.asks && !offline ? (
        <Button variant="quiet" onClick={() => answerWith({ delegate: true })}>
          {t('sheet.qa.delegate')}
        </Button>
      ) : null;
    body = (
      <section className="qa" data-key="qa" ref={qaBlock}>
        <div className="margin-label">
          {t('sheet.qa.asks', { agent: item.asks?.by ?? agent ?? '—' })}
          <span>{ago}</span>
        </div>
        <div>
          <ShortText text={facts.handed?.reason ?? ''} leadClass="q" question />
          {options.length > 0 ? (
            <div className="opts">
              {options.map((o) => {
                const label = `${o.letter} · ${o.name}`;
                return (
                  <button
                    key={o.letter}
                    type="button"
                    className={opt === label ? 'opt on' : 'opt'}
                    aria-pressed={opt === label}
                    onClick={() => {
                      // An option picked is a decision on what is shown now.
                      begun.current = { key: answerKey, on: item.handIn };
                      setOpt(opt === label ? null : label);
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : null}
          {offered.length > 0 ? (
            <div className="opts stack">
              {offered.map((text, i) => (
                <button
                  key={text}
                  type="button"
                  className="opt"
                  disabled={offline}
                  data-words={words.includes(i + 1) ? '' : undefined}
                  data-rec={recommended === i + 1 ? '' : undefined}
                  onClick={() => {
                    if (!words.includes(i + 1)) return answerWith({ option: i + 1 });
                    begun.current = null;
                    setFree(`${text} — `);
                    freeBox.current?.focus();
                  }}
                >
                  <span className="opt-t">{text}</span>
                  {recommended === i + 1 ? (
                    <>
                      {' '}
                      <span className="opt-rec">{t('pick.recommended')}</span>
                    </>
                  ) : null}
                  {item.asks?.drops?.includes(i + 1) ? (
                    <>
                      {' '}
                      <span className="opt-rec">{t('pick.drops')}</span>
                    </>
                  ) : null}
                  {item.asks?.later?.includes(i + 1) ? (
                    <>
                      {' '}
                      <span className="opt-rec">{t('pick.later')}</span>
                    </>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
          <label className="free">
            {freeAnswerLabel(options.length > 0 || offered.length > 0)}
            <textarea
              ref={freeBox}
              placeholder={t('sheet.qa.placeholder')}
              rows={2}
              value={free}
              onChange={(e) => setFree(e.target.value)}
              onFocus={() => {
                following.current?.();
                following.current = keepInView(sendRow.current);
              }}
              onBlur={() => {
                following.current?.();
                following.current = null;
              }}
            />
          </label>
          <div className="actions" ref={sendRow}>
            {voice.button ? delegate : null}
            {voice.button}
            <Button
              variant="primary"
              disabled={(!answer && !voice.listening) || offline || voice.closing}
              onClick={sendAnswer}
            >
              {voice.closing ? t('voice.sending') : t('sheet.qa.send')}
            </Button>
            {voice.button ? null : delegate}
            {offline || !goesOn ? null : (
              <span className="closeas">{t('sheet.qa.goesOn', { agent: goesOn })}</span>
            )}
          </div>
          {voice.box}
          {refusedNow ? (
            <p className="said warn" role="alert">
              {refusedNow}
            </p>
          ) : null}
          {/* Its own line: a narrow sheet hides the close-as hint beside the button. */}
          {offline ? (
            <p className="said offline" role="status">
              {t('sheet.qa.offline')}
            </p>
          ) : null}
          {heard && !offline ? <Unheard hearing={heard} /> : null}
          {/* Aprobar says the same beside a question as anywhere else; a changed file it does
              not name is one the server refuses to approve. */}
          {!offline && plan.primary ? (
            <ReviewNotices item={item.id} notices={notices ?? []} />
          ) : null}
          {!offline && (plan.primary || closeAs) ? (
            <div className="actions more">
              {plan.primary ? btn(plan.primary, 'text') : null}
              {closeAs}
            </div>
          ) : null}
        </div>
      </section>
    );
  } else if (mode === 'stuck') {
    const who = agent ?? '—';
    const state = word(item.state);
    const lines = {
      resume: { verb: t('sheet.stuck.resume'), tail: t('sheet.says.resume', { state }) },
      reassign: {
        verb: t('sheet.stuck.reassign').replace('…', ''),
        tail: t('sheet.says.reassign'),
      },
    };
    const line = lines[stuckSays];
    const agents = app.agents ?? [];
    body = (
      <>
        <div className="actions" data-guide="stuck-acts">
          <Button
            variant="primary"
            onMouseEnter={() => setStuckSays('resume')}
            onFocus={() => setStuckSays('resume')}
            onClick={() => void app.restart(item.id, stuckToastOf({ title: item.title, state }))}
          >
            {t('sheet.stuck.resume')}
          </Button>
          <Button
            variant="quiet"
            aria-haspopup="menu"
            aria-expanded={!!reassign}
            className={reassign ? 'on' : undefined}
            onMouseEnter={() => setStuckSays('reassign')}
            onFocus={() => setStuckSays('reassign')}
            onClick={(e) => setReassign(reassign ? null : e.currentTarget)}
          >
            {t('sheet.stuck.reassign')}
          </Button>
          {closeAs}
        </div>
        <Swap k={stuckSays} as="div" className="movesays" dy={3} outT={200} inT={300} inDelay={40}>
          {line.verb} · {line.tail}
        </Swap>
        <Pop
          open={!!reassign}
          anchor={reassign}
          place="below-left"
          label={t('sheet.stuck.reassign')}
          onClose={() => setReassign(null)}
        >
          <MenuLabel>{t('sheet.stuck.agents')}</MenuLabel>
          {agents.length === 0 ? <MenuNote>{t('sheet.stuck.none')}</MenuNote> : null}
          {agents
            .filter((a) => a.name !== who)
            .map((a) => (
              <MenuItem
                key={a.name}
                small={statusWord(a)}
                onPick={() => {
                  setReassign(null);
                  void app.reassign(
                    item.id,
                    a.name,
                    stuckToastOf({ title: item.title, state, agent: a.name }),
                  );
                }}
              >
                {a.name}
              </MenuItem>
            ))}
        </Pop>
      </>
    );
  } else if (mode === 'aside') {
    // Set aside for later by an agent (P7-R3-1): Retomar has the agents see it again, that one too;
    // a note to it takes it up as well. A refusal (taken up since) says so in the page's words.
    const by = item.setAside?.by ?? agent ?? '—';
    const resume = () =>
      app.resume(item.id, resumedToastOf(item.title)).catch((e: unknown) =>
        setRefused({
          k: refusalKey,
          text: e instanceof Error && e.message ? e.message : t('sheet.refused'),
        }),
      );
    body = (
      <>
        <div className="actions">
          <Button variant="primary" data-resume="" onClick={() => void resume()}>
            {t('sheet.aside.resume')}
          </Button>
          {leaveButton}
          {closeAs}
        </div>
        <div className="movesays">
          {t('sheet.aside.resume')} ·{' '}
          {t('sheet.aside.says', { state: word(item.state), agent: by })}
        </div>
        {refusedNow ? (
          <p className="said warn" role="alert">
            {refusedNow}
          </p>
        ) : null}
      </>
    );
  } else if (mode === 'wait') {
    const total = item.children?.total ?? 0;
    const open = item.children?.open ?? 0;
    const path = type ? mainPath(type) : [];
    const next = path[path.indexOf(item.state) + 1] ?? path.at(-1) ?? item.state;
    const blocked = plan.quiet.find((c) => c.blocked)?.blocked;
    body = (
      <>
        <div className="waitkids">
          {total > 0
            ? t('sheet.waitkids', { count: total, closed: total - open, state: word(next) })
            : blocked}
        </div>
        {closeAs ? <div className="actions">{closeAs}</div> : null}
      </>
    );
  } else if (note) {
    body = (
      <>
        <div className="actions">
          {leaveButton}
          {/* An approved item an agent lands: the person may still send it back (P1-4). */}
          {plan.quiet.filter((c) => c.kind === 'sendback').map((c) => btn(c, 'quiet'))}
          {freeButton}
          {closeAs}
        </div>
        <div className="movesays">{note.says}</div>
      </>
    );
  } else {
    const holder = item.lease?.holder ?? agent;
    let text: ReactNode;
    // The standfirst already says who has it or did it: the receipt adds only what is new.
    if (look === 'dropped') text = t('sheet.receipt.dropped');
    else if (look === 'done') {
      const closer = closerOf(item.events);
      text =
        closer === didIt
          ? null
          : closer
            ? tx('sheet.receipt.doneBy', { agent: <b>{closer}</b> })
            : t('sheet.receipt.done');
    } else if (look === 'queued') text = t('sheet.receipt.queued');
    else {
      // The details say the lease as the lease it is.
      const left = leaseLeftText(item.lease, app.now);
      text = (
        <>
          {holder ? tx('sheet.receipt.has', { agent: <b>{holder}</b> }) : t('sheet.receipt.hasAny')}
          {left ? <> {tx('sheet.receipt.lease', { time: <b>{left}</b> })}</> : null}{' '}
          {t('sheet.receipt.back')}
        </>
      );
    }
    const open = closeAs && look !== 'done' && look !== 'dropped';
    body = (
      <>
        {text ? <p className="receipt">{text}</p> : null}
        {/* While an agent is at work, it sees the item when it waits again (P7-R2-9). */}
        {heard && unheard(item, app.agents, app.now) ? <Unheard hearing={heard} /> : null}
        {freeButton || open || look === 'dropped' ? (
          <div className="actions">
            {freeButton}
            {open ? closeAs : null}
            {/* A discard nobody should have made: the person takes it back, to where it was. */}
            {look === 'dropped' ? (
              <Button
                variant="quiet"
                data-reopen-dropped=""
                onClick={() => void app.reopenDropped(item.id, reopenedToastOf(item.title))}
              >
                {t('sheet.dropped.reopen')}
              </Button>
            ) : null}
          </div>
        ) : null}
        {freeable ? <div className="movesays">{freeSays}</div> : null}
      </>
    );
  }
  return (
    <>
      <ActsBox k={`${mode}:${item.state}${note ? ':note' : ''}`} item={item.id}>
        {body}
      </ActsBox>
      {/* What waits for you can wait on someone else instead (D-2e8543). */}
      {mode === 'moves' || mode === 'qa' ? <WaitingOnBar item={item} /> : null}
    </>
  );
}
