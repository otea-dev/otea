import type { CSSProperties, ReactNode } from 'react';
import { canPutAway } from '../../../../src/core/conversation.ts';
import { activeLease } from '../../active-lease.ts';
import { clockOf } from '../../activity.ts';
import { postEscalationDismiss } from '../../api.ts';
import { type App, typeOfItem, useApp } from '../../app/context.tsx';
import { approvedWord } from '../../approved-word.ts';
import { calledBy } from '../../assistant/called.ts';
import {
  boardDraftKind,
  onPublishedBoard,
  publishedDefinition,
} from '../../board-studio/home/boards-store.ts';
import { AskedText, closedNote, PutAway } from '../../components/Asked.tsx';
import { ChecksProposalRow, PaperworkProposalRow } from '../../components/PaperworkProposal.tsx';
import { PermissionRow } from '../../components/PermissionRow.tsx';
import { Prof } from '../../components/Prof.tsx';
import { Ticked } from '../../components/Ticked.tsx';
import { RowUnheard, SetAsideMark } from '../../components/Unheard.tsx';
import { WorkerBoards } from '../../components/WorkerBoards.tsx';
import { WorkerCopy } from '../../components/WorkerCopy.tsx';
import { mainPath } from '../../derive/path.ts';
import {
  agentOf,
  askingAgent,
  boardThen,
  handedNote,
  OPTIONAL_SECTIONS,
  TOCA_SECTIONS,
  type TocaContext,
  type TocaSection,
  tocaSection,
} from '../../derive/toca.ts';
import { turnSince, waitedText, whenText } from '../../derive/when.ts';
import { isAssistantDraft } from '../../guide/draft-mark.ts';
import { language, type PlainKey, t, tx } from '../../i18n/i18n.ts';
import { Icon } from '../../kit/Icon.tsx';
import { toast } from '../../kit/index.ts';
import { AgentMark } from '../../kit/Marks.tsx';
import { laneOf } from '../../lanes/geometry.ts';
import type { Universe } from '../../lanes/handoff.ts';
import type { LaneBlock } from '../../lanes/LaneList.tsx';
import { lookOf } from '../../lanes/looks.ts';
import {
  assistantHereNow,
  assistantStarts,
  type Starter,
  unheard,
  whoStarts,
  workingAgents,
} from '../../listening.ts';
import { hushLine, noticeLine, sessionWord } from '../../notice.ts';
import {
  cardsOn,
  offItemEntries,
  type PendingEntry,
  type PendingUnverified,
  rowKeyOf,
} from '../../pending.ts';
import { actedWith } from '../../presence.ts';
import { stateWord } from '../../preset-words.ts';
import { roundOf } from '../../rounds.ts';
import type { Item } from '../../types.ts';
import { byPriority } from '../board/matrix.ts';
import { rowText } from '../hablar/TeEspera.tsx';
import { deliveryOf, evidenceWords, quietLine } from './phone.ts';
import { spanText } from './words.ts';

// The blocks of Te toca and Atasco (SPEC §8.1, mock:1694-1804): the sections in order, each with
// its count, gloss and empty line, and the toca rows: title, where it is, the call to act and its
// small line, the age.

const GLOSS: Partial<Record<TocaSection, PlainKey>> = {
  otros: 'toca.gloss.otros',
  encamino: 'toca.gloss.encamino',
  apartados: 'toca.gloss.apartados',
  cerrados: 'toca.gloss.cerrados',
};

// Words with a list in them keep their lines in a row (lanes.css `[data-lines]`).
const listed = (text: string): true | undefined =>
  /^[ \t]*(?:[-*+•]|\d+[.)])[ \t]/m.test(text) || undefined;

// Cerrados shows at most this many, newest first.
const CLOSED_SHOWN = 12;

// The day as the kicker says it: miércoles 11 de noviembre.
export function dayLine(now: number): string {
  return new Intl.DateTimeFormat(language(), { weekday: 'long', day: 'numeric', month: 'long' })
    .format(now)
    .replace(',', '');
}

// Every item's lane, look and closing, for the handoff's virtual ends.
export function universeOf(items: readonly Item[], now: number): Universe {
  return new Map(
    items.map((it) => [
      it.id,
      { lane: laneOf(it.turn), look: lookOf(it, now), closed: it.turn === 'none' },
    ]),
  );
}

export type SubKey =
  | 'toca.sub.holds'
  | 'toca.sub.asks'
  | 'toca.sub.hands'
  | 'toca.sub.yourTurn'
  | 'toca.sub.then'
  | 'toca.sub.thenAgent'
  | 'toca.sub.thenClose'
  | 'toca.sub.does'
  | 'toca.sub.nobody'
  | 'toca.sub.leftQueued'
  | 'toca.sub.waitsFor'
  | 'toca.sub.waitsAgent'
  | 'toca.sub.waitsKids'
  | 'toca.sub.landsAfter'
  | 'toca.sub.landsAfterFiles'
  | 'toca.sub.setAside'
  | 'toca.sub.otros'
  | 'toca.sub.bounced'
  | 'toca.sub.bouncedRequest'
  | 'toca.sub.bouncedNote'
  | 'toca.sub.bouncedRequestNote'
  | 'toca.sub.merging'
  | 'toca.sub.mergeOnly'
  | 'toca.sub.mergeNothing'
  | 'toca.sub.mergeIn'
  | 'toca.sub.didIt'
  | 'toca.sub.closedBy'
  | 'toca.sub.closedByYou'
  | 'toca.sub.closedRelayed';

export type RowCall = { act: string; sub: { key: SubKey; agent?: string } };

const sub = (key: SubKey, agent?: string | null): RowCall['sub'] =>
  agent ? { key, agent } : { key };

// What comes of a row on the way: while an open item blocks it, it waits for that one; else what
// its next state is, along its main path (or the first way on from a state off it): your review,
// another agent's step, or the close.
function onTheWay(item: Item, ctx: TocaContext): string {
  const blocker = item.relations?.find(
    (r) => r.kind === 'blocked_by' && (ctx.find?.(r.id)?.turn ?? 'none') !== 'none',
  );
  if (blocker) return t('toca.act.waitsOn', { id: blocker.id });
  const type = ctx.types(item);
  if (!type) return t('toca.act.encamino');
  const path = mainPath(type);
  const at = path.indexOf(item.state);
  const next =
    at >= 0
      ? path[at + 1]
      : type.transitions?.find(
          (m) =>
            m.from === item.state &&
            type.states.find((s) => s.name === m.to)?.closes !== 'discarded',
        )?.to;
  const turn = type.states.find((s) => s.name === next)?.turn;
  if (turn === 'agent') return t('toca.act.agents');
  if (turn === 'none') return t('toca.act.closes');
  // On a board a step of yours (not its review) comes next: your turn, not your review.
  if (next && ctx.onBoard?.(item) && !next.endsWith('__review')) return t('toca.act.yours');
  return t('toca.act.encamino');
}

// What the row asks of you, and its small line: who has it, who asks, who hands it over, who comes
// next (mock:1740-1747).
export function rowCall(item: Item, sec: TocaSection, ctx: TocaContext): RowCall {
  const { feed, now } = ctx;
  switch (sec) {
    case 'atasco':
      return {
        act: t('toca.act.atasco'),
        // Its holder's session ended: nobody holds it, whatever the lease says (D-448242).
        sub:
          item.expiredLease?.gone || item.expiredLease?.session === 'closed'
            ? sub('toca.sub.nobody')
            : sub('toca.sub.holds', item.expiredLease?.holder ?? agentOf(item, feed)),
      };
    case 'preguntas':
      return {
        act: t('toca.act.preguntas'),
        sub: sub('toca.sub.asks', askingAgent(item, feed)),
      };
    case 'revisiones': {
      const who = handedNote(item, feed)?.agent ?? agentOf(item, feed);
      // The second look at work they approved already says so: what is left to read is the merge
      // (D-4b7783). Only a round Otea checked says «only»; the agent's word alone says it came back.
      if (item.mergeRound)
        return {
          act: t('toca.act.revisiones'),
          sub: sub(
            item.mergeRound.files === null
              ? 'toca.sub.mergeIn'
              : item.mergeRound.files === 0
                ? 'toca.sub.mergeNothing'
                : 'toca.sub.mergeOnly',
          ),
        };
      return {
        act: t('toca.act.revisiones'),
        sub: who ? sub('toca.sub.hands', who) : sub('toca.sub.yourTurn'),
      };
    }
    case 'propios': {
      const type = ctx.types(item);
      const path = type ? mainPath(type) : [];
      const next = ctx.leadsTo?.(item) ?? path[path.indexOf(item.state) + 1];
      const turn = type?.states.find((s) => s.name === next)?.turn;
      if (turn === 'none') return { act: t('toca.act.propios'), sub: sub('toca.sub.thenClose') };
      // On a board the next step's agent is whichever takes it, not the last one that acted.
      const who = ctx.onBoard?.(item) ? null : agentOf(item, feed);
      return {
        act: t('toca.act.propios'),
        sub: who ? sub('toca.sub.then', who) : sub('toca.sub.thenAgent'),
      };
    }
    case 'otros':
      // Who, in the person's own words: the row adds the age (since they marked it).
      return {
        act: t('toca.act.otros', { who: item.waitingOn?.who ?? '' }),
        sub: sub('toca.sub.otros'),
      };
    case 'apartados':
      // Set aside for later: with nobody, and no review promised (D-7e9322).
      return {
        act: t('toca.act.apartados'),
        sub: sub('toca.sub.setAside', item.setAside?.by),
      };
    case 'encamino': {
      // Approved is not landed: it says so until an agent has merged it (U1, field study 4).
      const act = approvedWord(item) ?? onTheWay(item, ctx);
      // Set aside for later: who did, never «espera a un agente» (P7-R3-1).
      if (item.setAside) return { act, sub: sub('toca.sub.setAside', item.setAside.by) };
      const holder = activeLease(item.lease, now)?.holder;
      // Its holder left and another agent will take it: it says who left, never who waits for it.
      if (item.expiredLease?.gone && !holder)
        return { act, sub: sub('toca.sub.leftQueued', item.expiredLease.holder) };
      if (holder) return { act, sub: sub('toca.sub.does', holder) };
      // Taken back after it was approved: a change landed first and this one conflicted with it.
      if (item.merging && !item.landsAfter?.overlap)
        return { act, sub: sub('toca.sub.merging', item.merging.after.join(', ')) };
      if (item.bounced)
        return {
          act,
          sub: sub(
            item.bounced.cause === 'request'
              ? 'toca.sub.bouncedRequest'
              : item.bounced.cause === 'note'
                ? 'toca.sub.bouncedNote'
                : item.bounced.cause === 'requestNote'
                  ? 'toca.sub.bouncedRequestNote'
                  : 'toca.sub.bounced',
          ),
        };
      // Approved, and another item lands in its base first (the line is on its page).
      if (item.landsAfter)
        return {
          act,
          sub: sub(
            item.landsAfter.overlap ? 'toca.sub.landsAfterFiles' : 'toca.sub.landsAfter',
            item.landsAfter.first,
          ),
        };
      if ((item.children?.open ?? 0) > 0) return { act, sub: sub('toca.sub.waitsKids') };
      const who = agentOf(item, feed);
      return { act, sub: who ? sub('toca.sub.waitsFor', who) : sub('toca.sub.waitsAgent') };
    }
    case 'cerrados': {
      if (item.closes === 'discarded') {
        const closing = feed.findLast(
          (e) => e.itemId === item.id && e.type === 'transitioned' && e.data.to === item.state,
        );
        const relayer = typeof closing?.data.via === 'string' ? closing.data.via : null;
        const by =
          closing?.actor.kind === 'otea'
            ? 'Otea'
            : closing?.actor.kind === 'agent' && !relayer
              ? closing.actor.name
              : null;
        return {
          act: t('toca.act.dropped'),
          sub: relayer
            ? sub('toca.sub.closedRelayed', relayer)
            : by
              ? sub('toca.sub.closedBy', by)
              : sub('toca.sub.closedByYou'),
        };
      }
      // On a board, a step of yours you closed yourself: you did it, not the agent before you
      // (P4-R3-3). A review you approved was the agent's work.
      const closing = feed.findLast(
        (e) => e.itemId === item.id && e.type === 'transitioned' && e.data.to === item.state,
      );
      const yours =
        !!ctx.onBoard?.(item) &&
        closing?.actor.kind === 'human' &&
        !String(closing.data.from ?? '').endsWith('__review');
      const who = yours ? null : agentOf(item, feed);
      // Closed by an agent's relay of what the person said: never «cerrado por ti».
      const relayer = typeof closing?.data.via === 'string' ? closing.data.via : null;
      return {
        // Done with its branch not merged yet reads apart from a merged one (P3C-R2-6).
        act: item.merge === 'waiting' ? t('boardView.approvedUnmerged') : t('toca.act.done'),
        sub: relayer
          ? sub('toca.sub.closedRelayed', relayer)
          : who
            ? sub('toca.sub.didIt', who)
            : sub('toca.sub.closedByYou'),
      };
    }
  }
}

// "1 sin respuesta" while notes wait for the agent's answer, else "claude-d contestó".
export function notesMark(notes: NonNullable<Item['notes']>): string | null {
  if (notes.unanswered > 0) return t('notes.unanswered', { count: notes.unanswered });
  return notes.replied ? t('toca.replied', { agent: notes.replied.by }) : null;
}

type TocaApp = Pick<App, 'all' | 'now' | 'feed' | 'collectionOf' | 'route'> &
  Partial<Pick<App, 'agents' | 'assistant' | 'pending' | 'takeBack' | 'phone' | 'sync' | 'pcLost'>>;

// What a board with no worker asks, the same here and on the page of all projects.
export function WorkerAct({ starter }: { starter: Starter }) {
  return (
    <div className="a" data-leaf="">
      {t(
        assistantStarts(starter)
          ? starter === 'full'
            ? 'toca.act.workerFull'
            : starter === 'asks'
              ? 'toca.act.workerAsks'
              : 'toca.act.workerAssistant'
          : 'toca.act.worker',
      )}
      {/* Nothing is asked of the person where the assistant starts them. */}
      {assistantStarts(starter) ? null : <small>{t('toca.sub.yourTurn')}</small>}
    </div>
  );
}

// A question that is no item (on a Bandeja note, or the assistant's own), as a row of «Preguntas para
// ti»: what it is about, who asks, since when. It opens Hablar, where its buttons are.
export function OffRow({
  entry,
  now,
  aboutTitle,
  connect,
  tag,
}: {
  entry: PendingEntry;
  now: number;
  // The project of the row, where one list holds several.
  tag?: ReactNode;
  // The way to connect an agent, on the notice of the boards while it stands for the «No agent
  // connected» card.
  connect?: ReactNode;
  // The title of the item a question of the assistant's is about: the question is a decision beside
  // the item's own (D-615c59), so its row says which item it is.
  aboutTitle?: string | undefined;
}) {
  const app = useApp();
  const assistant = entry.kind === 'assistant';
  const report = entry.kind === 'escalation';
  const worker = entry.kind === 'worker';
  if (entry.kind === 'permission') return <PermissionRow entry={entry} now={now} tag={tag} />;
  if (entry.kind === 'proposal')
    return entry.ref.startsWith('checks:') ? (
      <ChecksProposalRow entry={entry} now={now} tag={tag} />
    ) : (
      <PaperworkProposalRow since={entry.since} now={now} tag={tag} />
    );
  // Who starts the workers: where the assistant does, the row asks for no paste and offers none
  // (the manual way is in the agents' menu).
  const starter = whoStarts(app);
  if (worker) {
    return (
      <>
        <div className="main-c">
          <div className="t wk" data-leaf="" data-title="">
            <span className="tt">
              <Ticked text={rowText(entry, [], starter)} />
            </span>
          </div>
          {entry.boards ? (
            // Several boards are this one row: each is named, with its way in and its text.
            <div data-leaf="">
              <WorkerBoards boards={entry.boards} copy={!assistantStarts(starter)} />
            </div>
          ) : (
            <div className="m" data-leaf="">
              <span className="id">{entry.ref}</span>
              {tag}
              <span className="mpt">
                <span className="sep">·</span>
                <span>{t('toca.off.worker')}</span>
              </span>
            </div>
          )}
          {/* Where the person starts them, the text the row speaks of is here. */}
          {connect || (!entry.boards && !assistantStarts(starter)) ? (
            <div className="pw-acts" data-leaf="">
              {!entry.boards && !assistantStarts(starter) ? <WorkerCopy board={entry.ref} /> : null}
              {connect}
            </div>
          ) : null}
        </div>
        <WorkerAct starter={starter} />
        <div className="age" data-leaf="">
          {waitedText(entry.since, now)}
        </div>
      </>
    );
  }
  return (
    <>
      <div className="main-c">
        <div className="t" data-leaf="" data-title="">
          <span className="tt" data-lines={assistant ? listed(entry.text ?? '') : undefined}>
            {assistant ? (
              <AskedText text={entry.text ?? entry.title} />
            ) : report ? (
              (entry.text ?? entry.title)
            ) : (
              entry.title
            )}
          </span>
        </div>
        <div className="m" data-leaf="">
          <span className="id">
            {assistant ? (entry.about ?? t('toca.off.assistant')) : entry.ref}
          </span>
          {tag}
          {/* What kind of row it is, a part with its dot as «Todos» says it of another project. */}
          {assistant ? (
            <span className="bd">
              {aboutTitle !== undefined ? <span className="bds">› {aboutTitle}</span> : null}
            </span>
          ) : (
            <span className="mpt">
              <span className="sep">·</span>
              <span>
                {t(report ? 'toca.off.report' : 'toca.off.bandeja')}
                {report ? ` › ${entry.title}` : ''}
              </span>
            </span>
          )}
          {/* The assistant's question is one of the conversation's, not work left on the item: said
              on a part the phone shows too. */}
          {assistant ? (
            <span className="mpt ask-kind">
              <span className="sep">·</span>
              <span>{t('toca.off.asked')}</span>
            </span>
          ) : null}
          {assistant && closedNote(entry) ? (
            <span className="mpt ask-closed">
              <span className="sep">·</span>
              <span>{closedNote(entry)}</span>
            </span>
          ) : null}
          {/* What a note's refiner asks: a part of the line of its own, as an item's question is,
              because the board-name part above is hidden on the phone and at 200% (D-deef2e). */}
          {entry.text !== undefined && !assistant && !report ? (
            <span className="mpt" data-lines={listed(entry.text)}>
              <span className="sep">·</span>
              <span>{entry.text}</span>
            </span>
          ) : null}
        </div>
        {assistant && canPutAway(entry) ? (
          <div className="pw-acts" data-leaf="">
            <PutAway entry={entry} />
          </div>
        ) : null}
      </div>
      <div className="a" data-leaf="">
        {t(report ? 'toca.act.report' : 'toca.act.preguntas')}
        <small>
          {entry.by
            ? tx(report ? 'toca.sub.reports' : 'toca.sub.asks', {
                agent: <b>{calledBy(entry.by, app)}</b>,
              })
            : t('toca.sub.yourTurn')}
        </small>
      </div>
      <div className="age" data-leaf="">
        {waitedText(entry.since, now)}
      </div>
    </>
  );
}

export function TocaRow({
  it,
  sec,
  app,
  ctx,
  phone = false,
  card,
  tag,
  below,
  sid = it.id,
  away = false,
}: {
  it: Item;
  sec: TocaSection;
  app: TocaApp;
  ctx: TocaContext;
  phone?: boolean;
  // The assistant's card on this item (send it back, drop it): its own decision, offered a second way.
  card?: PendingEntry['card'];
  // The project of the row, where one list holds several.
  tag?: ReactNode;
  // What is answered in the row itself, under its line.
  below?: ReactNode;
  // Its name for the handoff: ids repeat across projects.
  sid?: string;
  // An item of another project: nothing this project's page knows of its id is said of it.
  away?: boolean;
}) {
  const when = whenText(it, app.now);
  const type = ctx.types(it);
  const call = rowCall(it, sec, ctx);
  const stuck = sec === 'atasco' && it.expiredLease;
  const round = stuck ? 0 : roundOf(it, app.feed);
  // On the phone a review says what the agent delivered: its note and how much evidence.
  const delivered = phone && sec === 'revisiones' ? deliveryOf(it, app.feed) : null;
  const files = delivered ? evidenceWords(delivered.images, delivered.files) : '';
  // The person's notes on the round: still waiting for the agent, or its latest answer, a light
  // mark that never changes whose turn it is.
  const mark = it.notes ? notesMark(it.notes) : null;
  // On the desk, the profile the agent acted with beside its name (agents mock §5).
  const who = call.sub.agent;
  const prof =
    who && !phone
      ? actedWith(
          who,
          app.feed.filter((e) => e.itemId === it.id),
          app.agents,
          sec === 'cerrados' && it.doer === who ? it.doerProfile : null,
        )
      : null;
  // The draft their assistant handed in on this Pedido, waiting to be read: the guide lights its row.
  const draftKind = away ? undefined : boardDraftKind(it.id);
  const draft = draftKind === 'new' && isAssistantDraft(it, app.assistant);
  return (
    <>
      <div className="main-c" data-guide={draft ? 'draft' : undefined}>
        <div className="t" data-leaf="" data-title="">
          <span className="tt" data-s={`${sid}:t`}>
            {it.title}
          </span>
        </div>
        {/* How wide the id is, in characters: what is left beside it is all «where it is» may take
            (projects.css). */}
        <div className="m" data-leaf="" style={{ '--idch': it.id.length } as CSSProperties}>
          <span className="id" data-s={`${sid}:id`}>
            {it.id}
          </span>
          {tag}
          <span className="bd">
            {/* A long name may be cut, down to a few letters; a short one never. */}
            <span className="bdc" data-long={it.collection.length > 8 ? '' : undefined}>
              {it.collection}
            </span>
            <span className="bds">› {stateWord(type, it.state)}</span>
          </span>
          {/* What is asked, in the row: two questions on items of one name were told apart only by
              opening each (rc16 D-dafbcc). */}
          {sec === 'preguntas' && it.asks ? (
            <span className="mpt" data-asks="" data-lines={listed(it.asks.text)}>
              <span className="sep">·</span>
              <span>{it.asks.text}</span>
            </span>
          ) : null}
          {stuck ? (
            <span className="mpt">
              <span className="sep">·</span>
              <span className="warn">
                {it.expiredLease?.gone
                  ? t('toca.left', {
                      agent: it.expiredLease.holder,
                      time: clockOf(Date.parse(it.expiredLease.expiresAt)),
                    })
                  : t('toca.quiet', {
                      time: spanText(app.now - Date.parse(it.expiredLease?.expiresAt ?? '')),
                      session: sessionWord(it.expiredLease?.session),
                    })}
              </span>
            </span>
          ) : it.heldInMain ? (
            // Sent back, and the remote had already taken it: main holds what you refused.
            <span className="mpt" data-landing="">
              <span className="sep">·</span>
              <span className="warn">{t('toca.heldInMain', { base: it.heldInMain.base })}</span>
            </span>
          ) : it.landingBy?.by === 'person' ? (
            // Approved, and Otea could not add it to the project for a reason only you can settle.
            <span className="mpt" data-landing="">
              <span className="sep">·</span>
              <span>{t('toca.landWaits')}</span>
            </span>
          ) : round >= 2 ? (
            <span className="mpt">
              <span className="sep">·</span>
              <span className="round">{t('toca.round', { n: round })}</span>
            </span>
          ) : null}
          {/* What the agent said of its long step: its own words, since when (B9). */}
          {noticeLine(it) ? (
            <span className="mpt" data-notice="">
              <span className="sep">·</span>
              <span data-tip={noticeLine(it) ?? ''}>{noticeLine(it)}</span>
            </span>
          ) : hushLine(it, app.now) ? (
            <span className="mpt" data-notice="">
              <span className="sep">·</span>
              <span data-tip={hushLine(it, app.now) ?? ''}>{hushLine(it, app.now)}</span>
            </span>
          ) : null}
          {mark ? (
            <span className="mpt nt">
              <span className="sep">·</span>
              <span className="nt-mark">{mark}</span>
            </span>
          ) : null}
          {phone && draftKind ? (
            <span className="mpt" data-board-draft={draftKind}>
              <span className="sep">·</span>
              <span className={draftKind === 'change' ? 'br-chip you' : 'br-chip'}>
                {t(draftKind === 'change' ? 'br.kind.change' : 'br.kind.new')}
              </span>
            </span>
          ) : null}
          {card ? (
            <span className="mpt nt" data-card={card}>
              <span className="sep">·</span>
              <span className="nt-mark">{t(`toca.card.${card}` as 'toca.card.drop')}</span>
            </span>
          ) : null}
          {sec === 'encamino' && unheard(it, app.agents, app.now) ? (
            <RowUnheard
              item={it}
              agents={app.agents}
              working={workingAgents(app.agents, app.all, app.now, it.collection)}
              assistant={assistantHereNow(app)}
            />
          ) : null}
          {/* The phone hides the call to act, which says who set it aside on the desk. */}
          {phone && sec === 'apartados' && it.setAside ? (
            <SetAsideMark by={it.setAside.by} />
          ) : null}
          {phone && sec === 'otros' && it.waitingOn ? (
            <span className="mpt" data-waiting-on="">
              <span className="sep">·</span>
              <span className="calm">{t('toca.act.otros', { who: it.waitingOn.who })}</span>
            </span>
          ) : null}
        </div>
        {delivered && (delivered.note || files) ? (
          <div className="p-said" data-leaf="">
            <AgentMark name={delivered.agent} />
            <span>
              {delivered.note ? (
                <q>
                  <Ticked text={delivered.note} />
                </q>
              ) : null}
              {delivered.note && files ? ' · ' : null}
              {files}
            </span>
          </div>
        ) : null}
        {below}
      </div>
      <div className={sec === 'atasco' ? 'a warn' : 'a'} data-leaf="">
        {call.act}
        <small>
          {callSub(call)}
          {prof ? (
            <>
              {' '}
              <span className="pw">
                · <Prof profile={prof} />
              </span>
            </>
          ) : null}
          {/* One tap puts it back on your turn (D-2e8543). */}
          {sec === 'otros' ? (
            <>
              {' · '}
              <button
                type="button"
                className="sact"
                data-take-back=""
                data-leaf=""
                onClick={(e) => {
                  e.stopPropagation();
                  void app.takeBack?.(it.id, t('waiting.backToast', { id: it.id }));
                }}
              >
                {t('toca.act.otrosBack')}
              </button>
            </>
          ) : null}
        </small>
      </div>
      <div
        className={when.warn ? 'age warn' : 'age'}
        data-leaf=""
        data-s={`${it.id}:when`}
        data-tip={when.tip}
      >
        {/* The line beside already says who left and at what time: here, how long ago. */}
        {stuck && it.expiredLease?.gone
          ? waitedText(it.expiredLease.expiresAt, app.now)
          : when.text}
      </div>
    </>
  );
}

// Your sections: the empty ones join one line instead of each saying it is empty.
const YOURS: readonly TocaSection[] = ['atasco', 'preguntas', 'revisiones', 'propios'];

// phone (mobile mock 1): only what is yours on top, the empty ones in one italic line, En camino
// folded in one line until it is opened, no Cerrados.
export type TocaPhone = { encamino: boolean; onFold: () => void };

function FoldLine({ rows, ctx, o }: { rows: Item[]; ctx: TocaContext; o: TocaPhone }) {
  const first = rows[0];
  if (!first) return null;
  const who = agentOf(first, ctx.feed);
  return (
    <button
      type="button"
      className="p-fold"
      aria-expanded={o.encamino}
      onClick={(e) => {
        e.stopPropagation();
        o.onFold();
      }}
    >
      <span className="sum">
        {who ? <AgentMark name={who} decorative /> : null}
        {rows.length > 1
          ? t('phone.fold.more', { title: first.title, n: rows.length - 1 })
          : first.title}
      </span>
      <Icon name="chevron" />
    </button>
  );
}

// A heading of its own for what waits for you that is neither an item nor a question: the reports
// agents escalated and the boards nobody works. Nothing at all when there are none.
function offBlocks(
  key: 'avisos' | 'sinagente',
  entries: PendingEntry[],
  now: number,
  connect?: ReactNode,
): LaneBlock[] {
  if (entries.length === 0) return [];
  return [
    {
      kind: 'sec',
      key: `sec:${key}`,
      title: t(`toca.sec.${key}` as PlainKey),
      count: entries.length,
    },
    ...entries.map(
      (entry): LaneBlock => ({
        kind: 'row',
        key: rowKeyOf(entry),
        lane: 'you',
        look: 'yours',
        sec: key,
        content: <OffRow entry={entry} now={now} connect={connect} />,
      }),
    ),
  ];
}

// What an agent Otea does not know said (it did not take the name from a launch of yours): its
// words, who wrote them and a way to set it aside. A row of its own, uncounted: it is no wait of
// yours, and it never reads as one.
function UnverifiedRow({ entry, now }: { entry: PendingUnverified; now: number }) {
  const app = useApp();
  return (
    <>
      <div className="main-c">
        <div className="t" data-leaf="" data-title="">
          <span className="tt">{entry.text}</span>
        </div>
        <div className="m" data-leaf="">
          <span className="id">{entry.ref}</span>
          <span className="mpt">
            <span className="sep">·</span>
            <span>
              {t('toca.off.unverified')} › {entry.title}
            </span>
          </span>
        </div>
      </div>
      <div className="a" data-leaf="">
        <button
          type="button"
          className="hb-te-dismiss"
          disabled={!app.session.canWrite}
          onClick={(e) => {
            e.stopPropagation();
            postEscalationDismiss(entry.signal).catch((error: unknown) =>
              toast({
                msg: error instanceof Error ? error.message : String(error),
                fail: 'dismiss',
              }),
            );
          }}
        >
          {t('hablar.te.dismiss')}
        </button>
        <small>{tx('toca.sub.unverified', { agent: <b>{entry.by}</b> })}</small>
      </div>
      <div className="age" data-leaf="">
        {waitedText(entry.since, now)}
      </div>
    </>
  );
}

// Under a heading of its own, with a count of its own that is no part of Te toca's number.
// Only the first few are listed (the server bounds them): the rest are said, never silently left out.
function unverifiedBlocks(
  entries: readonly PendingUnverified[],
  more: number,
  now: number,
): LaneBlock[] {
  if (entries.length === 0) return [];
  return [
    {
      kind: 'sec',
      key: 'sec:unverified',
      title: t('toca.sec.unverified'),
      count: entries.length + more,
      gloss: more > 0 ? t('toca.gloss.unverifiedMore', { n: more }) : t('toca.gloss.unverified'),
    },
    ...entries.map(
      (entry): LaneBlock => ({
        kind: 'row',
        key: `unv:${entry.signal}`,
        lane: 'you',
        look: 'waiting',
        sec: 'unverified',
        content: <UnverifiedRow entry={entry} now={now} />,
      }),
    ),
  ];
}

// What every list of what waits for you reads a row with, so no two of them say it differently.
export function tocaContext(
  app: Pick<TocaApp, 'all' | 'now' | 'feed' | 'collectionOf' | 'agents'>,
): TocaContext {
  const listed = new Map(app.all.map((it) => [it.id, it]));
  return {
    now: app.now,
    feed: app.feed,
    types: (it: Item) => typeOfItem(it, app.collectionOf),
    onBoard: (it: Item) => onPublishedBoard(it.collection),
    find: (id: string) => listed.get(id),
    agents: app.agents ?? null,
    leadsTo: (it: Item) => {
      const def = publishedDefinition(it.collection);
      return def ? boardThen(def, it) : undefined;
    },
  };
}

// The small line under what a row asks of you, its agent in bold.
export function callSub(call: RowCall): ReactNode {
  return call.sub.agent
    ? tx(call.sub.key as 'toca.sub.holds', { agent: <b>{call.sub.agent}</b> })
    : t(call.sub.key as 'toca.sub.yourTurn');
}

export function tocaBlocks(
  app: TocaApp,
  atasco: boolean,
  o: { onTriage?: () => void; phone?: TocaPhone; connect?: ReactNode } = {},
): LaneBlock[] {
  const phone = atasco ? undefined : o.phone;
  const ctx = tocaContext(app);
  const by = new Map<TocaSection, Item[]>();
  for (const it of app.all) {
    const s = tocaSection(it, ctx);
    if (s) by.set(s, [...(by.get(s) ?? []), it]);
  }
  // What Otea counts that is no item: the questions of the Bandeja and of the assistant join the
  // questions for you, beside the items that ask. An agent's report and a board nobody works are not
  // questions: each has a heading of its own, so «Preguntas para ti» counts only questions
  // (s-real2, D-0454fd, D-35c7b8).
  const off = atasco ? [] : offItemEntries(app);
  // The cards of the assistant that act on an item that waits: the item's own decision, shown on its row.
  const cards = cardsOn(app);
  const questions = off.filter(
    ({ kind }) =>
      kind === 'permission' || kind === 'note' || kind === 'assistant' || kind === 'proposal',
  );
  const reports = off.filter(({ kind }) => kind === 'escalation');
  const noWorker = off.filter(({ kind }) => kind === 'worker');
  const blocks: LaneBlock[] = [];
  const at = (it: Item) => turnSince(it);
  const quiet: TocaSection[] = [];
  const quietBlock = () => {
    if (!quiet.length) return;
    blocks.push({ kind: 'empty', key: 'quiet', content: quietLine(quiet) });
    quiet.length = 0;
  };
  for (const sec of TOCA_SECTIONS) {
    if (atasco && sec !== 'atasco') continue;
    if (phone && sec === 'cerrados') continue;
    // Waiting on others and Set aside are there only while they have a row.
    if (OPTIONAL_SECTIONS.includes(sec) && !by.get(sec)?.length) continue;
    const asked = sec === 'preguntas' ? questions : [];
    // Atasco's own view (`atasco`) is that one section, which says so when it is empty.
    if (!atasco && YOURS.includes(sec) && !by.get(sec)?.length && asked.length === 0) {
      quiet.push(sec);
      continue;
    }
    if (!YOURS.includes(sec)) quietBlock();
    if (sec === 'encamino') {
      blocks.push(
        ...offBlocks('avisos', reports, app.now),
        ...offBlocks('sinagente', noWorker, app.now, o.connect),
        ...unverifiedBlocks(
          app.pending?.unverified ?? [],
          app.pending?.unverifiedMore ?? 0,
          app.now,
        ),
      );
    }
    const aged = (by.get(sec) ?? []).sort((a, b) => at(a) - at(b));
    // Your own steps follow the order you fixed on the Matrix, then the rest by age (P4-R3-11).
    const rows =
      sec === 'cerrados'
        ? aged.reverse().slice(0, CLOSED_SHOWN)
        : sec === 'propios'
          ? byPriority(aged)
          : aged;
    const gloss = GLOSS[sec];
    const triage = sec === 'revisiones' && !atasco && rows.length > 1;
    blocks.push({
      kind: 'sec',
      key: `sec:${sec}`,
      title: t(`toca.sec.${sec}` as PlainKey),
      // Cerrados shows the last twelve, and counts what is closed (s-real D-bcb4e2: it said 12 of 14).
      count: (sec === 'cerrados' ? aged.length : rows.length) + asked.length,
      ...(gloss ? { gloss: t(gloss) } : {}),
      ...(triage
        ? {
            action: (
              <button
                type="button"
                className="sact"
                data-leaf=""
                onClick={(e) => {
                  e.stopPropagation();
                  o.onTriage?.();
                }}
              >
                <Icon name="triage" />
                {t('toca.triage')}
              </button>
            ),
          }
        : {}),
    });
    if (!rows.length && asked.length === 0)
      blocks.push({
        kind: 'empty',
        key: `empty:${sec}`,
        content: t(`toca.empty.${sec}` as PlainKey),
      });
    if (phone && sec === 'encamino' && rows.length)
      blocks.push({
        kind: 'other',
        key: 'fold:encamino',
        className: 'p-foldb',
        content: <FoldLine rows={rows} ctx={ctx} o={phone} />,
      });
    const shown = phone && sec === 'encamino' && !phone.encamino ? [] : rows;
    // The questions that are no item stand with the others, oldest first among them.
    for (const entry of asked) {
      blocks.push({
        kind: 'row',
        key: rowKeyOf(entry),
        lane: 'you',
        look: 'yours',
        sec,
        content: (
          <OffRow
            entry={entry}
            now={app.now}
            aboutTitle={entry.about === undefined ? undefined : ctx.find?.(entry.about)?.title}
          />
        ),
      });
    }
    for (const it of shown) {
      blocks.push({
        kind: 'row',
        key: it.id,
        lane: laneOf(it.turn),
        // What you asked someone else for is no solid «yours» dot: it waits, with a dashed ring.
        look: sec === 'otros' ? 'waiting' : lookOf(it, app.now),
        sec,
        selected: app.route.item === it.id,
        content: (
          <TocaRow
            it={it}
            sec={sec}
            app={app}
            ctx={ctx}
            phone={!!phone}
            card={cards.get(it.id)?.card}
          />
        ),
      });
    }
  }
  quietBlock();
  return blocks;
}
