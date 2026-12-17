import { useEffect, useId, useMemo, useState } from 'react';
import { useApp } from '../../app/context.tsx';
import { isDone } from '../../bandeja.ts';
import { t } from '../../i18n/i18n.ts';
import { bandejaAsking } from '../../pending.ts';
import {
  clockWord,
  dateWord,
  dayWord,
  type Loaded,
  lastWord,
  placeOnLine,
  standingWords,
  type TopicHit,
  type TopicList,
  type TopicView,
} from '../../topics.ts';
import { Bandeja, type BandejaProps } from './Bandeja.tsx';

// Temas: the column beside the conversation (a tab before 1240 px). The topics the conversation was
// sorted into, in three groups: what waits for you, what is in progress, the others. Each says its
// name, where it stands (read from its items, never written), when it was talked about as a line of
// days, how many messages it holds and the date of the last. The search looks in names and in what
// was said, with the messages found under their topic. Everything counted or judged here is the
// server's reading (src/app/topics.ts).

// How many topics a group draws before «Mostrar N más»: a project can hold hundreds.
const GROUP_SHOWN = 40;

const GROUPS = ['waits', 'progress', 'other'] as const;

// The line of days a topic was talked about on, over the span of the whole conversation.
function Trace({ topic, from, to }: { topic: TopicView; from: string; to: string }) {
  const days = topic.days;
  const first = days[0];
  const last = days.at(-1);
  if (first === undefined || last === undefined) return null;
  const x = (day: string) => placeOnLine(day, from, to) * 100;
  const a = x(first.day);
  const b = x(last.day);
  const now = new Date(to).getTime();
  const label = t('topics.trace', {
    days: t('topics.days', { count: days.length }),
    from: dateWord(topic.firstAt, now),
    to: dateWord(topic.lastAt, now),
  });
  // Drawn in HTML over the span of the conversation, so a dot is round at any width.
  return (
    <span className="tm-trace" role="img" aria-label={label}>
      {b > a ? <i className="sp" style={{ left: `${a}%`, width: `${b - a}%` }} /> : null}
      {days.map(({ day, messages }, index) => (
        <i
          key={day}
          className={`d${index === days.length - 1 && topic.group === 'waits' ? ' on' : ''}`}
          style={{
            left: `${x(day)}%`,
            width: Math.min(12, 6 + messages),
            height: Math.min(12, 6 + messages),
          }}
        />
      ))}
    </span>
  );
}

// The words of the search, lit in what is shown.
function Lit({ text, words }: { text: string; words: string }) {
  const at = words === '' ? -1 : text.toLowerCase().indexOf(words.toLowerCase());
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + words.length)}</mark>
      {text.slice(at + words.length)}
    </>
  );
}

function Row({
  topic,
  current,
  words,
  now,
  span,
  hits,
  onOpen,
  onHit,
}: {
  topic: TopicView;
  current: boolean;
  words: string;
  now: number;
  span: { from: string; to: string };
  hits: readonly TopicHit[];
  onOpen: (topic: string) => void;
  onHit: (topic: string, message: number) => void;
}) {
  return (
    <li className="tm-item">
      <button
        type="button"
        className="tm-row"
        aria-current={current ? 'true' : undefined}
        onClick={() => onOpen(topic.id)}
      >
        <span className="tm-l1">
          <span className="tm-name">
            <Lit text={topic.name} words={words} />
          </span>
          <time className="tm-when" dateTime={topic.lastAt}>
            {lastWord(topic.lastAt, now)}
          </time>
        </span>
        <span className="tm-l2" data-key={topic.standing.key}>
          {standingWords(topic.standing)}
        </span>
        <span className="tm-l3">
          <Trace topic={topic} from={span.from} to={span.to} />
          <span className="tm-count">{t('topics.messages', { count: topic.messages })}</span>
        </span>
      </button>
      {hits.length > 0 ? (
        <ul className="tm-hits">
          {hits.map((hit) => (
            <li key={hit.message}>
              <button type="button" className="tm-hit" onClick={() => onHit(topic.id, hit.message)}>
                <span className="tm-when">
                  {dayWord(hit.at, now)}, {clockWord(hit.at)}
                </span>
                <span className="tm-said">
                  <Lit text={hit.said} words={words} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Group({
  group,
  topics,
  ...rest
}: {
  group: (typeof GROUPS)[number];
  topics: readonly TopicView[];
  current: string | undefined;
  words: string;
  now: number;
  span: { from: string; to: string };
  hits: ReadonlyMap<string, TopicHit[]>;
  onOpen: (topic: string) => void;
  onHit: (topic: string, message: number) => void;
}) {
  const [all, setAll] = useState(false);
  const heading = useId();
  if (topics.length === 0) return null;
  const shown = all ? topics : topics.slice(0, GROUP_SHOWN);
  return (
    <section className="tm-group" aria-labelledby={heading} data-group={group}>
      <h3 id={heading} className="tm-gh">
        {t(`topics.group.${group}`)}
        <small>{topics.length}</small>
      </h3>
      <ul className="tm-list">
        {shown.map((topic) => (
          <Row
            key={topic.id}
            topic={topic}
            current={rest.current === topic.id}
            words={rest.words}
            now={rest.now}
            span={rest.span}
            hits={rest.hits.get(topic.id) ?? []}
            onOpen={rest.onOpen}
            onHit={rest.onHit}
          />
        ))}
      </ul>
      {topics.length > shown.length ? (
        <button type="button" className="tm-more" onClick={() => setAll(true)}>
          {t('topics.showMore', { count: topics.length - shown.length })}
        </button>
      ) : null}
    </section>
  );
}

// Notes, one line over the list that opens in place with all it does: its notes, their questions,
// the way to jot the next. The number is the open notes; what asks you is pending's (the one rule
// every surface counts with).
function NotesLine({ bandeja, openAt }: { bandeja: BandejaProps; openAt: boolean }) {
  const app = useApp();
  const [open, setOpen] = useState(openAt);
  // A link to a note (a notice, Te espera) opens it.
  useEffect(() => {
    if (openAt) setOpen(true);
  }, [openAt]);
  const id = useId();
  const asking = bandejaAsking(app.pending);
  const count = (bandeja.entries ?? []).filter((entry) => !isDone(entry)).length;
  return (
    <div className="tm-notes" data-open={open || undefined}>
      <button
        type="button"
        className="tm-notesline"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="tm-nl">{t('topics.notes')}</span>
        <span className="tm-nn">{count}</span>
        {asking > 0 ? (
          <span className="tm-ask">{t('topics.notes.asks', { count: asking })}</span>
        ) : null}
        <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true">
          <path d="M2.5 4 5 6.5 7.5 4" />
        </svg>
      </button>
      <div id={id} className="tm-notesbody" hidden={!open}>
        {open ? <Bandeja {...bandeja} /> : null}
      </div>
    </div>
  );
}

// How long the line takes to leave before it is gone from the page.
const SORT_LEAVE_MS = 520;

// One quiet line over the list while the conversation that existed before topics is being sorted (the
// server's reading, `list.sorting`: src/app/sorting.ts; the page judges nothing). It comes and goes by
// itself with a gentle motion, keeps one element so a screen reader hears a change and not a repeat,
// and counts for nothing: no badge, number, notice or unread mark.
function SortingLine({ sorting }: { sorting: TopicList['sorting'] }) {
  const [held, setHeld] = useState(sorting);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (sorting !== null) {
      setHeld(sorting);
      const frame = requestAnimationFrame(() => setOpen(true));
      return () => cancelAnimationFrame(frame);
    }
    setOpen(false);
    const timer = setTimeout(() => setHeld(null), SORT_LEAVE_MS);
    return () => clearTimeout(timer);
  }, [sorting]);
  if (held === null) return null;
  return (
    <div className="tm-sort" data-open={open || undefined} data-state={held}>
      <div className="tm-sort-in">
        <p role="status">{t(`topics.sorting.${held}`)}</p>
      </div>
    </div>
  );
}

export function Temas({
  list,
  search,
  onSearch,
  current,
  onOpen,
  onHit,
  onLoose,
  onLooseAll,
  searching,
  bandeja,
  notesOpen,
}: {
  list: Loaded<TopicList>;
  search: string;
  onSearch: (search: string) => void;
  // The topic open in the conversation's place.
  current: string | undefined;
  onOpen: (topic: string) => void;
  // A message the search found: its topic opens at it.
  onHit: (topic: string, message: number) => void;
  // A turn with no topic the search found: it opens in the whole conversation.
  onLoose: (root: number) => void;
  // Lists all of them, not the first few.
  onLooseAll: () => void;
  // A search is on its way.
  searching: boolean;
  bandeja: BandejaProps;
  notesOpen: boolean;
}) {
  const app = useApp();
  const words = search.trim();
  const ready = list.status === 'ready' ? list.value : undefined;
  const hits = useMemo(() => {
    const byTopic = new Map<string, TopicHit[]>();
    for (const hit of ready?.hits ?? [])
      byTopic.set(hit.topic, [...(byTopic.get(hit.topic) ?? []), hit]);
    return byTopic;
  }, [ready]);
  // The span of the whole conversation the lines are drawn over: from its oldest topic to now.
  const span = useMemo(() => {
    const first = (ready?.topics ?? []).map(({ firstAt }) => firstAt).sort()[0];
    return { from: first ?? new Date(app.now).toISOString(), to: new Date(app.now).toISOString() };
  }, [ready, app.now]);
  const months = useMemo(() => {
    const out: { at: number; label: string }[] = [];
    const from = new Date(span.from);
    const to = new Date(span.to);
    const cursor = new Date(from.getFullYear(), from.getMonth() + 1, 1);
    while (cursor <= to && out.length < 24) {
      out.push({
        at: placeOnLine(cursor.toISOString(), span.from, span.to),
        label: new Intl.DateTimeFormat(document.documentElement.lang || 'es', { month: 'short' })
          .format(cursor)
          .replace(/\.$/, ''),
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return out;
  }, [span]);
  return (
    <div className="tm hb-out">
      <h2 className="hb-h">{t('topics.title')}</h2>
      <NotesLine bandeja={bandeja} openAt={notesOpen} />
      <label className="hb-search tm-search">
        <input
          type="search"
          value={search}
          placeholder={t('topics.search')}
          aria-label={t('topics.search')}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onSearch(event.target.value)}
        />
      </label>
      {words === '' && ready ? <SortingLine sorting={ready.sorting} /> : null}
      {words !== '' && searching ? (
        <p className="hb-none" role="status">
          {t('topics.searching')}
        </p>
      ) : null}
      {list.status === 'loading' ? (
        <p className="hb-none" role="status">
          {t('topics.loading')}
        </p>
      ) : list.status === 'failed' ? (
        <p className="hb-none action-error" role="alert">
          {t(words === '' ? 'topics.failed' : 'topics.search.failed')}
        </p>
      ) : ready && ready.topics.length === 0 && ready.loose.length === 0 ? (
        <p className="hb-none" role="status">
          {words !== ''
            ? t('topics.search.none', { search: words })
            : t(app.assistant ? 'topics.empty' : 'topics.empty.none')}
        </p>
      ) : ready ? (
        <nav className="tm-groups" aria-label={t('topics.list')}>
          {months.length > 1 && words === '' ? (
            <div className="tm-axis" aria-hidden="true">
              {months.map(({ at, label }) => (
                <span key={label + at} style={{ left: `${at * 100}%` }}>
                  {label}
                </span>
              ))}
            </div>
          ) : null}
          {GROUPS.map((group) => (
            <Group
              key={group}
              group={group}
              topics={ready.topics.filter((topic) => topic.group === group)}
              current={current}
              words={words}
              now={app.now}
              span={span}
              hits={hits}
              onOpen={onOpen}
              onHit={onHit}
            />
          ))}
          {ready.loose.length > 0 ? (
            <section className="tm-group" aria-labelledby="tm-loose" data-group="loose">
              <h3 id="tm-loose" className="tm-gh">
                {t('topics.group.loose')}
                <small>{ready.looseTotal}</small>
              </h3>
              <ul className="tm-list">
                {ready.loose.map((hit) => (
                  <li key={hit.message} className="tm-item">
                    <button
                      type="button"
                      className="tm-hit tm-loose"
                      onClick={() => onLoose(hit.root)}
                    >
                      <span className="tm-when">
                        {dayWord(hit.at, app.now)}, {clockWord(hit.at)}
                      </span>
                      <span className="tm-said">
                        <Lit text={hit.said} words={words} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {ready.looseTotal > ready.loose.length ? (
                <button type="button" className="tm-more" onClick={onLooseAll}>
                  {t('topics.looseMore', { count: ready.looseTotal - ready.loose.length })}
                </button>
              ) : null}
            </section>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
