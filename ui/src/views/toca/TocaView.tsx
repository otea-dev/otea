import { useEffect, useState } from 'react';
import { waitsForPerson } from '../../../../src/core/waiting.ts';
import { typeOfItem, useApp } from '../../app/context.tsx';
import { waitingWords } from '../../assistant-waiting.ts';
import { useBoards } from '../../board-studio/home/boards-store.ts';
import { ConnectButton } from '../../components/ConnectButton.tsx';
import { EmptyProject } from '../../components/EmptyProject.tsx';
import { Fold } from '../../components/Fold.tsx';
import { NextStep } from '../../components/NextStep.tsx';
import { type Notice, Notices } from '../../components/Notices.tsx';
import { usePaperworkNote } from '../../components/PaperworkFirstNote.tsx';
import { usePhoneNote } from '../../components/PhoneNote.tsx';
import { UpdateReady } from '../../components/UpdateReady.tsx';
import type { AssistantView } from '../../conversation.ts';
import { useMediaQuery } from '../../hooks.ts';
import { t, tx } from '../../i18n/i18n.ts';
import { Count } from '../../kit/Count.tsx';
import { Swap } from '../../kit/Swap.tsx';
import { LaneHead } from '../../lanes/LaneHead.tsx';
import { LaneList } from '../../lanes/LaneList.tsx';
import {
  type AssistantHere,
  assistantHereNow,
  assistantStarts,
  assistantUnknown,
  assistantWord,
  noAgents,
  type Starter,
  waitingForAnAgent,
  whoStarts,
} from '../../listening.ts';
import { reduced } from '../../motion/reduced.ts';
import { isWithdrawing } from '../../offline/capture-queue.ts';
import { useInstallBanner } from '../../offline/InstallBanner.tsx';
import { QueuedCaptures } from '../../offline/QueuedCaptures.tsx';
import { discardQueued, useQueue } from '../../offline/queue-store.ts';
import { useUpdate } from '../../offline/use-updater.ts';
import {
  entryRoute,
  offItemCount,
  offItemEntries,
  offlineWithWaiting,
  oldestOffItem,
  rowKeyOf,
  waitingRead,
} from '../../pending.ts';
import { useReportNote } from '../../report/news.tsx';
import { hablarHash } from '../../selection.ts';
import type { Item } from '../../types.ts';
import { ScopeSwitch } from '../all/ScopeSwitch.tsx';
import { dayLine, tocaBlocks, universeOf } from './blocks.tsx';
import { atascoDek, tocaDek } from './dek.ts';
import { takeSectionRequest } from './focus-section.ts';
import { type Recap as DayRecap, recapOf } from './today.ts';

// Te toca and Atasco (SPEC §8.1, mock:1460-1493; agents mock §4): one centred column, the head with
// its dek and the day's recap under it, the lanes with the sections in order, closed work on the
// trunk. Who does what is on each row and in the topbar's menu; an agent's last hours in its sheet.

export { dayLine, rowCall, tocaBlocks, universeOf } from './blocks.tsx';

// The day's recap under the title: what they handed over, what you approved (in your colour) and
// what you sent back.
function Recap({ today, phone }: { today: DayRecap; phone: boolean }) {
  // The sentence is the interface's voice (sans) with its figures in mono, on the desk and on the
  // phone alike; only the phone's line has no hairline running out to the edge.
  const sentence = tx(today.day === 'today' ? 'toca.colophon' : 'toca.colophon.yesterday', {
    handed: <Count value={today.handed} hold />,
    approved: <Count className="you" value={today.approved} hold />,
    sent: <Count value={today.sent} hold />,
  });
  if (phone) {
    return (
      <p className="p-recap" data-leaf="">
        {sentence}
      </p>
    );
  }
  return (
    <div className="recap" data-leaf="">
      <span>{sentence}</span>
      <span className="rule" />
    </div>
  );
}

// Nobody connected (agents mock §4): one block with the way to connect one, counting the work on
// an agent's turn that nobody has taken.
function NoAgents({
  items,
  now,
  assistant,
  starter,
  onConnect,
  compact,
}: {
  items: Item[];
  now: number;
  // Work waits under it: as small as the other notices.
  compact: boolean;
  // The assistant is there: it is no worker, and «no agent» is never said beside it (D-596db5).
  assistant?: AssistantHere | undefined;
  // Who starts the workers: where the assistant does, nothing here asks to connect one.
  starter: Starter;
  onConnect: () => void;
}) {
  // What an agent could take now: not what was set aside for later, nor what an open item blocks (it
  // waits for that one, as its row says; D-4d87ad), nor what Otea holds or the person must settle.
  const waiting = waitingForAnAgent(items, now);
  return (
    <div className="noagents" role="status" data-compact={compact || undefined} data-leaf="">
      {compact ? null : (
        <svg viewBox="-12 -12 24 24" width="34" height="34" aria-hidden="true">
          <circle
            r="7"
            fill="none"
            stroke="var(--ink-3)"
            strokeWidth="1.3"
            strokeDasharray="2.4 2.2"
          />
        </svg>
      )}
      <div>
        <h4>{t(assistant ? 'toca.noWorkers.title' : 'toca.noAgents.title')}</h4>
        <p>
          {assistantStarts(starter)
            ? waiting
              ? t('toca.noAgents.count', { count: waiting })
              : t('toca.noAgents.none')
            : waiting
              ? t('toca.noAgents.waiting', { count: waiting })
              : t('toca.noAgents.nothing')}
          {assistant
            ? ` ${t(assistantStarts(starter) ? `toca.noWorkers.starts.${starter}` : 'toca.noWorkers.assistant', { assistant: assistantWord(assistant) })}`
            : ''}
          {starter === 'off' || starter === 'idle' || (starter === 'full' && !assistant)
            ? ` ${t(`listen.starts.${starter}`)}`
            : ''}
        </p>
        <div className="acts">
          <ConnectButton starter={starter} onConnect={onConnect} />
        </div>
      </div>
    </div>
  );
}

// The assistant is offline and things wait for it: Te toca says so (it never reads «nothing waits»
// while the person's messages and notes sit unread), with how many and the way to Hablar, where
// the way to bring it back is.
function AssistantAway({ assistant }: { assistant: AssistantView }) {
  return (
    <div className="assistant-off" role="status" data-leaf="">
      <i aria-hidden="true" />
      <div>
        <h4>{t('toca.secOff.title', { name: assistant.name })}</h4>
        <p>{t('toca.secOff.waiting', { what: waitingWords(assistant.waiting) })}</p>
        <a className="assistant-off-go" href={hablarHash()}>
          {t('toca.secOff.go')}
        </a>
      </div>
    </div>
  );
}

export function TocaView({ atasco = false }: { atasco?: boolean }) {
  const app = useApp();
  // The boards, read for the rows that say a request holds a draft (a new board, a change).
  useBoards(app.version);
  const types = (it: Item) => typeOfItem(it, app.collectionOf);
  const ctx = { now: app.now, items: app.all, types };
  const today = recapOf(app.feed, ctx);
  // A row that is no item (a question on a Bandeja note, the assistant's own) opens Hablar.
  const off = new Map(offItemEntries(app).map((entry) => [rowKeyOf(entry), entry]));
  const open = (id: string) => {
    const entry = off.get(id);
    if (entry) return app.go(entryRoute(entry));
    return app.route.item === id ? app.closeItem() : app.openItem(id);
  };
  // Without the PC the assistant's state is the last one read: the offline line says the PC is out
  // of reach, and this card waits for an answer to be true.
  const away = atasco || assistantUnknown(app) ? null : offlineWithWaiting(app.assistant);
  // No item on any board (every project has Pedidos, so never no board): the project's own page.
  const empty =
    app.items.status === 'ready' &&
    !atasco &&
    app.all.length === 0 &&
    off.size === 0 &&
    (app.pending?.unverified?.length ?? 0) === 0 &&
    away === null;
  // On the phone En camino comes folded in one line.
  const [encamino, setEncamino] = useState(false);
  // Before the first load nothing is known yet: it says so, never that nothing waits (P5-R3-6),
  // and draws no lanes, whose empty sections would say it too, nor a recap of zeros.
  const loading = !waitingRead(app);
  // The day's recap sits under the title, on Te toca.
  // Nor before the feed's first read: «handed over 0, approved 0» of a reload was a count of
  // nothing read yet, and read 16/15/5 a few seconds later (shown-facts row 18).
  const recap = !atasco && !loading && app.feedLoaded;
  // Nobody connected, on the desk: the way to connect one, over the lanes.
  // Not before pending is read: the card would show and fold at once where the boards say it.
  const lonely = !atasco && !app.phone && !empty && !loading && noAgents(app.agents);
  const boardsListed = [...off.values()].some(({ kind }) => kind === 'worker');
  // What was captured while the PC did not answer, until it goes.
  const queue = useQueue();

  // The notices over the list, one at a time (B52); compact while something waits for the person.
  const waits = off.size > 0 || app.all.some((it) => waitsForPerson(it, app.now));
  const paperwork = usePaperworkNote(!loading);
  const phoneNote = usePhoneNote();
  const reportNote = useReportNote();
  const update = useUpdate();
  // The phone's first open in a browser: a quiet note in the header, never over the page.
  const install = useInstallBanner(waits);
  // The style sheets draw it only on a phone held upright (phone.css): what is not drawn is not
  // counted behind «y N avisos más».
  const sideways = useMediaQuery('(max-height: 500px)');
  const listed = !loading && !empty;
  // What is true now (the assistant away, no agent) stands before the note of a first run.
  const notices: Notice[] = [
    {
      key: 'away',
      due: listed && !!away,
      node: listed && away && <AssistantAway assistant={away} />,
    },
    // The notice of the boards nobody works says it too, and then carries the button.
    {
      key: 'lonely',
      due: listed && !atasco && lonely && !boardsListed,
      node:
        !listed || atasco || app.phone ? null : (
          <Fold className="lonely-fold" show={lonely && !boardsListed}>
            <NoAgents
              items={app.all}
              now={app.now}
              assistant={assistantHereNow(app)}
              starter={whoStarts(app)}
              onConnect={app.openConnect}
              compact={waits}
            />
          </Fold>
        ),
    },
    // What this version brings of what they reported: it stands until they say they saw it.
    { key: 'reported', due: !loading && !atasco && reportNote !== null, node: reportNote },
    { key: 'paperwork', due: !!paperwork, node: paperwork },
    // Quiet and short, gone by itself. Not before the first note is read: one stands, then the other.
    ...(listed && !atasco && paperwork !== undefined
      ? [{ key: 'phone', due: phoneNote !== null, node: phoneNote }]
      : []),
    {
      key: 'update',
      due: listed && update.view.state === 'ready',
      node: listed && <UpdateReady />,
    },
    {
      key: 'install',
      due: app.phone && install !== null && !sideways,
      node: app.phone && install,
    },
  ];
  const stack = <Notices list={notices} compact={waits} />;

  // A link to Atasco lands here: its section is brought into view once the lanes have drawn, and
  // takes the focus for the keys (the page gives the way to the stuck work, not a screenful of the
  // rest).
  useEffect(() => {
    if (loading) return;
    const key = takeSectionRequest();
    if (key === null) return;
    const timer = setTimeout(() => {
      const section = document.querySelector<HTMLElement>(`.panel .sec[data-k="${key}"]`);
      if (!section) return;
      section.setAttribute('tabindex', '-1');
      section.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
      section.focus({ preventScroll: true });
    }, 600);
    return () => clearTimeout(timer);
  }, [loading]);

  let dekKey: string;
  let dek: React.ReactNode;
  if (loading) {
    dekKey = 'loading';
    dek = t('common.loading');
  } else if (atasco) {
    const d = atascoDek(app.all, app.now);
    dekKey = d.lead + d.quiet.map((q) => q.agent + q.text).join(';');
    dek = (
      <>
        {d.lead}
        {d.quiet.map((q, i) => (
          <span key={q.agent + String(i)}>
            {i ? '; ' : ''}
            <em>{q.agent}</em>
            {q.text}
          </span>
        ))}
        {d.quiet.length ? '.' : ''}
      </>
    );
  } else {
    const d = tocaDek(app.all, today.day === 'today' ? today.handed : 0, app.now, {
      count: offItemCount(app),
      since: oldestOffItem(app),
    });
    dekKey = d.lead;
    dek = d.lead;
  }

  return (
    <div className="panel">
      <section className="listcol">
        <header className="head" data-enter="head" data-toast-clear="">
          <div className="kicker" data-leaf="">
            <b>{app.project?.name ?? ''}</b> &nbsp;·&nbsp; {dayLine(app.now)}
          </div>
          {atasco ? null : <ScopeSwitch scope="here" />}
          <h1 className="display" data-leaf="">
            {atasco ? t('toca.atasco') : t('toca.title')}
          </h1>
          <div className="dek" data-leaf="">
            <Swap k={dekKey} as="div">
              {dek}
            </Swap>
          </div>
          {recap ? <Recap today={today} phone={app.phone} /> : null}
          {/* On the phone the notices stand in the header, never over the rows. */}
          {app.phone ? stack : null}
        </header>
        {atasco ? null : (
          <QueuedCaptures
            captures={queue.captures.filter((c) => !isWithdrawing(c))}
            onDiscard={(capture) => void discardQueued(capture)}
          />
        )}
        {/* What a project made now does comes first, also where it is still empty: it covers nothing,
            and the guide waits for it (ui/src/guide/calm.ts). */}
        {app.phone ? null : stack}
        {loading ? null : empty ? (
          <EmptyProject />
        ) : (
          <>
            <LaneHead />
            <LaneList
              list={atasco ? 'atasco' : 'toca'}
              blocks={tocaBlocks(app, atasco, {
                onTriage: () => app.go({ view: 'triage' }),
                ...(lonely && boardsListed
                  ? {
                      connect: (
                        <ConnectButton starter={whoStarts(app)} onConnect={app.openConnect} />
                      ),
                    }
                  : {}),
                ...(app.phone ? { phone: { encamino, onFold: () => setEncamino((v) => !v) } } : {}),
              })}
              universe={universeOf(app.all, app.now)}
              sink
              arrivals
              drawInOnMount
              onRow={open}
            />
            {/* Under the queue: what waits for an answer comes first, never pushed out of view. */}
            {atasco ? null : <NextStep key={app.project?.id} />}
          </>
        )}
      </section>
    </div>
  );
}
