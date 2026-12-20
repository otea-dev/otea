import { useState } from 'react';
import { postEscalationDismiss } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { waitingWords } from '../../assistant-waiting.ts';
import { Ticked } from '../../components/Ticked.tsx';
import { WorkerCopy } from '../../components/WorkerCopy.tsx';
import { type AssistantWaiting, splitQuestion } from '../../conversation.ts';
import { waitedText } from '../../derive/when.ts';
import { momentLabel } from '../../format.ts';
import { language, t } from '../../i18n/i18n.ts';
import { Icon } from '../../kit/Icon.tsx';
import { toast } from '../../kit/index.ts';
import {
  cardsIn,
  counted,
  type Pending,
  type PendingEntry,
  type PendingKind,
  type QueueBlock,
} from '../../pending.ts';
import { AwayCopy, AwayHow } from './Away.tsx';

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
  key: 'q' | 'e' | 'r' | 's' | 'x' | 'w';
}[] = [
  { kinds: ['question', 'note', 'assistant'], key: 'q' },
  { kinds: ['escalation'], key: 'e' },
  { kinds: ['review'], key: 'r' },
  { kinds: ['step'], key: 's' },
  { kinds: ['stuck'], key: 'x' },
  { kinds: ['worker'], key: 'w' },
];

// What the conversation answers by itself: the questions. The rest is only here (and on Te toca).
const ANSWERED_BELOW: readonly PendingKind[] = ['question', 'note', 'assistant'];

export const opensByDefault = (entries: readonly PendingEntry[]): boolean =>
  entries.some(({ kind }) => !ANSWERED_BELOW.includes(kind));

// «1 pregunta · 2 revisiones»: what waits, by kind.
export function summaryOf(entries: readonly PendingEntry[]): string {
  return GROUPS.flatMap(({ kinds, key }) => {
    const count = entries.filter((entry) => kinds.includes(entry.kind)).length;
    return count === 0 ? [] : [t(`hablar.te.sum.${key}`, { count })];
  }).join(' · ');
}

const list = (ids: readonly string[]): string =>
  new Intl.ListFormat(language(), { style: 'long', type: 'conjunction' }).format(ids);

// A review that holds the rest of a board's queue: said once, with what waits behind it.
export function blockText(block: QueueBlock): string {
  const key =
    block.why === 'link'
      ? 'hablar.te.linked'
      : block.why === 'files'
        ? 'hablar.te.files'
        : 'hablar.te.block';
  return t(key, {
    count: block.waiting.length,
    first: block.first,
    what: t(`hablar.te.what.${block.waitsFor}`),
    waiting: list(block.waiting),
  });
}

// The assistant is away: since when (null: unknown), how many messages wait for it, and its name
// (what brings it back is named by it).
export type AwayState = {
  since: string | null | undefined;
  waiting: AssistantWaiting;
  name: string | undefined;
};

export type TeEsperaProps = {
  pending: Pending | undefined;
  // Goes to where the thing is dealt with.
  onJump: (entry: PendingEntry) => void;
  // With the assistant away, the line says so and holds what waits under it: one line, not two.
  away?: AwayState | undefined;
  // In the panel beside another view the conversation keeps the height: the strip is one line until
  // its head is tapped.
  compact?: boolean;
  // A phone's page of up to 960 px (room.css): the rows come out over the thread, so the strip is
  // never open of itself.
  shortPage?: boolean;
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
  // The assistant listens: it launches the workers, so the row does not ask for a paste first.
  assistantListens = false,
): string {
  if (entry.kind === 'worker') {
    return t(assistantListens ? 'hablar.te.worker.assistant' : 'hablar.te.worker', {
      count: entry.items?.length ?? 1,
      board: entry.title,
    });
  }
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
  const listens = app.assistant?.state === 'listening';
  const [all, setAll] = useState(false);
  const { entries, blocks } = pending;
  const shown = all ? entries : entries.slice(0, SHOWN_ROWS);
  return (
    <ul className="hb-te-list">
      {blocks.map((block) => (
        <li key={`block:${block.first}`} className="hb-te-block">
          {blockText(block)}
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
              entry.signal === undefined && !(entry.kind === 'worker' && workerCopy)
                ? undefined
                : ''
            }
          >
            <button
              type="button"
              className="hb-te-row"
              data-kind={entry.kind}
              onClick={() => onJump(card ?? entry)}
            >
              <span className="hb-te-ref">
                {entry.kind === 'assistant'
                  ? (entry.about ?? '')
                  : entry.kind === 'worker'
                    ? ''
                    : entry.ref}
              </span>
              <span className="hb-te-t">
                <Ticked text={rowText(entry, entries, listens)} />
              </span>
              <span className="hb-te-k">
                {t(
                  entry.kind === 'worker' && listens
                    ? 'hablar.te.k.workerAssistant'
                    : `hablar.te.k.${entry.kind}`,
                  { agent: entry.by ?? '' },
                )}
                {card?.card ? ` · ${t(`toca.card.${card.card}` as 'toca.card.drop')}` : ''}
              </span>
              <time className="hb-te-age" dateTime={entry.since ?? undefined}>
                {waitedText(entry.since, app.now)}
              </time>
            </button>
            {entry.kind === 'worker' && workerCopy ? <WorkerCopy board={entry.ref} /> : null}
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
}: TeEsperaProps) {
  const app = useApp();
  const pending = once(read);
  const cards = cardsIn(read?.entries ?? []);
  const short = app.short;
  // What the person chose by tapping the head; until then it opens as the content asks.
  const [chosen, setChosen] = useState<boolean | undefined>();
  if (away) return <AwayStrip away={away} pending={pending} onJump={onJump} cards={cards} />;
  if (!waits(pending)) return null;
  const { entries, blocks } = pending;
  // A short screen (a phone on its side) is never roomy: the conversation keeps the height.
  // A phone's page of up to 960 px (room.css) never opens it by itself either: its rows come out over
  // the thread, and a thread that loads under an open list is a page that starts covered.
  const roomy =
    !short &&
    !compact &&
    !(app.phone && shortPage) &&
    (!app.phone || entries.length + blocks.length <= PHONE_ROWS);
  const open = chosen ?? (opensByDefault(entries) && roomy);
  return (
    <section className="hb-te" data-enter="fade" aria-label={t('hablar.te.title')}>
      <button
        type="button"
        className="hb-te-head"
        aria-expanded={open}
        onClick={() => setChosen(!open)}
      >
        {/* On a short phone page, with no room for the words, the pill is this mark (the bottom bar's
            own for Te toca) and the count: hablar.css / room.css */}
        <span className="hb-te-ic" aria-hidden="true">
          <Icon name="toca" />
        </span>
        <span className="hb-te-n">{pending.count}</span>
        <span className="hb-te-title">{t('hablar.te.title')}</span>
        <span className="hb-te-sum">{summaryOf(entries)}</span>
        <Icon name="chevron" />
      </button>
      {open ? <TeRows pending={pending} onJump={onJump} cards={cards} /> : null}
    </section>
  );
}

// The assistant is away: that and «Te espera» are one quiet line over the lanes, so the
// conversation keeps the pane (field study 4: a card for the assistant, a card for what waits and a
// sliver of chat). The line is a dot, one sentence, «Copiar» (the text that brings it back) and the
// count of what waits for you; a tap opens where it restarts and what waits, one line each.
function AwayStrip({
  away,
  pending,
  onJump,
  cards,
}: {
  away: AwayState;
  pending: Pending | undefined;
  onJump: (entry: PendingEntry) => void;
  cards: ReadonlyMap<string, PendingEntry>;
}) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const here = waits(pending) ? pending : undefined;
  const sentence =
    away.waiting.count > 0
      ? t('hablar.away.short', { what: waitingWords(away.waiting) })
      : t('hablar.away.shortNone');
  // Since when and that the messages are kept: under the line, which is short on purpose.
  const since = away.since
    ? t('hablar.away', { since: momentLabel(away.since, app.now) })
    : t('hablar.awayUnknown');
  return (
    <section className="hb-away" data-enter="fade" data-open={open || undefined}>
      <div className="hb-away-head">
        <button
          type="button"
          className="hb-away-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <i aria-hidden="true" />
          <span className="hb-away-line">
            <span className="hb-away-full">{sentence}</span>
            {/* the narrowest phones: the sentence without the count, which fits one line */}
            <span className="hb-away-brief" aria-hidden="true">
              {t('hablar.away.shortNone')}
            </span>
          </span>
          {here ? (
            <span className="hb-te-n" data-tip={t('hablar.te.title')}>
              <span className="visually-hidden">{t('hablar.te.title')} </span>
              {here.count}
            </span>
          ) : null}
          <Icon name="chevron" />
        </button>
        {away.name ? <AwayCopy name={away.name} /> : null}
      </div>
      {open ? (
        <div className="hb-away-body">
          <p className="hb-away-since">{since}</p>
          {away.name ? <AwayHow name={away.name} /> : null}
          {here ? (
            <div className="hb-away-te">
              <p className="hb-away-sub">
                <b>{t('hablar.te.title')}</b>
                <span>{summaryOf(here.entries)}</span>
              </p>
              <TeRows pending={here} onJump={onJump} workerCopy={false} cards={cards} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
