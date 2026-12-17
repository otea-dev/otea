import { useState } from 'react';
import { clockOf } from '../activity.ts';
import { useApp } from '../app/context.tsx';
import { Prof } from '../components/Prof.tsx';
import { agoLabel } from '../format.ts';
import { t, tx } from '../i18n/i18n.ts';
import { iconDrawing, TypeIcon } from '../icons/TypeIcon.tsx';
import { Icon } from '../kit/Icon.tsx';
import { AgentMark, Chevron, Tile } from '../kit/Marks.tsx';
import { MenuLabel } from '../kit/pop/Menu.tsx';
import { Pop } from '../kit/pop/Pop.tsx';
import { lookOf } from '../lanes/looks.ts';
import { NodeGlyph } from '../lanes/NodeGlyph.tsx';
import {
  type AssistantHere,
  assistantHere,
  assistantWord,
  refinersOf,
  workersOf,
} from '../listening.ts';
import { useSync } from '../offline/sync-state.ts';
import { waitingCount } from '../pending.ts';
import { closeSearch, openSearch, useSearchOpen } from '../phone/search-open.ts';
import { monogramOf } from '../place-icons.ts';
import { type Agent, statusWord } from '../presence.ts';
import { addProject } from '../projects/dialogs.ts';
import { waitingElsewhere } from '../projects.ts';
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
// ground over a hairline. The project pill and the Elsewhere line; the living mark; the agents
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

// The project menu's rows (mock:3370-3380): Todos los proyectos, every project on this machine,
// the project's settings and how to start another.
export function ProjectMenuBody({ project, rows, total, onClose }: ProjectMenuProps) {
  const app = useApp();
  const away = (view: 'projects' | 'settings') => {
    onClose();
    app.go({ view });
  };
  const waits = (n: number) =>
    n > 0 ? (
      <span className="pw">
        <i className="dot" />
        {n}
      </span>
    ) : (
      <span />
    );
  return (
    <>
      <button type="button" className="prow" data-i="" onClick={() => away('projects')}>
        <span className="tile lg">
          <Icon name="inbox" />
        </span>
        <span>
          <span className="pn">{t('rail.projects')}</span>
          <span className="pl">{t('shell.allProjectsLine')}</span>
        </span>
        {waits(total)}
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
          <span>{t('prj.deskOnly')}</span>
        ) : (
          <button type="button" onClick={() => away('settings')}>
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
  // On the phone the line «N más te esperan en M proyectos» has no room: the pill carries the count.
  const elsewhere = app.phone ? waitingElsewhere(app.projects ?? []).count : 0;
  const elsewhereText = elsewhere > 0 ? elsewhereLine(app.projects) : null;
  return (
    <>
      <button
        ref={setBtn}
        type="button"
        className="pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('shell.projectSwitch', { project: name })}
        onClick={() => setOpen((o) => !o)}
      >
        <ProjectTile name={name} icon={project?.icon} />
        <span className="nm">{name}</span>
        {elsewhereText ? (
          <span className="pelse" title={elsewhereText} role="img" aria-label={elsewhereText}>
            {elsewhere}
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

function Elsewhere() {
  const app = useApp();
  const line = elsewhereLine(app.projects);
  if (!line) return null;
  return (
    <a className="elsewhere" href="#/projects">
      <i className="dot" />
      {line}
    </a>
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
  if (summary.kind === 'none') {
    if (summary.assistant === undefined) return <span>{t('shell.pill.none')}</span>;
    return (
      <>
        <span className="pw-full">{t('shell.pill.noWorkers')}</span>
        <span className="pw-short">{t('shell.pill.noWorkersShort')}</span>
        <small className="wl">{t(`shell.pill.assistant.${summary.assistant}`)}</small>
      </>
    );
  }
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
          {extra.kind === 'of'
            ? t('shell.pill.of', { count: extra.n })
            : extra.kind === 'silentAway'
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

// What the agent does now, under its profile: the mini node, the verb, the item.
function RowDoing({ row, now }: { row: AgentRow; now: number }) {
  const it = row.item;
  // Connected, and the lease on one of its items ran out: said with its status, never «libre»; it
  // may still be at work on that item.
  if (row.state === 'idle' && row.lapsed) {
    const word = t(row.waiting ? 'agent.status.listening' : 'agent.status.connected');
    return (
      <span className="held">
        <NodeGlyph look="stuck" size={14} />
        <span className="verb">{`${word} · ${t('shell.row.lapsed', { id: row.lapsed.id })}`}</span>
        <span className="tx">{row.lapsed.title}</span>
      </span>
    );
  }
  if (!row.profile && row.state === 'idle') {
    return (
      <span className="held wrap">
        <span className="verb">{t('shell.row.noProfile')}</span>
      </span>
    );
  }
  if (row.state === 'silent') {
    const held = row.held[0];
    return (
      // In warn only when its item was left stuck (it is away); a quiet one is in ink.
      <span className={row.quiet || row.noNews ? 'held warn' : 'held'}>
        {held ? <NodeGlyph look={held.look} size={14} /> : null}
        <span className="verb">
          {row.quiet
            ? t('shell.row.quiet', { time: clockOf(row.since) })
            : row.noNews
              ? t('shell.row.noNews', { time: clockOf(row.since) })
              : t('shell.row.silent')}
        </span>
        {held ? <span className="id">{held.id}</span> : null}
        {held ? <span className="tx">{held.title}</span> : null}
      </span>
    );
  }
  if (row.state === 'idle' || !it) {
    const time = clockOf(Math.min(row.since, now));
    return (
      // `wrap`: the line is a sentence («verá lo nuevo cuando vuelva a esperar»), never cut at 390.
      <span className="held wrap">
        <span className="verb">
          {row.waiting ? t('shell.row.idle', { time }) : t('shell.row.connected')}
        </span>
      </span>
    );
  }
  const verb = row.state === 'work' ? t('shell.row.work') : t('shell.row.wait');
  return (
    <span className="held">
      <NodeGlyph look={it.look} size={14} />
      <span className="verb">{verb}</span>
      <span className="id">{it.id}</span>
      <span className="tx">{it.title}</span>
      {row.hushed === null ? null : (
        <span className="tx">{t('shell.row.hushed', { minutes: row.hushed })}</span>
      )}
    </span>
  );
}

type AgentsMenuProps = {
  project: string;
  // The assistant is there: the menu lists workers, and says so when it has none (D-596db5).
  assistant?: AssistantHere | undefined;
  rows: AgentRow[];
  counts: ReturnType<typeof agentCounts>;
  // The Notes refiners that are there: no worker, so no row, said in a line of their own.
  refiners?: readonly Agent[] | undefined;
  now: number;
  onOpen: (agent: string) => void;
  onActivity: () => void;
  onConnect: () => void;
  onPerformance: () => void;
};

// The agents menu (mock §2): who is connected, what asks for attention first. Each row: the name,
// its harness, the profile it declares in mono with its marks (sin perfil in warn; sin confirmar
// and cambió in grey), what it does now, when it last gave a sign; the whole row opens its sheet.
// Then Ver actividad, Conectar un agente and Ver rendimiento, what connected means and that the
// profile is the agent's own word.
export function AgentsMenuBody({
  project,
  assistant,
  rows,
  counts,
  refiners = [],
  now,
  onOpen,
  onActivity,
  onConnect,
  onPerformance,
}: AgentsMenuProps) {
  const waiting = counts.idle;
  return (
    <>
      <MenuLabel
        aside={
          <span className="sum">
            {counts.holding ? <b>{t('shell.pill.working', { count: counts.holding })}</b> : null}
            {counts.holding && waiting ? ' · ' : null}
            {waiting ? t('shell.pill.waiting', { count: waiting }) : null}
            {(counts.holding || waiting) && counts.connected ? ' · ' : null}
            {counts.connected ? t('shell.pill.connected', { count: counts.connected }) : null}
            {counts.silent ? (
              <>
                {counts.holding || waiting || counts.connected ? ' · ' : null}
                <span>{t('shell.pill.silent', { count: counts.silent })}</span>
              </>
            ) : null}
            {counts.away ? (
              <>
                {counts.holding || waiting || counts.connected || counts.silent ? ' · ' : null}
                <span className="warn-t">{t('shell.pill.away', { count: counts.away })}</span>
              </>
            ) : null}
          </span>
        }
      >
        {t('shell.agentsIn', { project })}
      </MenuLabel>
      {rows.length === 0 ? (
        <p className="pnote" data-i="">
          {assistant
            ? t('shell.noWorkers', { assistant: assistantWord(assistant) })
            : t('shell.noAgents')}
        </p>
      ) : null}
      {rows.map((a) => (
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
          <span className="ab">
            <span className="an">
              {a.name}
              {a.harness ? (
                <span className="htag">
                  {a.harness.toLowerCase() === 'cli' ? t('shell.cli') : a.harness}
                </span>
              ) : null}
            </span>
            <span className="prow2">
              {a.profile ? (
                <Prof profile={a.profile} />
              ) : (
                <span className="flag">
                  <Icon name="warn" />
                  {t('shell.flag.noProfile')}
                </span>
              )}
              {a.profile && !a.confirmed ? (
                <span className="flag soft" title={t('shell.flag.unconfirmedTip')}>
                  {t('shell.flag.unconfirmed')}
                </span>
              ) : null}
              {a.profile && a.changedAt ? (
                <span className="flag soft">
                  {t('shell.flag.changed', { time: clockOf(Date.parse(a.changedAt)) })}
                </span>
              ) : null}
              {a.mcpMissing ? (
                <span className="flag soft" title={t('shell.flag.noMcpTip')}>
                  {t('shell.flag.noMcp')}
                </span>
              ) : null}
              {a.mcpUnused ? (
                <span className="flag soft" title={t('shell.flag.mcpUnusedTip')}>
                  {t('shell.flag.mcpUnused')}
                </span>
              ) : null}
            </span>
            <RowDoing row={a} now={now} />
          </span>
          <span className={a.quiet ? 'seen warn-t' : 'seen'}>
            {agoLabel(a.lastSeen, now)}
            <span className="go" aria-hidden="true">
              <Icon name="right" />
            </span>
          </span>
        </button>
      ))}
      {refiners.map((r) => (
        <p key={r.name} className="pnote" data-i="" data-refiner={r.name}>
          {t('shell.refiner', { name: r.name, status: statusWord(r) })}
        </p>
      ))}
      <button type="button" className="mrow" data-i="" onClick={onActivity}>
        <span className="ic">
          <Icon name="act" />
        </span>
        <span>
          <b>{t('shell.activity')}</b>
          <small>{t('shell.activityLine')}</small>
        </span>
      </button>
      <button type="button" className="mrow" data-i="" onClick={onConnect}>
        <span className="ic">
          <Icon name="plus" />
        </span>
        <span>
          <b>{t('shell.connect')}</b>
          <small>{t('shell.connectLine')}</small>
        </span>
      </button>
      <button type="button" className="mrow" data-i="" onClick={onPerformance}>
        <span className="ic">
          <Icon name="perf" />
        </span>
        <span>
          <b>{t('shell.performance')}</b>
          <small>{t('shell.performanceLine')}</small>
        </span>
      </button>
      <p className="pnote afoot" data-i="">
        {t('shell.connectedRule')}
        <span className="self">{t('shell.selfDeclared')}</span>
      </p>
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
  const here = assistantHere(app.assistant);
  const summary = pillSummary(known, rows, here);
  const offline = mark === 'offline' || stale;
  const counts = agentCounts(rows);
  const close = () => setOpen(false);
  return (
    <>
      <button
        ref={setBtn}
        type="button"
        className="apill"
        data-quiet={offline || counts.live === 0 || undefined}
        data-stale={stale || undefined}
        aria-haspopup={offline ? undefined : 'dialog'}
        aria-expanded={offline ? undefined : open}
        disabled={offline}
        onClick={() => setOpen((o) => !o)}
      >
        <AgentsMark kind={mark} quiet={!offline && counts.silent + counts.away > 0} />
        <PillWords summary={summary} />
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
          project={app.project?.name ?? ''}
          assistant={here}
          rows={rows}
          counts={counts}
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

// The phone's search: a round button in the pills' own skin, opening the search sheet.
function SearchButton() {
  const app = useApp();
  const open = useSearchOpen().open;
  if (!app.phone) return null;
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
  return (
    <header className="topbar">
      <div className="tb-start">
        <ProjectPill />
        <Elsewhere />
      </div>
      <div className="tb-mid">
        <Brand yours={yours} working={working} />
      </div>
      <div className="tb-end">
        <SearchButton />
        <AgentsPill />
      </div>
    </header>
  );
}
