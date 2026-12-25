import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LinkAsk, LiveTurn } from '../../../../src/core/assistant-link.ts';
import { postLinkAnswer } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { visible } from '../../board-studio/seen.ts';
import { t } from '../../i18n/i18n.ts';
import { toast } from '../../kit/pop/toast.tsx';
import { useLiveTurn } from '../../live.ts';
import { reduced } from '../../motion/reduced.ts';
import { shownOf, writtenAfter } from '../../written.ts';
import { Answer } from './Answer.tsx';
import { AssistantMark } from './AssistantMark.tsx';
import { doingOf } from './doing.ts';
import { useWhen } from './TopicMarks.tsx';

// The assistant's turn while it runs: its words at the pace they are written, what it is doing, and
// what it asks permission for.

// A frame this long after the last one means the page was out of sight: nothing is typed late.
const AWAY_MS = 500;

// How many letters of the turn's words are written. What the page had when the row appeared stands
// written; reduced motion and a hidden page get everything at once. `over`: the turn has ended.
// `line`: what is said beside them of the command under way.
function useWritten(text: string, line: string | undefined, over: boolean): number {
  const [seen, setSeen] = useState(text.length);
  const [was, setWas] = useState({ text, line });
  if (was.text !== text || was.line !== line) {
    setWas({ text, line });
    // Words that left are not counted, and the line given back to them was read already.
    const back = line === undefined && was.line !== undefined && text.endsWith(was.line);
    if (back || seen > text.length) setSeen(text.length);
  }
  const words = useRef(text);
  words.current = text;
  const ended = useRef(over);
  ended.current = over;
  // What was written out of sight, or with less motion, is not typed afterwards.
  if ((reduced() || document.hidden) && seen !== text.length) setSeen(text.length);
  const behind = seen < text.length;
  useEffect(() => {
    if (!behind) return;
    let before = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const gap = now - before;
      before = now;
      setSeen((at) =>
        gap > AWAY_MS ? words.current.length : writtenAfter(words.current, at, gap, ended.current),
      );
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [behind]);
  return Math.min(seen, text.length);
}

// What it does now: what it said it was about to do, else the command in few words.
function DoingLine({ turn }: { turn: LiveTurn }) {
  if (turn.line !== undefined)
    return (
      <p className="hb-doing" data-said="">
        <i aria-hidden="true" />
        <span>{turn.line.replace(/\*\*/g, '')}</span>
      </p>
    );
  if (turn.doing === undefined)
    return turn.text === '' ? <p className="hb-doing">{t('hablar.thinking')}</p> : null;
  const { words, data } = doingOf(turn.doing);
  return (
    <p className="hb-doing">
      <i aria-hidden="true" />
      <span>
        {words}
        {words && data ? ' ' : null}
        {data ? <code>{data}</code> : null}
      </span>
    </p>
  );
}

function Writing({
  turn,
  over,
  asks,
  onWritten,
}: {
  turn: LiveTurn;
  over: { stopped: boolean } | undefined;
  // It waits for a yes: the card under it says for what, so the line of what it does is not said.
  asks: boolean;
  // Said once the turn is over and all its words are on the page: the record may take its place.
  onWritten: (turn: string) => void;
}) {
  const app = useApp();
  const when = useWhen();
  const at = useWritten(turn.text, turn.line, over !== undefined);
  const done = over !== undefined && at >= turn.text.length;
  const said = useRef(onWritten);
  said.current = onWritten;
  useEffect(() => {
    if (done) said.current(turn.id);
  }, [done, turn.id]);
  const text = shownOf(turn.text, at);
  return (
    <>
      <div className="hb-who">
        <AssistantMark />
        <span className="hb-name">{t('hablar.assistant')}</span>
        <time dateTime={turn.since}>{when(turn.since, app.now)}</time>
      </div>
      {/* The thread is a log: words that grow are not read out as they grow. The record is, once. */}
      <div aria-live="off">{text === '' ? null : <Answer text={text} writing={!done} />}</div>
      {over === undefined && (!asks || turn.line !== undefined) ? <DoingLine turn={turn} /> : null}
      {over?.stopped && done ? <Stopped told /> : null}
    </>
  );
}

export function LiveReply({
  asks,
  onWritten,
}: {
  asks: boolean;
  onWritten: (turn: string) => void;
}) {
  const { turn, over } = useLiveTurn();
  if (turn === null) return null;
  return <Writing key={turn.id} turn={turn} over={over} asks={asks} onWritten={onWritten} />;
}

// `told`: it has just happened, so a reader hears it. In the record it is only read.
export function Stopped({ told = false }: { told?: boolean }) {
  return (
    <p className="hb-stopped" role={told ? 'status' : undefined}>
      {t('live.stopped')}
    </p>
  );
}

// The yes or no to one request, the same wherever it is asked (the conversation's card, Your
// turn's row): `answer` is what was tapped here, undone if the server did not take it.
export function usePermissionAnswer(id: string) {
  const [answer, setAnswer] = useState<boolean | undefined>();
  const send = (yes: boolean) => {
    setAnswer(yes);
    postLinkAnswer(id, yes).catch((error: unknown) => {
      setAnswer(undefined);
      toast({
        msg: t('live.asks.failed', {
          message: error instanceof Error ? error.message : String(error),
        }),
        fail: 'ask-permission',
      });
    });
  };
  return { answer, send };
}

// What is asked, whole. When its box is too low for all of it, it says so over it: what a yes would
// allow may stand below the fold.
function Asked({ what }: { what: string }) {
  const box = useRef<HTMLPreElement>(null);
  const [cut, setCut] = useState(false);
  const words = visible(what);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words, another height
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [words]);
  return (
    <>
      {cut ? (
        <p className="hb-why">{t('live.asks.more', { count: words.split('\n').length })}</p>
      ) : null}
      <pre ref={box} className="hb-cmd">
        {words}
      </pre>
    </>
  );
}

// Something it may not do without a yes. It waits until somebody answers; then it says which, and
// goes.
export function Permission({
  ask,
  gone,
  under,
}: {
  ask: LinkAsk;
  gone: boolean;
  // Whether it stands under the turn being written: with no words of the assistant's over it the
  // card says what it is.
  under: boolean;
}) {
  const app = useApp();
  const { turn } = useLiveTurn();
  const said = under && turn !== null && (turn.text !== '' || turn.line !== undefined);
  const { answer, send } = usePermissionAnswer(ask.id);
  // The buttons go with the answer: the focus stays on the card, at what it says then.
  const told = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (answer !== undefined && document.activeElement === document.body) told.current?.focus();
  }, [answer]);
  const waits = answer === undefined && !gone;
  return (
    <fieldset
      // Where «Te espera» leads (HablarView).
      id={`hb-ask-perm:${ask.id}`}
      className="hb-permit"
      aria-label={t('live.asks')}
      data-asking={waits ? '' : undefined}
    >
      {said ? null : <p className="hb-bluf">{t('live.asks')}</p>}
      {ask.why ? <p className="hb-why">{t('live.asks.why', { why: visible(ask.why) })}</p> : null}
      <Asked what={ask.what} />
      {waits && app.session.canWrite ? (
        <div className="hb-ask" data-bare="">
          <div className="hb-opts">
            <button type="button" className="hb-opt" onClick={() => send(true)}>
              <span>{t('live.asks.yes')}</span>
            </button>
            <button type="button" className="hb-opt" onClick={() => send(false)}>
              <span>{t('live.asks.no')}</span>
            </button>
          </div>
        </div>
      ) : answer === undefined ? null : (
        <p ref={told} className="hb-stopped" role="status" tabIndex={-1}>
          {t(answer ? 'live.asks.allowed' : 'live.asks.denied')}
        </p>
      )}
    </fieldset>
  );
}
