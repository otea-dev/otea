import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { BoardDefinition } from '../../../src/core/board/model.ts';
import { stepById } from '../../../src/core/board/model.ts';
import { routeSum } from '../../../src/core/board/phone-approval.ts';
import { useApp } from '../app/context.tsx';
import { t, tx } from '../i18n/i18n.ts';
import { Button, Icon, StepPill, toast } from '../kit/index.ts';
import { sweepIn } from '../motion/sweep-in.ts';
import { OfflineBar } from '../offline/OfflineBar.tsx';
import { BottomSheet } from '../phone/BottomSheet.tsx';
import { useKeyboardInset } from '../phone/CaptureSheet.tsx';
import type { ItemView } from '../types.ts';
import { planMoves } from '../views/detail/moves.ts';
import {
  fetchUndo,
  type PhoneBoard,
  type PhoneUndo,
  publishReviewed,
  type ReviewError,
  type ReviewRead,
  undoPublished,
} from './api.ts';
import type { SaidLine } from './lines.ts';
import {
  type Approval,
  type ChangeFacts,
  changeFacts,
  changeSum,
  type Fact,
  notShownWhat,
  recommendation,
  type StepView,
  stepViews,
  sumLine,
  type Undrawn,
  undrawnOf,
  whoWord,
} from './model.ts';
import { type Review, useReview } from './use-review.ts';

// Reading a board an agent drafted, and publishing it, on the phone (docs/security.md). The page is
// clean: the route (a new board) or the facts (a change), what the phone does not draw, and a dock.
// A change to a board in use asks for the person's «Entiendo qué cambia» in a sheet that rises when
// they tap Publicar los cambios, with the reasons that apply to that very board.

// The items whose review page stays on screen after the request closes with the publish: the page
// that says it, and holds Deshacer, is this one. It goes when the person leaves.
const staying = new Set<string>();

export const holdsReview = (id: string): boolean => staying.has(id);

type Block = { request?: { board: string; name: string; arrived: boolean; published?: true } };

// The board the Pedido asks an agent to draft, when its draft arrived and still waits for the person.
export function reviewBoardOf(item: ItemView): string | null {
  const request = (item as ItemView & { board?: Block }).board?.request;
  if (!request || !request.arrived) return null;
  if (request.published && !staying.has(item.id)) return null;
  return request.board;
}

type GateProps = { item: ItemView; onClose: () => void; fallback: ReactNode };

// The phone's page for a board an agent handed in; any other request keeps its own item page.
export function BoardReviewGate({ item, onClose, fallback }: GateProps) {
  const board = reviewBoardOf(item);
  const [done, setDone] = useState(staying.has(item.id));
  const review = useReview(board ?? '', board !== null && !done);
  useEffect(() => () => void staying.delete(item.id), [item.id]);
  if (board === null) return <>{fallback}</>;
  if (review.status === 'closed') return <>{fallback}</>;
  return (
    <BoardReview
      item={item}
      review={review}
      onClose={onClose}
      onPublished={() => {
        staying.add(item.id);
        setDone(true);
      }}
    />
  );
}

// ---- small parts ----

function Head({ item, onClose, pill }: { item: ItemView; onClose: () => void; pill: string }) {
  return (
    <div className="p-ihead br-head" data-c>
      <button type="button" className="p-back" onClick={onClose}>
        <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M10 3.5 5.5 8l4.5 4.5" />
        </svg>
        {t('phone.toca')}
      </button>
      <span className="id">{item.id}</span>
      <StepPill tone="you">{pill}</StepPill>
    </div>
  );
}

function Strip({ children }: { children: ReactNode }) {
  return (
    <div className="br-sum" data-c>
      <Icon name="system" />
      <span>
        <b>{children}</b>
      </span>
    </div>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <div className="br-lab">{children}</div>;
}

function Ids({ ids }: { ids: readonly string[] }) {
  return (
    <div className="br-ids">
      {ids.map((id) => (
        <span key={id}>{id}</span>
      ))}
    </div>
  );
}

function FactCard({ fact }: { fact: Fact }) {
  return (
    <div className="br-fact">
      <p>{fact.text}</p>
      {fact.why ? <p className="sub">{fact.why}</p> : null}
      <Ids ids={fact.ids} />
    </div>
  );
}

// ---- the route of a new board ----

function Route({ steps }: { steps: StepView[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <ol className="br-route">
      {steps.map((step) => {
        const yours = step.doer === 'you';
        const expanded = open.has(step.id);
        const panel = `br-ask-${step.id}`;
        return (
          <li key={step.id} className={yours ? 'br-st you' : 'br-st'} data-c>
            <span className="br-nd" aria-hidden="true">
              {step.n}
            </span>
            <div className="br-sb">
              <div className="br-sn">
                {step.name}
                {yours ? <span className="br-tag">{t('br.step.yours')}</span> : null}
              </div>
              <dl className="br-who">
                <div>
                  <dt>{t('br.who.does')}</dt>
                  <dd className={yours ? 'me' : ''}>{whoWord(step.doer)}</dd>
                </div>
                <div>
                  <dt>{t('br.who.approves')}</dt>
                  <dd className={step.reviewer === 'you' ? 'me' : ''}>
                    {whoWord(step.reviewer, step.reviewer === 'any')}
                  </dd>
                </div>
              </dl>
              {step.routes.map((line) => (
                <p key={line} className="br-skip">
                  {line}
                </p>
              ))}
              {step.asks.length === 0 && step.notes.length === 0 ? (
                <p className="br-none">{t('br.asks.none')}</p>
              ) : (
                <>
                  <button
                    type="button"
                    className="br-fold"
                    aria-expanded={expanded}
                    aria-controls={panel}
                    onClick={() => toggle(step.id)}
                  >
                    {step.asks.length === 0
                      ? t('br.asks.none')
                      : t('br.asks', { count: step.asks.length })}
                    <Icon name="chevron" />
                  </button>
                  <div className={expanded ? 'br-panel open' : 'br-panel'} id={panel}>
                    <div inert={!expanded}>
                      {step.asks.length > 0 ? (
                        <ul>
                          {step.asks.map((ask) => (
                            <li key={ask.name}>
                              <span>{ask.name}</span>
                              <span>{ask.detail}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {step.notes.map((note) => (
                        <p key={note}>{note}</p>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ---- the facts of a change ----

function ApprovalRow({ a }: { a: Approval }) {
  return (
    <div className="br-chg">
      <span className="nm">{a.step}</span>
      <span className="ft">
        <span className="k">{t('br.facts.before')}</span>
        <span className="was">{a.was}</span>
        <Icon name="right" />
        <span className="k">{t('br.facts.now')}</span>
        <span className="now">{a.now}</span>
      </span>
    </div>
  );
}

function Changes({ facts, board }: { facts: ChangeFacts; board: PhoneBoard }) {
  const approvedNow = board.definition.steps.filter((step) => step.reviewer === 'you');
  // The person's own reviews some way or lead goes past: «you still approve it» is not all of it.
  const skipped = routeSum(board.definition).skipped.filter((name) =>
    approvedNow.some((step) => step.name === name),
  );
  const items = [...facts.moved, ...facts.reopened, ...facts.needs, ...facts.holds];
  const approvals = facts.approvals.filter(({ role }) => role === 'approves');
  const does = facts.approvals.filter(({ role }) => role === 'does');
  return (
    <>
      <Label>{t('br.facts.items')}</Label>
      {items.length === 0 ? (
        <p className="br-none">{t('br.facts.noItems')}</p>
      ) : (
        items.map((fact) => <FactCard key={fact.text} fact={fact} />)
      )}
      {facts.moved.length > 0 ? <p className="br-none">{t('br.facts.moveTo')}</p> : null}
      <Label>{t('br.facts.approves')}</Label>
      {approvals.length > 0 ? (
        approvals.map((a) => <ApprovalRow key={`${a.step}-${a.role}`} a={a} />)
      ) : (
        <p className="br-none">
          {approvedNow.length > 0
            ? t('br.facts.approvesSame', { list: approvedNow.map(({ name }) => name).join(', ') })
            : t('br.facts.approvesNone')}
        </p>
      )}
      {skipped.length > 0 ? (
        <p className="br-none">{t('br.facts.approvesSkipped', { steps: skipped.join(', ') })}</p>
      ) : null}
      {does.length > 0 ? (
        <>
          <Label>{t('br.facts.does')}</Label>
          {does.map((a) => (
            <ApprovalRow key={`${a.step}-${a.role}`} a={a} />
          ))}
        </>
      ) : null}
      {facts.removed.length > 0 ? (
        <>
          <Label>{t('br.facts.removed')}</Label>
          {facts.removed.map((r) => (
            <div key={r.name} className="br-chg gone">
              <span className="nm">{r.name}</span>
              <span className="ft">
                <span className="k">{t('br.facts.doesIt')}</span>
                {r.doer}
                <span className="k">{t('br.facts.approvesIt')}</span>
                {r.reviewer}
              </span>
            </div>
          ))}
        </>
      ) : null}
      {facts.others.length > 0 ? (
        <>
          <Label>{t('br.facts.more')}</Label>
          <ul className="br-others">
            {facts.others.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

// ---- the page ----

type Phase =
  | { kind: 'reading' }
  | {
      kind: 'published';
      ids: Array<{ id: string; version: number }>;
      read: ReviewRead;
      repeated: boolean;
    }
  | { kind: 'undone'; read: ReviewRead };

type View = null | 'confirm' | 'notshown' | 'ask' | { text: Undrawn; from: 'notshown' | null };

type Props = {
  item: ItemView;
  review: Review;
  onClose: () => void;
  onPublished: () => void;
};

export function BoardReview({ item, review, onClose, onPublished }: Props) {
  const app = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: 'reading' });
  const [view, setView] = useState<View>(null);
  const [tick, setTick] = useState(false);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState('');
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const askedOn = useRef<string | undefined>(undefined);
  const head = useRef<HTMLHeadingElement>(null);
  // The board arrives all at once: one sweep down what it says.
  const sweepBody = useCallback(
    (el: HTMLDivElement | null) =>
      el ? sweepIn(el, [...el.children] as HTMLElement[]) : undefined,
    [],
  );
  const area = useRef<HTMLTextAreaElement>(null);
  const publishBtn = useRef<HTMLButtonElement>(null);
  const askBtn = useRef<HTMLButtonElement>(null);
  const inset = useKeyboardInset(view === 'ask');

  const reading = review.status === 'reading' ? review : null;
  const stamp = reading ? reading.read.boards.map((b) => b.draftStamp).join('|') : '';
  // A new reading of the draft starts the tick again: it was for what was read before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the stamp is what it resets on
  useEffect(() => {
    setTick(false);
    setRefusal('');
  }, [stamp]);
  // The sheet over a draft that changed closes: what it says is not what would be published.
  useEffect(() => {
    if (reading?.changed && view === 'confirm') setView(null);
  }, [reading?.changed, view]);
  // The headline takes the focus when the page opens and when the reading changes under it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new reading and on a new phase
  useEffect(() => {
    head.current?.focus({ preventScroll: true });
  }, [stamp, phase.kind]);
  useEffect(() => {
    if (view === 'ask') area.current?.focus({ preventScroll: true });
  }, [view]);

  if (review.status === 'loading' || review.status === 'failed') {
    return (
      <section className="p-item br-page" aria-label={t('br.page')}>
        <Head item={item} onClose={onClose} pill={t('br.pill.review')} />
        <h1 className="headline p-title" ref={head} tabIndex={-1} data-c>
          {item.title}
        </h1>
        {review.status === 'loading' ? (
          <p className="br-none" role="status">
            {t('br.loading')}
          </p>
        ) : (
          <div className="br-none" role="alert">
            <p>{t('br.failed')}</p>
            <p>{review.message}</p>
            <Button variant="quiet" onClick={review.retry}>
              {t('br.retry')}
            </Button>
          </div>
        )}
      </section>
    );
  }
  if (review.status === 'closed') return null;

  const { read } = review;
  const [main, ...others] = read.boards;
  if (!main) return null;
  const isChange = main.kind === 'change';
  const names = others.map((b) => b.name);

  // The ask: back to the assistant with the person's words, through the Pedido's own send-back.
  const plan = planMoves(item.transitions, { own: false, word: (state) => state });
  const sendback = plan.quiet.find((c) => c.kind === 'sendback' && !c.blocked);
  const offline = app.sync.offline;
  const canAct = app.session.canWrite && !offline;

  // The hand-in on screen when the change was begun: typing it takes a while.
  const openAsk = () => {
    askedOn.current = item.handIn;
    setView('ask');
  };
  const send = async () => {
    if (!sendback || !text.trim()) return;
    setView(null);
    try {
      await app.move(
        item.id,
        sendback.move.to,
        text.trim(),
        t('br.ask.sent'),
        undefined,
        askedOn.current,
      );
      setText('');
      onClose();
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : t('br.failed'));
    }
  };

  const publish = async () => {
    if (sending || !canAct || review.changed) return;
    setSending(true);
    setRefusal('');
    try {
      const ids = await publishReviewed({ review: read, acknowledged: tick });
      setView(null);
      setPhase({ kind: 'published', ids, read, repeated: false });
      onPublished();
    } catch (error) {
      const failure = error as ReviewError;
      setView(null);
      if (failure.kind === 'draft_changed') review.refused();
      else setRefusal(failure.message);
    } finally {
      setSending(false);
    }
  };

  const later = () => {
    setView(null);
    toast({ msg: t('br.later.toast') });
  };

  // ---- after publishing ----
  if (phase.kind === 'published' || phase.kind === 'undone')
    return (
      <Done
        item={item}
        phase={phase}
        mode={read.mode}
        onClose={onClose}
        onUndone={() => setPhase({ kind: 'undone', read: phase.read })}
        onRead={() => {
          setPhase({ kind: 'reading' });
          review.reread();
        }}
      />
    );

  // ---- the draft changed while they read ----
  const stale = review.changed;
  const errors = read.blocked.includes('errors');
  const noPlace = read.blocked.includes('no_place');
  const blocked = errors || noPlace;
  const rows = undrawnOf(read.boards);
  const openText = typeof view === 'object' && view ? view.text : null;
  const facts = isChange ? changeFacts(main) : null;
  const sheetStyle = { '--kb': `${inset}px` } as CSSProperties;
  const needsTick = read.needsAcknowledgement;
  const publishWords = isChange ? t('br.publish.changes') : t('br.publish');
  const says = isChange
    ? t('br.says.change', { id: read.request.id })
    : read.mode === 'pair'
      ? t('br.says.pair', { id: read.request.id })
      : t('br.says.new', { id: read.request.id });

  return (
    <section className="p-item docked br-page" aria-label={t('br.page')}>
      <Head item={item} onClose={onClose} pill={t('br.pill.review')} />
      {offline ? (
        <OfflineBar
          sync={app.sync}
          now={app.now}
          host={globalThis.location?.hostname ?? ''}
          phone
          queues={false}
          onRetry={app.retry}
        />
      ) : null}
      <h1 className="headline p-title" ref={head} tabIndex={-1} data-c>
        {main.name}
      </h1>
      <p className="br-kind" data-c>
        <span className={isChange ? 'br-chip you' : 'br-chip'}>
          {t(isChange ? 'br.kind.change' : 'br.kind.new')}
        </span>
      </p>
      <p className="standfirst br-lede" data-c>
        {isChange && main.live
          ? t('br.lede.change', { from: main.from ?? 0, to: main.to })
          : aboutOf(main.definition)}
        {names.length > 0
          ? ` ${t(read.mode === 'pair' ? 'br.lede.pair' : 'br.lede.with', { names: [main.name, ...names].join(', ') })}`
          : ''}
      </p>

      {stale ? (
        <div className="br-stale" role="alert">
          <h2>{t(review.how === 'tap' ? 'br.stale.tap.title' : 'br.stale.live.title')}</h2>
          <p>{t(review.how === 'tap' ? 'br.stale.tap' : 'br.stale.live')}</p>
        </div>
      ) : null}
      {review.since !== null && !stale ? (
        <div className="br-delta" role="status">
          <b>{t('br.stale.delta')}</b>{' '}
          {review.since.length > 0 ? review.since.join(' · ') : t('br.stale.same')}{' '}
          {needsTick ? t('br.stale.reset') : ''}
        </div>
      ) : null}

      <div ref={sweepBody} className={stale ? 'br-body dim' : 'br-body'} inert={stale}>
        <Strip>
          {isChange && main.live ? changeSum(main.live, main.definition) : sumLine(main.definition)}
        </Strip>
        {isChange && facts ? (
          <Changes facts={facts} board={main} />
        ) : (
          <>
            <Label>{t('br.steps')}</Label>
            <Route steps={stepViews(main.definition)} />
          </>
        )}
        {others.map((other, i) => (
          <section key={other.id} className="br-more" aria-label={other.name}>
            <h2 className="br-sub">{other.name}</h2>
            <p className="br-of">{t('br.board.of', { n: i + 2, total: read.boards.length })}</p>
            <Strip>{sumLine(other.definition)}</Strip>
            <Route steps={stepViews(other.definition)} />
          </section>
        ))}
        {rows.length > 0 ? (
          isChange ? (
            <>
              <Label>{t('br.not.title')}</Label>
              {rows.map((row) => (
                <NotRow key={row.key} row={row} onOpen={() => setView({ text: row, from: null })} />
              ))}
            </>
          ) : (
            <button
              type="button"
              className="br-nsrow"
              aria-haspopup="dialog"
              onClick={() => setView('notshown')}
            >
              <Icon name="system" />
              <span className="t">
                {t('br.not.row', { count: rows.length })}
                <small>{t('br.not.rowSub', { what: notShownWhat(rows) })}</small>
              </span>
              <Icon name="right" />
            </button>
          )
        ) : null}
        {errors ? (
          <p className="br-warn" role="note">
            {t('br.errors')} {t('br.errors.ask')}
          </p>
        ) : null}
        {noPlace ? (
          <p className="br-warn" role="note">
            {t('br.noPlace')}
          </p>
        ) : null}
      </div>

      <div className="p-push" />
      <p className="p-says" data-c>
        {says}
      </p>
      <section className="p-dock" aria-label={t('phone.r.dock')}>
        {stale ? (
          <div className="btns">
            {review.latest ? (
              <button type="button" className="btn primary" onClick={review.reread}>
                {t('br.stale.read')}
              </button>
            ) : null}
            <Button variant="text" onClick={later}>
              {t('br.later')}
            </Button>
          </div>
        ) : isChange ? (
          <div className="btns">
            <button
              ref={publishBtn}
              type="button"
              className="btn primary"
              aria-haspopup="dialog"
              disabled={!canAct || blocked}
              onClick={() => (needsTick ? setView('confirm') : void publish())}
            >
              {sending ? t('br.sending') : publishWords}
            </button>
            <div className="br-two">
              {sendback ? (
                <Button ref={askBtn} variant="text" aria-haspopup="dialog" onClick={openAsk}>
                  {t('br.ask')}
                </Button>
              ) : null}
              <Button variant="text" onClick={later}>
                {t('br.later')}
              </Button>
            </div>
          </div>
        ) : (
          <div className={sendback ? 'btns two' : 'btns'}>
            {sendback ? (
              <Button ref={askBtn} variant="quiet" aria-haspopup="dialog" onClick={openAsk}>
                {t('br.ask')}
              </Button>
            ) : null}
            <button
              ref={publishBtn}
              type="button"
              className="btn primary"
              aria-haspopup={needsTick ? 'dialog' : undefined}
              disabled={!canAct || blocked || sending}
              onClick={() => (needsTick ? setView('confirm') : void publish())}
            >
              {sending ? t('br.sending') : publishWords}
            </button>
          </div>
        )}
        {offline ? (
          <p className="hint warn" role="alert">
            {t('br.offline')}
          </p>
        ) : !app.session.canWrite ? (
          <p className="hint warn" role="alert">
            {t('br.nowrite')}
          </p>
        ) : refusal ? (
          <p className="hint warn" role="alert">
            {refusal}
          </p>
        ) : null}
      </section>

      <BottomSheet
        open={view === 'notshown'}
        label={t('br.not.title')}
        title={t('br.not.title')}
        className="p-sb br-sheet"
        onClose={() => setView(null)}
      >
        <p className="br-sheet-p" data-i="">
          {t('br.not.lead')}
        </p>
        <div data-i="">
          {rows.map((row) => (
            <NotRow
              key={row.key}
              row={row}
              onOpen={() => setView({ text: row, from: 'notshown' })}
            />
          ))}
        </div>
        <p className="br-sheet-p sub" data-i="">
          {t('br.not.footer')}
        </p>
      </BottomSheet>

      <BottomSheet
        open={typeof view === 'object' && view !== null}
        label={openText?.textTitle ?? ''}
        title={openText?.textTitle ?? ''}
        className="p-sb br-sheet"
        onClose={() => setView(null)}
      >
        <p className="br-sheet-p" data-i="">
          {t(openText?.lines ? 'br.not.linesLead' : 'br.not.textLead')}
        </p>
        {openText?.lines ? (
          <SaidLines lines={openText.lines} />
        ) : (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a text that scrolls must be reachable by keyboard
          <pre className="br-txt" data-i="" tabIndex={0}>
            {openText?.text ?? ''}
          </pre>
        )}
        <div className="br-sheet-foot" data-i="">
          <Button
            variant="quiet"
            onClick={() => setView(typeof view === 'object' && view?.from ? view.from : null)}
          >
            {t('br.not.back')}
          </Button>
        </div>
      </BottomSheet>

      <BottomSheet
        open={view === 'confirm' && !stale}
        label={t('br.confirm.title')}
        title={t('br.confirm.title')}
        className="p-sb br-sheet"
        from={() => publishBtn.current}
        onClose={() => setView(null)}
      >
        <div className={tick ? 'br-rec ok' : 'br-rec'} data-i="">
          <h3>
            <Icon name="system" />
            {t('br.rec.title')}
          </h3>
          <RecLines reasons={read.boards.flatMap((b) => b.reasons)} />
          {/* biome-ignore lint/a11y/useSemanticElements: the whole row is the box, drawn by the app */}
          <button
            type="button"
            className="br-tick"
            role="checkbox"
            aria-checked={tick}
            onClick={() => setTick((on) => !on)}
          >
            <span className="bx">
              <Icon name="check" />
            </span>
            <span className="tx">
              {t(isChange ? 'br.tick' : 'br.tick.new')}
              <small>{t(isChange ? 'br.tick.sub' : 'br.tick.newSub')}</small>
            </span>
          </button>
        </div>
        <div className="br-sheet-foot" data-i="">
          <button
            type="button"
            className="btn primary"
            disabled={!tick || sending || !canAct}
            onClick={() => void publish()}
          >
            {sending ? t('br.sending') : publishWords}
          </button>
          <Button variant="text" onClick={later}>
            {t('br.later')}
          </Button>
          {refusal ? (
            <p className="hint warn" role="alert">
              {refusal}
            </p>
          ) : null}
        </div>
      </BottomSheet>

      <BottomSheet
        open={view === 'ask'}
        label={t('br.ask.title')}
        title={t('br.ask.title')}
        className="p-sb br-sheet"
        style={sheetStyle}
        from={() => askBtn.current}
        onClose={() => {
          setAsking(false);
          setView(null);
        }}
      >
        <p className="br-sheet-p" data-i="">
          {t('br.ask.lead')}
        </p>
        <textarea
          ref={area}
          className="p-sb-area"
          data-i=""
          rows={4}
          aria-label={t('br.ask.label')}
          placeholder={t('br.ask.placeholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="p-sb-acts" data-i="">
          <Button variant="primary" disabled={!text.trim() || asking} onClick={() => void send()}>
            {t('br.ask.send')}
          </Button>
        </div>
      </BottomSheet>
    </section>
  );
}

const aboutOf = (def: BoardDefinition): string => def.about.trim().split('\n')[0] ?? '';

// What the sheet says before the tick: every reason in plain words, one line each.
function RecLines({ reasons }: { reasons: Parameters<typeof recommendation>[0] }) {
  const { lines, end } = recommendation(reasons);
  return (
    <>
      <ul className="br-reasons">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p>{end}</p>
    </>
  );
}

// The board's lines: where each lives is Otea's, what the board holds there stands in its own box.
function SaidLines({ lines }: { lines: readonly SaidLine[] }) {
  const box = (value: string | null) =>
    value === null ? <i>{t('br.line.nothing')}</i> : <span className="v">{value}</span>;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a list that scrolls must be reachable by keyboard
    <ul className="br-said" data-i="" tabIndex={0}>
      {lines.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the lines are read once and never move
        <li key={i}>
          <b>{line.place}</b>
          {line.was === undefined ? (
            box(line.now)
          ) : (
            <dl>
              <dt>{t('br.line.was')}</dt>
              <dd>{box(line.was)}</dd>
              <dt>{t('br.line.now')}</dt>
              <dd>{box(line.now)}</dd>
            </dl>
          )}
        </li>
      ))}
    </ul>
  );
}

function NotRow({ row, onOpen }: { row: Undrawn; onOpen: () => void }) {
  return (
    <button type="button" className="br-srow" aria-haspopup="dialog" onClick={onOpen}>
      <span className="t">
        {row.title}
        <small>{row.sub}</small>
      </span>
      <span className="go">{t('br.not.open')}</span>
    </button>
  );
}

// ---- published, and undone ----

function Done({
  item,
  phase,
  mode,
  onClose,
  onUndone,
  onRead,
}: {
  item: ItemView;
  phase: Extract<Phase, { kind: 'published' | 'undone' }>;
  mode: ReviewRead['mode'];
  onClose: () => void;
  onUndone: () => void;
  onRead: () => void;
}) {
  const app = useApp();
  const published = phase.kind === 'published';
  const [main] = phase.read.boards;
  const [undo, setUndo] = useState<PhoneUndo | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState('');
  const head = useRef<HTMLHeadingElement>(null);
  const others = phase.read.boards.slice(1);
  const pair = mode === 'pair' ? others[0]?.id : undefined;
  // Whether undoing is still possible, read again as the project changes: a board somebody made an
  // item on can no longer be undone, and the page says why.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read on each change of the project
  useEffect(() => {
    if (!published || !main) return;
    let alive = true;
    fetchUndo(main.id, {
      ...(others.length && !pair ? { alongside: others.map(({ id }) => id) } : {}),
      ...(pair ? { pair } : {}),
    }).then(
      (answer) => alive && setUndo(answer),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [published, app.version]);
  useEffect(() => {
    head.current?.focus({ preventScroll: true });
  }, []);
  if (!main) return null;
  const isChange = main.kind === 'change';
  const moved = main.effects.moves.flatMap(({ items }) => items);
  const movedTo = main.effects.moves[0]
    ? (stepById(main.definition, main.effects.moves[0].suggested)?.name ?? '')
    : '';

  const doUndo = async () => {
    if (!phase || phase.kind !== 'published' || busy) return;
    setBusy(true);
    setRefusal('');
    try {
      await undoPublished(phase.ids, mode);
      onUndone();
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : t('br.undo.other'));
    } finally {
      setBusy(false);
    }
  };

  if (!published)
    return (
      <section className="p-item docked br-page br-done" aria-label={t('br.undone.title')}>
        <Head item={item} onClose={onClose} pill={t('br.pill.waiting')} />
        <div className="br-okc" aria-hidden="true">
          <Icon name="check" />
        </div>
        <h1 className="headline p-title" ref={head} tabIndex={-1} data-c>
          {t('br.undone.title')}
        </h1>
        <ul className="br-lines">
          <li>
            {isChange
              ? t('br.undone.change', { version: main.from ?? 1 })
              : t('br.undone.new', { name: main.name })}
          </li>
          {moved.length > 0 ? <li>{t('br.undone.moved')}</li> : null}
          <li>{t('br.undone.open', { id: phase.read.request.id })}</li>
        </ul>
        <div className="p-push" />
        <section className="p-dock" aria-label={t('phone.r.dock')}>
          <div className="btns">
            <button type="button" className="btn primary" onClick={onRead}>
              {t('br.undone.read')}
            </button>
          </div>
        </section>
      </section>
    );

  const canUndo = undo?.can === true;
  const why = undo && !undo.can ? undoWhy(undo, main.name) : null;
  return (
    <section className="p-item docked br-page br-done" aria-label={t('br.done.title')}>
      <Head item={item} onClose={onClose} pill={t('br.pill.done')} />
      <div className="br-okc" aria-hidden="true">
        <Icon name="check" />
      </div>
      <h1 className="headline p-title" ref={head} tabIndex={-1} data-c>
        {t('br.done.title')}
      </h1>
      <ul className="br-lines" data-c>
        <li>
          {isChange
            ? tx('br.done.change', { name: <b>{main.name}</b>, version: main.to })
            : tx('br.done.new', { name: <b>{main.name}</b> })}
        </li>
        {moved.length > 0 ? (
          <li>
            {t('br.done.moved', { count: moved.length, ids: moved.join(' · '), step: movedTo })}
          </li>
        ) : null}
        <li>{t('br.done.closed', { id: phase.read.request.id })}</li>
      </ul>
      {why ? (
        <div className="br-sum" role="status" data-c>
          <Icon name="system" />
          <span>
            <b>{why.title}</b> {why.body}
          </span>
        </div>
      ) : (
        <p className="br-none" data-c>
          {isChange
            ? t('br.undo.change', { version: main.from ?? 1 })
            : t('br.undo.new', { name: main.name })}
        </p>
      )}
      <div className="p-push" />
      <section className="p-dock" aria-label={t('phone.r.dock')}>
        <div className="btns two">
          <Button
            variant="quiet"
            disabled={!canUndo || busy}
            aria-disabled={!canUndo}
            onClick={() => void doUndo()}
          >
            {t('br.undo')}
          </Button>
          <button
            type="button"
            className="btn primary"
            onClick={() => app.go({ view: 'board', board: main.name })}
          >
            {t('br.view')}
          </button>
        </div>
        {refusal ? (
          <p className="hint warn" role="alert">
            {refusal}
          </p>
        ) : null}
      </section>
    </section>
  );
}

// Why Deshacer is not there, in the words of the refusal the server would give.
function undoWhy(undo: Extract<PhoneUndo, { can: false }>, name: string) {
  const kind = (undo.details as { kind?: string } | undefined)?.kind;
  if (kind === 'restore_used')
    return { title: t('br.undo.items.title'), body: t('br.undo.items', { name }) };
  if (kind === 'restore_step_lost') return { title: '', body: t('br.undo.moved') };
  if (kind === 'publish_undone') return { title: '', body: t('br.undone.already') };
  return { title: '', body: t('br.undo.other') };
}
