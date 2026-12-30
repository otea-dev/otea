import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { postEscalationDismiss } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { calledBy } from '../../assistant/called.ts';
import { askedParts, closedNote } from '../../components/Asked.tsx';
import { Ticked } from '../../components/Ticked.tsx';
import { WorkerBoards } from '../../components/WorkerBoards.tsx';
import { WorkerCopy } from '../../components/WorkerCopy.tsx';
import { splitQuestion } from '../../conversation.ts';
import { waitedText } from '../../derive/when.ts';
import { language, t, tx } from '../../i18n/i18n.ts';
import { Icon } from '../../kit/Icon.tsx';
import { toast } from '../../kit/index.ts';
import { assistantStarts, type Starter, whoStarts } from '../../listening.ts';
import {
  cardsIn,
  counted,
  type Pending,
  type PendingEntry,
  type PendingKind,
  type QueueBlock,
  type QueueLine,
  queueLines,
} from '../../pending.ts';
import { hashOf } from '../../selection.ts';
import type { AwayState } from './Away.tsx';
import type { TopLayer } from './top-layer.ts';

// «Te espera»: everything that waits for you, pinned over the conversation, computed by Otea
// (GET /api/pending) and never by what the assistant remembers to say. It is an index, never a
// form: each row is one line that jumps to where the thing is dealt with (a question at the foot of
// the conversation, an item's page, a turn). A question that sat far up the thread and a review that
// waited an hour and a half unmentioned are here from the moment they are yours.
//
// Open when it holds something the conversation cannot answer (a review, a step of yours, a stuck
// item, a notice from an agent); closed to one line when it only holds questions, which the
// conversation's foot already shows with their buttons.

const GROUPS: readonly {
  kinds: readonly PendingKind[];
  key: 'q' | 'e' | 'p' | 'r' | 's' | 'x' | 'w';
}[] = [
  { kinds: ['permission', 'question', 'note', 'assistant'], key: 'q' },
  { kinds: ['escalation'], key: 'e' },
  { kinds: ['proposal'], key: 'p' },
  { kinds: ['review'], key: 'r' },
  { kinds: ['step'], key: 's' },
  { kinds: ['stuck'], key: 'x' },
  { kinds: ['worker'], key: 'w' },
];

// What the conversation answers by itself: the questions. The rest is only here (and on Te toca).
const ANSWERED_BELOW: readonly PendingKind[] = ['permission', 'question', 'note', 'assistant'];

export const opensByDefault = (entries: readonly PendingEntry[]): boolean =>
  entries.some(({ kind }) => !ANSWERED_BELOW.includes(kind));

// «1 pregunta · 2 revisiones»: what waits, by kind.
export function summaryOf(entries: readonly PendingEntry[]): string {
  return GROUPS.flatMap(({ kinds, key }) => {
    const mine = entries.filter((entry) => kinds.includes(entry.kind));
    if (mine.length === 0) return [];
    // Several boards are one of the things counted: no number here that would not add up.
    if (key === 'w' && mine.some((entry) => entry.boards)) return [t('hablar.te.sum.boards')];
    return [t(`hablar.te.sum.${key}`, { count: mine.length })];
  }).join(' · ');
}

const list = (ids: readonly string[]): string =>
  new Intl.ListFormat(language(), { style: 'long', type: 'conjunction' }).format(ids);

// A review that holds the rest of a board's queue: said once, with what waits behind it. (What an item
// is linked as blocked by is said by `HeldLine`, one line for the item, not one for each blocker.)
export function blockText(block: QueueBlock): string {
  const key = block.why === 'files' ? 'hablar.te.files' : 'hablar.te.block';
  return t(key, {
    count: block.waiting.length,
    first: block.first,
    what: t(`hablar.te.what.${block.waitsFor}`),
    waiting: list(block.waiting),
  });
}

// How many of what holds an item are named on its line, each linked; the rest are counted.
const HELD_SHOWN = 3;

// What holds a board's queue, as one line for each thing that waits (core/pending.ts `queueLines`):
// «PRU-1 espera a que revises 6 ítems: PRU-2, PRU-3, PRU-4 y 3 más», every id a link to its item. It
// names reviews the person already has among their entries, so it adds no decision of its own.
export function QueueLineText({ line }: { line: QueueLine }): ReactNode {
  if (line.kind === 'queue') return blockText(line.block);
  const link = (id: string) => (
    <a className="hb-te-id" href={hashOf({ view: 'toca', item: id })}>
      {id}
    </a>
  );
  const ids = line.by.map(({ first }) => first);
  const kinds = new Set(line.by.map(({ waitsFor }) => waitsFor));
  const kind = kinds.size === 1 ? [...kinds][0] : 'mixed';
  const shown = ids.slice(0, HELD_SHOWN);
  const more = ids.length - shown.length;
  const list = (
    <>
      {shown.map((id, at) => (
        <Fragment key={id}>
          {at > 0 ? ', ' : ''}
          {link(id)}
        </Fragment>
      ))}
      {more > 0 ? ` ${t('hablar.te.held.more', { count: more })}` : null}
    </>
  );
  return tx(`hablar.te.held.${kind ?? 'mixed'}` as 'hablar.te.held.mixed', {
    item: link(line.item),
    list,
    count: ids.length,
  });
}

export type TeEsperaProps = {
  pending: Pending | undefined;
  // Goes to where the thing is dealt with.
  onJump: (entry: PendingEntry) => void;
  // The assistant is away: its own line stands beside this one (Away.tsx), and a worker's text is not
  // offered here, since the assistant's is the one to copy: it starts the workers again.
  away?: AwayState | undefined;
  // In the panel beside another view the conversation keeps the height: the strip is one line until
  // its head is tapped.
  compact?: boolean;
  // A phone's page of up to 960 px (room.css): the rows come out over the thread, so the strip is
  // never open of itself.
  shortPage?: boolean;
  // A note stands over the thread: one thing at a time takes the conversation's height, so the strip
  // is one line until its head is tapped (its count and what waits stay in sight).
  noted?: boolean;
  // What is open over the conversation's head (top-layer.ts): while it is the connection's steps the
  // list is shut, and opening the list makes it the layer, which shuts the steps.
  layer?: TopLayer;
  onLayer?: (layer: TopLayer) => void;
};

// How many rows show before «Ver todas»: a long list never takes the room of the conversation
// (field study 4: eight reviews were half of the desk and 40% of the phone). On the phone the strip
// is one line beyond PHONE_ROWS rows, until the head is tapped.
export const SHOWN_ROWS = 3;
export const PHONE_ROWS = 2;

// What a row says: a question by the question itself, the rest by its text or its title. `among`:
// the rows beside it; a question worded exactly like another's says which item it is about, so two
// «¿qué hago?» are told apart by more than their number (D-92bdef).
export function rowText(
  entry: PendingEntry,
  among: readonly PendingEntry[] = [],
  // Who starts the workers (listening.ts `whoStarts`): with the assistant to start them, the row does
  // not ask for a paste.
  starter: Starter = 'you',
): string {
  if (entry.kind === 'worker') {
    if (entry.boards)
      return t(starter === 'you' ? 'hablar.te.boards' : `hablar.te.boards.${starter}`, {
        count: entry.boards.length,
      });
    return t(starter === 'you' ? 'hablar.te.worker' : `hablar.te.worker.${starter}`, {
      count: entry.items?.length ?? 1,
      board: entry.title,
    });
  }
  // The command stays in Your turn and in the conversation: this is an index.
  if (entry.kind === 'permission') return t('live.asks.mine');
  if (entry.kind === 'proposal')
    return entry.ref.startsWith('checks:')
      ? t('checks.proposal.text', { who: entry.by ?? 'Otea', commands: entry.text ?? '' })
      : t('paperwork.proposal.title');
  // Its two sources, the quiet part, tell one clash from another.
  if (entry.clash) return askedParts(entry, entry.title).lead;
  if (entry.text !== undefined && ANSWERED_BELOW.includes(entry.kind)) {
    const { lead } = splitQuestion(entry.text);
    const alike = among.some(
      (other) =>
        other !== entry &&
        other.text !== undefined &&
        ANSWERED_BELOW.includes(other.kind) &&
        splitQuestion(other.text).lead === lead,
    );
    return alike && entry.title ? `${lead} · ${entry.title}` : lead;
  }
  return entry.text ?? entry.title;
}

// The item a row is about, in its first column. An entry that is about none (a board with no worker, a
// permission, an offer of Otea's) leaves it empty: its ref is Otea's own key, never a word for the person.
function refOf(entry: PendingEntry): string {
  if (entry.kind === 'assistant') return entry.about ?? '';
  return ['worker', 'permission', 'proposal'].includes(entry.kind) ? '' : entry.ref;
}

// What waits, one line each: the blocks first, then the first rows, the rest behind «Ver todas».
// `workerCopy` off: a worker's text is not offered (the assistant is away, and its own text is the
// one to copy: it starts the workers again).
function TeRows({
  pending,
  onJump,
  workerCopy = true,
  cards,
}: {
  pending: Pending;
  onJump: (entry: PendingEntry) => void;
  workerCopy?: boolean;
  // The cards of the assistant over the conversation that act on an item listed here, by the item:
  // the row says so and leads to the card, where it is answered (D-5727d7).
  cards: ReadonlyMap<string, PendingEntry>;
}) {
  const app = useApp();
  const starter = whoStarts(app);
  // Where the assistant starts them there is nothing to paste, so nothing to copy.
  const offersCopy = workerCopy && !assistantStarts(starter);
  const [all, setAll] = useState(false);
  const { entries, blocks } = pending;
  const shown = all ? entries : entries.slice(0, SHOWN_ROWS);
  return (
    <ul className="hb-te-list">
      {queueLines(blocks).map((line) => (
        <li
          key={
            line.kind === 'held'
              ? `held:${line.item}`
              : `block:${line.block.first}:${line.block.why ?? ''}`
          }
          className="hb-te-block"
        >
          <QueueLineText line={line} />
        </li>
      ))}
      {shown.map((entry) => {
        const card = ANSWERED_BELOW.includes(entry.kind) ? undefined : cards.get(entry.ref);
        return (
          <li
            key={`${entry.kind}:${entry.ref}:${entry.signal ?? ''}`}
            // A row with a button at its end (set a notice aside, copy the worker text) keeps it on
            // the row's own line.
            data-dismissable={
              entry.signal === undefined &&
              !(entry.kind === 'worker' && offersCopy && !entry.boards)
                ? undefined
                : ''
            }
          >
            <button
              type="button"
              className="hb-te-row"
              data-kind={entry.kind}
              data-boards={entry.boards ? '' : undefined}
              onClick={() => onJump(card ?? entry)}
            >
              <span className="hb-te-ref">{refOf(entry)}</span>
              <span className="hb-te-t">
                <Ticked text={rowText(entry, entries, starter)} />
                {entry.kind === 'assistant' && askedParts(entry, '').rest !== '' ? (
                  <span className={entry.clash ? 'ask-ctx ask-clash' : 'ask-ctx'}>
                    {' '}
                    <Ticked text={askedParts(entry, '').rest} />
                  </span>
                ) : null}
              </span>
              <time className="hb-te-age" dateTime={entry.since ?? undefined}>
                {waitedText(entry.since, app.now)}
              </time>
              <span className="hb-te-k">
                {t(
                  entry.kind === 'worker' && assistantStarts(starter)
                    ? starter === 'full'
                      ? 'hablar.te.k.workerFull'
                      : starter === 'asks'
                        ? 'hablar.te.k.workerAsks'
                        : 'hablar.te.k.workerAssistant'
                    : `hablar.te.k.${entry.kind}`,
                  { agent: entry.by === undefined ? '' : calledBy(entry.by, app) },
                )}
                {card?.card ? ` · ${t(`toca.card.${card.card}` as 'toca.card.drop')}` : ''}
                {closedNote(entry) ? ` · ${closedNote(entry)}` : ''}
              </span>
            </button>
            {entry.boards ? (
              <WorkerBoards boards={entry.boards} copy={offersCopy} />
            ) : entry.kind === 'worker' && offersCopy ? (
              <WorkerCopy board={entry.ref} />
            ) : null}
            {entry.kind === 'escalation' && entry.signal !== undefined ? (
              <button
                type="button"
                className="hb-te-dismiss"
                disabled={!app.session.canWrite}
                onClick={() => {
                  postEscalationDismiss(entry.signal ?? 0).catch((error: unknown) =>
                    toast({
                      msg: error instanceof Error ? error.message : String(error),
                      fail: 'dismiss',
                    }),
                  );
                }}
              >
                {t('hablar.te.dismiss')}
              </button>
            ) : null}
          </li>
        );
      })}
      {entries.length > SHOWN_ROWS ? (
        <li className="hb-te-foot">
          <button type="button" className="hb-te-more" onClick={() => setAll(!all)}>
            {all ? t('hablar.te.fewer') : t('hablar.te.all', { count: entries.length })}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

const waits = (pending: Pending | undefined): pending is Pending =>
  pending !== undefined && (pending.count > 0 || pending.blocks.length > 0);

// What waits, each decision once: a card of the assistant that acts on an item that waits for them
// is that item's decision (core/waiting.ts), so «Te espera» counts and lists what Te toca counts.
function once(pending: Pending | undefined): Pending | undefined {
  return pending && { ...pending, entries: counted(pending.entries) };
}

export function TeEspera({
  pending: read,
  onJump,
  away,
  compact = false,
  shortPage = false,
  noted = false,
  layer = null,
  onLayer,
}: TeEsperaProps) {
  const app = useApp();
  const pending = once(read);
  const cards = cardsIn(read?.entries ?? []);
  const short = app.short;
  // What the person chose by tapping the head; until then it opens as the content asks.
  const [chosen, setChosen] = useState<boolean | undefined>();
  // The steps took the head: the list is shut, and stays shut when they close (it does not come back
  // over the conversation by itself).
  useEffect(() => {
    if (layer === 'connect') setChosen(false);
  }, [layer]);
  if (!waits(pending)) return null;
  const { entries, blocks } = pending;
  // A short screen (a phone on its side) is never roomy: the conversation keeps the height.
  // A phone's page of up to 960 px (room.css) never opens it by itself either: its rows come out over
  // the thread, and a thread that loads under an open list is a page that starts covered.
  const roomy =
    !short &&
    !compact &&
    !noted &&
    !(app.phone && shortPage) &&
    (!app.phone || entries.length + blocks.length <= PHONE_ROWS);
  // The connection's steps, while they are open, are the one thing open over the head.
  const open = layer !== 'connect' && (chosen ?? (opensByDefault(entries) && roomy));
  return (
    <section className="hb-te" data-enter="fade" aria-label={t('hablar.te.title')}>
      <button
        type="button"
        className="hb-te-head"
        aria-expanded={open}
        onClick={() => {
          setChosen(!open);
          // opening makes this the layer (the steps shut); closing frees it
          if (!open) onLayer?.('te');
          else if (layer === 'te') onLayer?.(null);
        }}
      >
        <span className="hb-te-n">{pending.count}</span>
        <span className="hb-te-title">{t('hablar.te.title')}</span>
        {/* Where the whole title does not fit, the count still says what it counts. */}
        <span className="hb-te-short" aria-hidden="true">
          {t('phone.toca')}
        </span>
        <span className="hb-te-sum">{summaryOf(entries)}</span>
        <Icon name="chevron" />
      </button>
      {open ? <TeRows pending={pending} onJump={onJump} workerCopy={!away} cards={cards} /> : null}
    </section>
  );
}
