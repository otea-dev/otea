import { useRef, useState } from 'react';
import type { AgentsLimit } from '../../../src/core/assistant-link.ts';
import { isUnknown } from '../../../src/core/profile.ts';
import { clockOf } from '../activity.ts';
import { useApp } from '../app/context.tsx';
import { AgentsMax } from '../components/AgentsMax.tsx';
import { ageLabel } from '../format.ts';
import { t, tx } from '../i18n/i18n.ts';
import { iconDrawing, TypeIcon } from '../icons/TypeIcon.tsx';
import { Icon } from '../kit/Icon.tsx';
import { AgentMark, Chevron, Tile } from '../kit/Marks.tsx';
import { MenuLabel } from '../kit/pop/Menu.tsx';
import { Pop } from '../kit/pop/Pop.tsx';
import { lookOf } from '../lanes/looks.ts';
import {
  type AssistantHere,
  assistantHereNow,
  assistantStarts,
  refinersOf,
  type Starter,
  starterOf,
  whoStarts,
  workersOf,
} from '../listening.ts';
import { useSync } from '../offline/sync-state.ts';
import { waitingCount } from '../pending.ts';
import { closeSearch, openSearch, useSearchOpen } from '../phone/search-open.ts';
import { monogramOf } from '../place-icons.ts';
import { type Agent, statusWord } from '../presence.ts';
import { addProject } from '../projects/dialogs.ts';
import { leftOutOf, waitingElsewhere } from '../projects.ts';
import type { ViewRoute } from '../selection.ts';
import { useEvenPills } from './even-pills.ts';
import {
  type AgentRow,
  agentCounts,
  agentRows,
  elsewhereLine,
  type PillMark,
  type PillSummary,
  type ProjectRow,
  pillConnection,
  pillMark,
  pillSummary,
  projectRows,
} from './topbar-model.ts';

// The topbar (SPEC §7.1, mock:127-157, 1393-1418, 3370-3393): 60 px, three zones on the dotted
// ground over a hairline. The project pill (with what waits in the others); the living mark; the agents
// pill. Both pills open a Pop: the line leads from the pill's centre, the surface unrolls, the rows
// resolve, and it closes as the same gesture mirrored.

// The mark: "otea" whose o is a letter of the word (C · Órbita): a ring at the weight of the
// other stems, in Schibsted's o's font units (centre 305.5, -265.6; outer radius 281, weight 150).
// A dot on the ring shows while anything waits for you or an agent holds a lease; while one works
// the dot grows, a trail of 80° follows it at half strength and it turns (shell.css).
export function Brand({ yours, working }: { yours: boolean; working: boolean }) {
  const cls = ['brand', yours ? 'yours' : '', working ? 'working' : ''].filter(Boolean).join(' ');
  return (
    <a className={cls} href="#/" aria-label={t('nav.home')}>
      <svg className="brand-o" viewBox="0 -600 611 640" aria-hidden="true">
        <circle className="brand-ring" cx="305.5" cy="-265.6" r="206" strokeWidth="150" />
        <g className="brand-spin">
          <path
            className="brand-trail"
            d="M187.3 -434.3 A206 206 0 0 1 440.6 -421.1"
            strokeWidth="150"
          />
          <circle className="brand-dot" cx="451.2" cy="-411.3" r="76" strokeWidth="34" />
        </g>
      </svg>
      <span className="brand-tea">tea</span>
    </a>
  );
}

// A project's tile: its icon when it has one, else its monogram.
function ProjectTile({
  name,
  icon,
  large = false,
}: {
  name: string;
  icon?: string | null | undefined;
  large?: boolean;
}) {
  return (
    <Tile large={large}>
      {icon && iconDrawing(icon) ? (
        <TypeIcon name={icon} size={large ? 16 : 12} />
      ) : (
        monogramOf(name)
      )}
    </Tile>
  );
}

type ProjectMenuProps = {
  project: string;
  rows: ProjectRow[];
  total: number;
  // Closes the menu (the project open now, and on the way anywhere).
  onClose: () => void;
};

// The project menu's rows (mock:3370-3380): what waits for you in all of them, how each stands,
// every project on this machine, the project's settings and how to start another.
export function ProjectMenuBody({ project, rows, total, onClose }: ProjectMenuProps) {
  const app = useApp();
  const away = (to: ViewRoute) => {
    onClose();
    app.go(to);
  };
  // With one project there is nothing to see together: its projects page only.
  const many = rows.length > 1;
  // A project that cannot be read is in no number: the row says which, with a mark and no count.
  const leftOut = leftOutOf(app.projects ?? []);
  const waits = (n: number) =>
    n > 0 ? (
      <span className="pw">
        <i className="dot" aria-hidden="true" />
        {/* The number is the column the eye reads; a screen reader hears it with its words. */}
        <span aria-hidden="true">{n}</span>
        <span className="visually-hidden">{t('shell.waitingThere', { count: n })}</span>
      </span>
    ) : (
      <span />
    );
  return (
    <>
      {many ? (
        <button type="button" className="prow" data-i="" onClick={() => away({ view: 'projects' })}>
          <span className="tile lg">
            <Icon name="inbox" />
            {leftOut ? <i className="unread-mark" /> : null}
          </span>
          <span>
            <span className="pn">{t('shell.allProjects')}</span>
            <span className="pl">{t('shell.allProjectsLine')}</span>
            {leftOut ? <span className="visually-hidden">{leftOut}</span> : null}
          </span>
          {waits(total)}
          <span />
        </button>
      ) : null}
      <button
        type="button"
        className="prow"
        data-i=""
        onClick={() => away({ view: 'projects', list: true })}
      >
        <span className="tile lg">
          <Icon name="side" />
        </span>
        <span>
          <span className="pn">{t('all.list.title')}</span>
          <span className="pl">{t('shell.projectsLine')}</span>
        </span>
        <span />
        <span />
      </button>
      <MenuLabel aside={<span>{rows.length}</span>}>{t('shell.projects')}</MenuLabel>
      {rows.map((row) => {
        const body = (
          <>
            <ProjectTile name={row.name} icon={row.current ? app.project?.icon : undefined} large />
            <span title={row.where}>
              <span className="pn">{row.name}</span>
              <span className="pl">{row.line}</span>
            </span>
            {waits(row.waiting)}
            {row.current ? (
              <span className="tick">
                <Icon name="check" />
              </span>
            ) : (
              <span />
            )}
          </>
        );
        if (row.current) {
          return (
            <button
              key={row.id}
              type="button"
              className="prow cur"
              data-i=""
              aria-current="page"
              onClick={onClose}
            >
              {body}
            </button>
          );
        }
        if (row.href) {
          return (
            <a key={row.id} className="prow" data-i="" href={row.href} onClick={onClose}>
              {body}
            </a>
          );
        }
        return (
          <div key={row.id} className="prow inert" data-i="" aria-disabled="true">
            {body}
          </div>
        );
      })}
      {/* Adding a project is the computer's: the desktop app asks for the folder with the system's
          chooser, the browser with a box for its path; the phone says where it is done (below). */}
      {app.phone ? null : (
        <button
          type="button"
          className="prow add"
          data-i=""
          onClick={() => {
            onClose();
            void addProject();
          }}
        >
          <span className="tile lg">
            <Icon name="plus" />
          </span>
          <span>
            <span className="pn">{t('prj.add')}</span>
          </span>
          <span />
          <span />
        </button>
      )}
      <div className="pfoot" data-i="">
        {/* The project's settings are on the computer: the phone leaves them out. */}
        {app.phone ? (
          <>
            {/* The rules are read on the phone, which has no other way to them. */}
            <button type="button" onClick={() => away({ view: 'hablar', rules: {} })}>
              {t('rules.title')}
            </button>
            <span>{t('prj.deskOnly')}</span>
          </>
        ) : (
          <button type="button" onClick={() => away({ view: 'settings' })}>
            {t('shell.settingsOf', { project })}
          </button>
        )}
        <span>{tx('shell.newProject', { command: <code>otea init</code> })}</span>
      </div>
    </>
  );
}

function ProjectPill() {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const project = app.project;
  const name = project?.name ?? '';
  const menu = project
    ? projectRows(
        project,
        app.projects,
        waitingCount(app),
        app.phone,
        app.route.view === 'hablar' ? '#/hablar' : undefined,
      )
    : { rows: [], total: 0 };
  // What waits in the other projects is a count in this button, where one goes to them: a line of its
  // own in the bar stood where the notices rise.
  const elsewhere = waitingElsewhere(app.projects ?? []).count;
  const elsewhereText = elsewhere > 0 ? elsewhereLine(app.projects) : null;
  const leftOut = leftOutOf(app.projects ?? []);
  return (
    <>
      <button
        ref={setBtn}
        type="button"
        className="pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={[t('shell.projectSwitch', { project: name }), elsewhereText, leftOut]
          .filter(Boolean)
          .join('. ')}
        onClick={() => setOpen((o) => !o)}
      >
        <ProjectTile name={name} icon={project?.icon} />
        {leftOut ? <i className="unread-mark" title={leftOut} /> : null}
        <span className="nm" title={name}>
          {name}
        </span>
        {elsewhereText ? (
          // Never a bare number: beside this project's name it reads as this project's.
          <span className="pelse" title={elsewhereText}>
            +{elsewhere}
            <span className="pelse-w"> {t('shell.elsewhereShort')}</span>
          </span>
        ) : null}
        <Chevron />
      </button>
      <Pop
        open={open}
        anchor={btn}
        edge="top"
        place="below-left"
        role="dialog"
        label={t('shell.projectsTitle')}
        className="pmenu"
        onClose={() => setOpen(false)}
      >
        <ProjectMenuBody
          project={name}
          rows={menu.rows}
          total={menu.total}
          onClose={() => setOpen(false)}
        />
      </Pop>
    </>
  );
}

// The pill's mark (mock:1395-1400): the working node with its orbit, a ring, a dashed ring; the
// dashed ring in warn while offline. While anyone works a soft halo breathes behind it (still
// with reduced motion); a warn dot says one went quiet.
function AgentsMark({ kind, quiet }: { kind: PillMark; quiet: boolean }) {
  const dot = quiet ? <i className="wdot" /> : null;
  if (kind === 'working') {
    return (
      <span className="amw pulse">
        <svg className="am" viewBox="-12 -12 24 24" aria-hidden="true">
          <circle r="4.6" fill="none" stroke="var(--ink)" strokeWidth="1.6" />
          <circle
            className="orb"
            r="8.6"
            fill="none"
            stroke="var(--ink)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeDasharray="14 54"
          />
        </svg>
        {dot}
      </span>
    );
  }
  if (kind === 'idle') {
    return (
      <span className="amw">
        <svg className="am" viewBox="-12 -12 24 24" aria-hidden="true">
          <circle r="5" fill="none" stroke="var(--ink-2)" strokeWidth="1.6" />
        </svg>
        {dot}
      </span>
    );
  }
  return (
    <span className="amw">
      <svg className="am" viewBox="-12 -12 24 24" aria-hidden="true">
        <circle
          r="5.5"
          fill="none"
          stroke={kind === 'offline' ? 'var(--warn)' : 'var(--ink-3)'}
          strokeWidth="1.5"
          strokeDasharray="2.2 1.9"
        />
      </svg>
    </span>
  );
}

// The pill's words (mock §1): what happens, then one datum in grey, or in warn when one has no signal.
export function PillWords({ summary }: { summary: PillSummary }) {
  if (summary.kind === 'offline') return <span>{t('shell.offline')}</span>;
  if (summary.kind === 'none') return <span>{t('shell.pill.none')}</span>;
  if (summary.kind === 'silent' || summary.kind === 'away') {
    return (
      <span>
        {summary.kind === 'away'
          ? t('shell.pill.away', { count: summary.count })
          : summary.away
            ? `${t('shell.pill.silent', { count: summary.count })} · ${t('shell.pill.away', { count: summary.away })}`
            : t('shell.pill.silent', { count: summary.count })}
      </span>
    );
  }
  const { extra } = summary;
  return (
    <>
      <span>
        {summary.kind === 'working'
          ? t('shell.pill.working', { count: summary.count })
          : summary.kind === 'connected'
            ? t('shell.pill.connected', { count: summary.count })
            : t('shell.pill.waiting', { count: summary.count })}
      </span>
      {extra ? (
        <small
          className={
            // Quiet is not stuck: its datum stays grey. An agent away on an item it left stuck is
            // the one that asks for attention.
            extra.kind === 'away' || extra.kind === 'silentAway' ? 'wl warn-t' : 'wl'
          }
        >
          {extra.kind === 'silentAway'
            ? `${t('shell.pill.silent', { count: extra.n })} · ${t('shell.pill.away', { count: extra.away })}`
            : extra.kind === 'silent'
              ? t('shell.pill.silent', { count: extra.n })
              : extra.kind === 'away'
                ? t('shell.pill.away', { count: extra.n })
                : t('shell.pill.noProfile', { count: extra.n })}
        </small>
      ) : null}
    </>
  );
}

// The line under an agent's item: its model, then the one thing to know about it now. A wait for
// the person and an agent with no profile are said alone.
function rowSays(row: AgentRow, now: number): { text: string; tone?: 'warn' | 'you' } {
  if (row.state === 'wait' && row.item) return { text: t('shell.row.wait'), tone: 'you' };
  if (row.state === 'idle' && !row.lapsed && !row.profile)
    return { text: t('shell.row.noProfile') };
  const model = row.profile && !isUnknown(row.profile.model) ? `${row.profile.model} · ` : '';
  const say = (doing: string, tone?: 'warn') => ({
    text: model + doing,
    ...(tone ? { tone } : {}),
  });
  // Connected, and the lease on one of its items ran out: said with its status, never «libre»; it
  // may still be at work on that item.
  if (row.state === 'idle' && row.lapsed) {
    const word = t(row.waiting ? 'agent.status.listening' : 'agent.status.connected');
    return say(`${word} · ${t('shell.row.lapsed', { id: row.lapsed.id })}`);
  }
  // In warn only when its item was left stuck; a quiet one is in ink.
  if (row.state === 'silent') {
    const time = clockOf(row.since);
    if (row.quiet) return say(t('shell.row.quiet', { time }), 'warn');
    if (row.noNews) return say(t('shell.row.noNews', { time }), 'warn');
    return say(t('shell.row.silent'));
  }
  if (row.state === 'work' && row.item) {
    const { notice } = row.item;
    if (notice) return say(notice.doing);
    return say(
      row.hushed === null ? t('shell.row.work') : t('shell.row.hushed', { minutes: row.hushed }),
    );
  }
  const time = clockOf(Math.min(row.since, now));
  return say(row.waiting ? t('shell.row.idle', { time }) : t('shell.row.connected'));
}

type AgentsMenuProps = {
  // The assistant is there: it is who launches them, as far as the project lets it.
  assistant?: AssistantHere | undefined;
  // Who starts them (`whoStarts`); absent, one that is here does.
  starter?: Starter | undefined;
  rows: AgentRow[];
  limit?: AgentsLimit | undefined;
  canChange: boolean;
  // The Notes refiners that are there: no worker, so no row, said in a line of their own.
  refiners?: readonly Agent[] | undefined;
  now: number;
  onOpen: (agent: string) => void;
  onActivity: () => void;
  onConnect: () => void;
  onPerformance: () => void;
};

// The agents menu: one row per agent, what asks for attention first (the item it is on, since when
// and one line about it; the whole row opens its sheet), then how many may work at once, and the
// ways on.
export function AgentsMenuBody({
  assistant,
  starter,
  rows,
  limit,
  canChange,
  refiners = [],
  now,
  onOpen,
  onActivity,
  onConnect,
  onPerformance,
}: AgentsMenuProps) {
  // No row for the setting reads as yes (app/assistant-agents.ts).
  const mode = limit?.mode ?? 'yes';
  const who = starter ?? starterOf(assistant, mode);
  return (
    <>
      {rows.length === 0 ? (
        <p className="pnote" data-i="">
          {who === 'full'
            ? t('listen.starts.full')
            : assistant
              ? t(`link.agents.none.${who === 'idle' ? who : mode}`)
              : t('shell.noAgents')}
        </p>
      ) : null}
      {rows.map((a) => {
        // A free agent is on no item, whatever it did last: its row is headed by its name.
        const on = a.state === 'idle' ? a.lapsed : (a.item ?? a.held[0]);
        const says = rowSays(a, now);
        return (
          <button
            key={a.name}
            type="button"
            className="arow"
            data-i=""
            data-agent={a.name}
            title={t('shell.row.open', { agent: a.name })}
            onClick={() => onOpen(a.name)}
          >
            <AgentMark name={a.name} decorative />
            <b>
              {on ? (
                <>
                  <span className="visually-hidden">{a.name}: </span>
                  {/* A lease on an item the list does not have yet has no title to show. */}
                  {on.title || on.id}
                </>
              ) : (
                a.name
              )}
            </b>
            {a.state === 'work' || a.state === 'wait' ? (
              <time>{ageLabel(new Date(a.since).toISOString(), now)}</time>
            ) : null}
            <small data-tone={says.tone}>{says.text}</small>
          </button>
        );
      })}
      {refiners.map((r) => (
        <p key={r.name} className="pnote" data-i="" data-refiner={r.name}>
          {t('shell.refiner', { name: r.name, status: statusWord(r) })}
        </p>
      ))}
      {/* Launching none, there is no maximum to speak of. */}
      {limit && limit.mode !== 'no' ? (
        <>
          <div className="prule" data-i="" />
          <div data-i="">
            <AgentsMax max={limit.max} canChange={canChange} />
          </div>
        </>
      ) : null}
      <div className="prule" data-i="" />
      <div className="macts" data-i="">
        <button type="button" onClick={onActivity}>
          {t('shell.activity')}
        </button>
        <button type="button" onClick={onPerformance}>
          {t('shell.performance')}
        </button>
        {/* Where the assistant starts them, connecting one is the second way, and says so. */}
        <button type="button" onClick={onConnect}>
          {t(assistantStarts(who) ? 'connect.byHand' : 'shell.connect')}
        </button>
      </div>
    </>
  );
}

function AgentsPill() {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const connection = pillConnection(app.connection, useSync().offline);
  if (app.agents === null) return null;
  // Until the server first answers, the pill says nothing rather than «Sin agentes» or «Sin
  // conexión» (P1-R2-8); a stream that cannot open still says it is offline.
  if (app.agents === undefined && connection !== 'reconnecting') return null;
  // On the phone the line under the bar already says «Sin conexión» (and since when, and
  // Reintentar): the pill gives way to it and keeps the agents as they were last known, dimmed
  // (field study 7: the same words twice, one above the other).
  const stale = app.phone && app.sync.offline;
  if (stale && app.agents === undefined) return null;
  const agents = app.agents ?? [];
  // One source for the pill and its menu: the menu's rows.
  const rows = agentRows(workersOf(agents), app.all, app.now, app.feed);
  const known = stale ? 'live' : connection;
  const mark = stale ? (agentCounts(rows).live > 0 ? 'idle' : 'none') : pillMark(known, rows);
  const summary = pillSummary(known, rows);
  const offline = mark === 'offline' || stale;
  const counts = agentCounts(rows);
  // Who is on an item now, as chips, when nothing else has to be said in that room.
  const chips =
    summary.kind === 'working' && !summary.extra
      ? rows.filter((a) => a.state === 'work' || a.state === 'wait').slice(0, 3)
      : [];
  const close = () => setOpen(false);
  return (
    <>
      <button
        ref={setBtn}
        type="button"
        className="apill"
        data-guide="agents"
        data-quiet={offline || counts.live === 0 || undefined}
        data-stale={stale || undefined}
        aria-haspopup={offline ? undefined : 'dialog'}
        aria-expanded={offline ? undefined : open}
        disabled={offline}
        onClick={() => setOpen((o) => !o)}
      >
        <AgentsMark kind={mark} quiet={!offline && counts.silent + counts.away > 0} />
        <PillWords summary={summary} />
        {chips.length ? (
          <span className="ap-who" aria-hidden="true">
            {chips.map((a) => (
              <AgentMark key={a.name} name={a.name} decorative />
            ))}
          </span>
        ) : null}
        {/* Named by the words it shows, then what it opens (WCAG 2.5.3). */}
        <span className="visually-hidden"> · {t('shell.agentsTitle')}</span>
        {offline ? null : <Chevron />}
      </button>
      <Pop
        open={open && !offline}
        anchor={btn}
        edge="top"
        place="below-right"
        role="dialog"
        label={t('shell.agentsTitle')}
        className="amenu"
        onClose={close}
      >
        <AgentsMenuBody
          assistant={assistantHereNow(app)}
          starter={whoStarts(app)}
          rows={rows}
          limit={app.agentsLimit}
          canChange={app.session.canConfigure}
          refiners={refinersOf(agents)}
          now={Date.now()}
          onOpen={(name) => {
            close();
            app.openAgent(name);
          }}
          onActivity={() => {
            close();
            app.openActivity();
          }}
          onConnect={() => {
            close();
            app.openConnect();
          }}
          onPerformance={() => {
            close();
            app.go({ view: 'performance' });
          }}
        />
      </Pop>
    </>
  );
}

// The search of the items on the phone: a round magnifier beside the agents. On the desk it is the
// rail's first row (Rail.tsx), so the bar holds the two pills and the mark.
function SearchButton() {
  const open = useSearchOpen().open;
  return (
    <button
      type="button"
      className="sbtn"
      data-search=""
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={t('phone.search')}
      onClick={() => (open ? closeSearch() : openSearch())}
    >
      <Icon name="search" />
    </button>
  );
}

export function Topbar() {
  const app = useApp();
  const yours = waitingCount(app) > 0;
  const working = app.all.some((it) => lookOf(it, app.now) === 'working');
  const bar = useRef<HTMLElement>(null);
  useEvenPills(bar, app.phone);
  return (
    <header className="topbar" ref={bar}>
      <div className="tb-start">
        <ProjectPill />
      </div>
      <div className="tb-mid">
        <Brand yours={yours} working={working} />
      </div>
      <div className="tb-end">
        {app.phone ? <SearchButton /> : null}
        <AgentsPill />
      </div>
    </header>
  );
}
