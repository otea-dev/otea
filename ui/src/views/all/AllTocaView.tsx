import {
  Fragment,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { AskedEntry, ProjectStarting } from '../../../../src/server/projects.ts';
import { fetchProjects, postAnswer, postUnanswer, reopenDropped } from '../../api.ts';
import { type App, useApp } from '../../app/context.tsx';
import { calledBy } from '../../assistant/called.ts';
import { projectPage } from '../../base.ts';
import { AskedText, closedNote } from '../../components/Asked.tsx';
import { Ticked } from '../../components/Ticked.tsx';
import type { TocaSection } from '../../derive/toca.ts';
import { agoText, waitedText } from '../../derive/when.ts';
import { useBeat, useThrottled } from '../../hooks.ts';
import { listOf, type PlainKey, t } from '../../i18n/i18n.ts';
import { Icon } from '../../kit/Icon.tsx';
import { Seg } from '../../kit/Seg.tsx';
import { laneOf } from '../../lanes/geometry.ts';
import { LaneHead } from '../../lanes/LaneHead.tsx';
import { type LaneBlock, LaneList } from '../../lanes/LaneList.tsx';
import { lookOf } from '../../lanes/looks.ts';
import { shownAssistant, whoStarts } from '../../listening.ts';
import { entryHash } from '../../pending.ts';
import { placeOf, unreadLine, whereOf } from '../../projects.ts';
import { hashFor, hashOf } from '../../selection.ts';
import type { ProjectOverview, WaitingItem } from '../../types.ts';
import { AskBody } from '../hablar/Branch.tsx';
import { rowText } from '../hablar/TeEspera.tsx';
import { callSub, dayLine, OffRow, type RowCall, TocaRow, WorkerAct } from '../toca/blocks.tsx';
import {
  ALL_SECTIONS,
  type AllRow,
  type AllSection,
  contextOf,
  inSection,
  listed,
  type ProjectTurn,
  quietNames,
  totalWaiting,
  turnOf,
} from './model.ts';
import { type AllMode, keepPrefs, leaveFor, readPrefs, takePlace } from './prefs.ts';
import { ScopeSwitch } from './ScopeSwitch.tsx';

// «Te toca», every project's (#/projects): what waits for you in every project on this
// computer, with the words, sections and number of each project's own Te toca. A question is
// answered in its row, in its project; anything else opens where it is, with a way back here.

// How often the other projects are read again while you look: nothing tells this page of them, and
// time alone changes what waits (a lease that ran out, a board nobody works).
const READ_MS = 5_000;

// The words a folded project says of each section it holds.
const SUMMED = {
  preguntas: 'all.sum.preguntas',
  atasco: 'all.sum.atasco',
  revisiones: 'all.sum.revisiones',
  propios: 'all.sum.propios',
  avisos: 'all.sum.avisos',
  sinagente: 'all.sum.sinagente',
} as const satisfies Record<AllSection, string>;

export function summaryOf(turn: ProjectTurn, now: number): string {
  const parts = turn.sections.map(({ section, rows }) =>
    t(SUMMED[section] as 'all.sum.preguntas', { count: rows.length }),
  );
  if (turn.oldest !== null) parts.push(t('all.sum.oldest', { ago: agoText(turn.oldest, now) }));
  return parts.join(' · ');
}

// The row opens its item; what is tapped or typed in its answer stays there.
const keep = (event: SyntheticEvent) => event.stopPropagation();

function AnswerInRow({ project, item }: { project: ProjectOverview; item: WaitingItem }) {
  const app = useApp();
  const asks = item.asks;
  if (!asks) return null;
  const other = project.current ? undefined : project.id;
  const reread = () => app.reloadProjects();
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the row from opening
    <div className="all-ask" onClick={keep} onKeyDown={keep}>
      <AskBody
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
        bare
        {...(other ? { elsewhere: { id: other, name: project.name } } : {})}
        retract={() => postUnanswer(item.id, other).then(reread)}
        reverts={() => () => reopenDropped(item.id, other).then(reread)}
        send={async (given) => {
          const answer = { ...given, question: asks.question };
          if (other) await postAnswer(item.id, answer, other);
          else await app.answer(item.id, answer);
          reread();
        }}
      />
    </div>
  );
}

const tagOf = (name: string): ReactNode => (
  <span className="mpt" data-project="" data-tip={name}>
    <span className="sep">·</span>
    <span className="pid">{name}</span>
  </span>
);

// What waits in another project that is no item: the words Te toca says it with. It is answered in
// its project.
function AwayEntry({
  entry,
  now,
  tag,
  starting,
}: {
  entry: AskedEntry;
  now: number;
  tag?: ReactNode;
  // That project's facts of who starts its workers (with a board with none).
  starting?: ProjectStarting | undefined;
}) {
  const app = useApp();
  // Judged as that project's own Te toca judges it (listening.ts `whoStarts`).
  const starter = starting
    ? whoStarts({
        // What this page knows of the computer being reached; the rest is that project's.
        ...app,
        assistant: shownAssistant(starting.assistant, starting.link),
        assistantLink: starting.link,
        agentsLimit: starting.agents,
      })
    : 'you';
  const report = entry.kind === 'escalation';
  const worker = entry.kind === 'worker';
  const assistant = entry.kind === 'assistant';
  const permit = entry.kind === 'permission';
  const proposal = entry.kind === 'proposal';
  const checks = proposal && entry.ref.startsWith('checks:');
  const boards = entry.boards?.map(({ board }) => board);
  const title = boards
    ? t('hablar.te.boards.elsewhere', { count: boards.length, names: listOf(boards) })
    : permit
      ? t('live.asks.mine')
      : checks
        ? t('checks.proposal.text', { who: entry.by ?? 'Otea', commands: entry.text ?? '' })
        : proposal
          ? t('paperwork.proposal.title')
          : worker
            ? // Its `text` is the line an agent reads in `otea pending`, never the person's.
              rowText(entry, [], starter)
            : (entry.text ?? entry.title);
  const kind: PlainKey = report
    ? 'toca.off.report'
    : worker
      ? 'toca.off.worker'
      : entry.kind === 'note'
        ? 'toca.off.bandeja'
        : checks
          ? 'checks.proposal.kind'
          : proposal
            ? 'paperwork.proposal.kind'
            : 'toca.off.asked';
  const call: RowCall = {
    act: t(report ? 'toca.act.report' : 'toca.act.preguntas'),
    sub:
      entry.by && !proposal
        ? {
            key: (report ? 'toca.sub.reports' : 'toca.sub.asks') as 'toca.sub.asks',
            agent: calledBy(entry.by, app),
          }
        : { key: 'toca.sub.yourTurn' },
  };
  return (
    <>
      <div className="main-c">
        {/* A board with no agent says a whole sentence, as its row in that project does. */}
        <div className={worker ? 't wk' : 't'} data-leaf="" data-title="">
          <span className="tt">
            {assistant ? (
              <AskedText text={title} clash={entry.clash} />
            ) : worker ? (
              <Ticked text={title} />
            ) : (
              title
            )}
          </span>
        </div>
        <div className="m" data-leaf="">
          {/* A request for permission is said, never shown: its command stays in its project. */}
          {permit || proposal || boards ? null : (
            <span className="id">
              {assistant ? (entry.about ?? t('toca.off.assistant')) : entry.ref}
            </span>
          )}
          {tag}
          {/* Named by its item, as the project's own Te toca names it. */}
          {assistant && entry.aboutTitle !== undefined ? (
            <span className="bd">
              <span className="bds">› {entry.aboutTitle}</span>
            </span>
          ) : null}
          {permit ? null : (
            <span className="mpt">
              <span className="sep">·</span>
              <span>
                {t(kind)}
                {report ? ` › ${entry.title}` : ''}
              </span>
            </span>
          )}
          {assistant && closedNote(entry) ? (
            <span className="mpt ask-closed">
              <span className="sep">·</span>
              <span>{closedNote(entry)}</span>
            </span>
          ) : null}
        </div>
      </div>
      {worker ? (
        <WorkerAct starter={starter} />
      ) : (
        <div className="a" data-leaf="">
          {call.act}
          <small>{callSub(call)}</small>
        </div>
      )}
      <div className="age" data-leaf="">
        {waitedText(entry.since, now)}
      </div>
    </>
  );
}

function rowBlock(app: App, row: AllRow, secKey: string, tagged: boolean): LaneBlock {
  const { project, item, entry, section } = row;
  const tag = tagged ? tagOf(project.name) : undefined;
  if (entry) {
    return {
      kind: 'row',
      key: row.key,
      lane: 'you',
      look: 'yours',
      sec: secKey,
      // It opens no item beside this list: J and K pass it by.
      className: 'away',
      content: project.current ? (
        <OffRow entry={entry} now={app.now} aboutTitle={entry.aboutTitle} tag={tag} />
      ) : (
        <AwayEntry entry={entry} now={app.now} tag={tag} starting={project.starting} />
      ),
    };
  }
  const ctx = contextOf(project, app.now);
  const sec = section as TocaSection;
  return {
    kind: 'row',
    key: row.key,
    lane: laneOf(item.turn),
    look: lookOf(item, app.now),
    sec: secKey,
    ...(project.current ? {} : { className: 'away' }),
    selected: project.current && app.route.item === item.id,
    content: (
      <TocaRow
        it={item}
        sec={sec}
        app={{
          all: project.waiting,
          now: app.now,
          feed: [...ctx.feed],
          collectionOf: () => undefined,
          route: app.route,
          agents: null,
          ...(project.current ? { assistant: app.assistant } : {}),
        }}
        ctx={ctx}
        phone={app.phone}
        card={item.card}
        sid={row.key}
        away={!project.current}
        {...(tag ? { tag } : {})}
        {...(section === 'preguntas'
          ? { below: <AnswerInRow project={project} item={item} /> }
          : {})}
      />
    ),
  };
}

const unreadBlock = (project: ProjectOverview): LaneBlock => ({
  kind: 'empty',
  key: `unread:${project.id}`,
  content: unreadLine(project),
});

// One section per project, each foldable.
function byProject(
  app: App,
  turns: readonly ProjectTurn[],
  isOpen: (id: string) => boolean,
  toggle: (id: string) => void,
): LaneBlock[] {
  return turns.flatMap((turn): LaneBlock[] => {
    const { project, count } = turn;
    const unread = project.unavailable !== undefined;
    const open = !unread && isOpen(project.id);
    const where = whereOf(project);
    const head: LaneBlock = {
      kind: 'other',
      key: `h:${project.id}`,
      className: 'all-ph',
      content: (
        <>
          <h2 data-leaf="">
            {unread ? (
              project.name
            ) : (
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggle(project.id)}
                data-project={project.id}
              >
                <Icon name="chevron" />
                <span>{project.name}</span>
              </button>
            )}
          </h2>
          {unread ? null : (
            <span className="ct" data-leaf="">
              {count}
            </span>
          )}
          {open ? (
            where ? (
              <span className="gloss" data-leaf="" data-tip={where}>
                {placeOf(where)}
              </span>
            ) : null
          ) : (
            <span className="sum" data-leaf="">
              {unread ? '' : summaryOf(turn, app.now)}
            </span>
          )}
          <i className="rl" data-leaf="" />
        </>
      ),
    };
    if (unread) return [head, unreadBlock(project)];
    if (!open) return [head];
    if (count === 0)
      return [head, { kind: 'empty', key: `empty:${project.id}`, content: t('all.here') }];
    return [
      head,
      ...turn.sections.flatMap(({ section, rows }): LaneBlock[] => {
        const key = `s:${project.id}:${section}`;
        return [
          {
            kind: 'sec',
            key,
            sub: true,
            title: t(`toca.sec.${section}` as PlainKey),
            count: rows.length,
          },
          ...rows.map((row) => rowBlock(app, row, key, false)),
        ];
      }),
    ];
  });
}

// One list, in the same order of sections, each row with its project.
function together(app: App, turns: readonly ProjectTurn[]): LaneBlock[] {
  const rows = turns.flatMap((turn) => turn.sections.flatMap((each) => each.rows));
  return [
    ...turns
      .filter((turn) => turn.project.unavailable !== undefined)
      .map((turn) => unreadBlock(turn.project)),
    ...ALL_SECTIONS.flatMap((section): LaneBlock[] => {
      const own = inSection(rows, section);
      if (own.length === 0) return [];
      const key = `sec:${section}`;
      return [
        { kind: 'sec', key, title: t(`toca.sec.${section}` as PlainKey), count: own.length },
        ...own.map((row) => rowBlock(app, row, key, true)),
      ];
    }),
  ];
}

export function AllTocaView() {
  const app = useApp();
  const [prefs, setPrefs] = useState(readPrefs);
  const [place] = useState(() => takePlace());
  const turns = (app.projects ?? []).map((project) => turnOf(project, app.now));
  // What the desk already holds may be half a minute old, so the order you come in with is taken
  // from a read made now. Coming back, it is the one you left.
  const [entered, setEntered] = useState<ProjectOverview[] | null>();
  useEffect(() => {
    if (place) return;
    const abort = new AbortController();
    // Nothing answering leaves the order to what there is.
    fetchProjects(abort.signal).then(setEntered, () => setEntered(null));
    return () => abort.abort();
  }, [place]);
  // The order you came in with stays while you look.
  const order = useRef<string[]>(place?.order ?? []);
  if (entered && order.current.length === 0)
    order.current = listed(
      entered.map((project) => turnOf(project, app.now)),
      [],
    ).map((turn) => turn.project.id);
  const shown = listed(turns, order.current);
  // Not fixed before that read answers, nor before the projects are read: that would forget the
  // order you came back to.
  if (app.projects && (place || entered !== undefined))
    order.current = shown.map((turn) => turn.project.id);

  const beat = useBeat(READ_MS);
  const changed = useThrottled(app.version, 1_000);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each beat or change reads once
  useEffect(() => {
    if (document.visibilityState !== 'hidden') app.reloadProjects();
  }, [beat, changed]);

  // Back from another project: the list where you left it.
  const root = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const ready = shown.length > 0;
  useLayoutEffect(() => {
    if (restored.current || !place || !ready) return;
    restored.current = true;
    requestAnimationFrame(() => {
      const view = root.current?.closest<HTMLElement>('.view');
      if (view) view.scrollTop = place.scroll;
      root.current
        ?.querySelector<HTMLElement>(`.row[data-k="${CSS.escape(place.row)}"]`)
        ?.focus({ preventScroll: true });
    });
  }, [place, ready]);

  const save = (next: typeof prefs) => {
    setPrefs(next);
    keepPrefs(next);
  };
  // The first project is open until you say otherwise.
  const isOpen = (id: string) => prefs.open[id] ?? id === shown[0]?.project.id;
  const toggle = (id: string) => save({ ...prefs, open: { ...prefs.open, [id]: !isOpen(id) } });

  const byKey = new Map(
    shown
      .flatMap((turn) => turn.sections.flatMap((each) => each.rows))
      .map((row) => [row.key, row]),
  );
  const onRow = (key: string) => {
    const row = byKey.get(key);
    if (!row) return;
    const { project, item, entry } = row;
    if (project.current) {
      if (!item) window.location.assign(entryHash(entry));
      else if (app.route.item === item.id) app.closeItem();
      else app.openItem(item.id);
      return;
    }
    leaveFor(project.id, {
      order: shown.map((turn) => turn.project.id),
      scroll: root.current?.closest<HTMLElement>('.view')?.scrollTop ?? 0,
      row: key,
    });
    const hash = item
      ? hashFor(item.id)
      : // Several boards with no agent are that project's Te toca, which names each.
        entry.boards
        ? hashOf({ view: 'toca' })
        : entryHash(entry);
    window.location.assign(projectPage(project.id, hash));
  };

  const read = app.projects !== undefined;
  const total = totalWaiting(shown);
  const waiting = shown.filter((turn) => turn.count > 0).length;
  const unread = shown
    .filter((turn) => turn.project.unavailable !== undefined)
    .map((turn) => turn.project.name);
  const quiet = quietNames(turns, shown);
  const strangers = (app.projects ?? []).filter((project) => project.strangers);
  return (
    <div className="panel inbox all" ref={root}>
      <section className="listcol">
        <header className="head" data-enter="head">
          <div className="kicker" data-leaf="">
            <span className="kicker-scope">
              <b>{t('projects.kicker')}</b> &nbsp;·&nbsp;{' '}
            </span>
            {dayLine(app.now)}
          </div>
          <h1 className="display" data-leaf="">
            {t('toca.title')}
          </h1>
          <p className="dek" data-leaf="">
            {!read
              ? ''
              : [
                  total === 0
                    ? unread.length
                      ? ''
                      : t('projects.nothing')
                    : t('all.dek', {
                        things: t('all.things', { count: total }),
                        projects: t('all.inProjects', { count: waiting }),
                      }),
                  unread.length
                    ? t('all.unread', { count: unread.length, projects: listOf(unread) })
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
          </p>
          <ScopeSwitch
            scope="all"
            aside={
              <Seg<AllMode>
                className="quiet"
                label={t('all.mode')}
                value={prefs.mode}
                onChange={(mode) => save({ ...prefs, mode })}
                options={[
                  { value: 'project', label: t('all.mode.project') },
                  { value: 'all', label: t('all.mode.all') },
                ]}
              />
            }
          />
        </header>
        <LaneHead />
        <LaneList
          list="projects"
          blocks={
            prefs.mode === 'all' ? together(app, shown) : byProject(app, shown, isOpen, toggle)
          }
          drawInOnMount
          onRow={onRow}
        />
        {/* In no count, yet not nothing: each project's Te toca lists them apart. */}
        {strangers.length > 0 ? (
          <p className="inbox-foot" data-leaf="">
            {strangers.map((project, i) => (
              <Fragment key={project.id}>
                {i > 0 ? ' · ' : null}
                <a
                  href={project.current ? hashOf({ view: 'toca' }) : projectPage(project.id, '#/')}
                >
                  {`${project.name}: ${t('projects.strangers', { count: project.strangers ?? 0 })}`}
                </a>
              </Fragment>
            ))}
          </p>
        ) : null}
        {quiet.length > 0 && total > 0 ? (
          <p className="inbox-foot" data-leaf="">
            {t('all.quiet', { projects: listOf(quiet) })}
          </p>
        ) : null}
      </section>
      <aside className="agents" data-leaf="" />
    </div>
  );
}
