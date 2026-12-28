import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useApp } from '../app/context.tsx';
import { useWorkspace, workspace } from '../app/workspace.ts';
import { calledBy } from '../assistant/called.ts';
import type { BoardSummary } from '../board-studio/api.ts';
import { useBoards } from '../board-studio/home/boards-store.ts';
import { freshlyLive } from '../board-studio/home/home-model.ts';
import { openNewBoard } from '../board-studio/home/studio-dialogs.ts';
import { QuotaLine } from '../components/Quota.tsx';
import { RailComputer } from '../computer/RailComputer.tsx';
import type { AssistantStatus } from '../conversation.ts';
import { listOf, t } from '../i18n/i18n.ts';
import { TypeIcon } from '../icons/TypeIcon.tsx';
import { IconButton } from '../kit/Button.tsx';
import { Count } from '../kit/Count.tsx';
import { Icon } from '../kit/Icon.tsx';
import { anchorAbove } from '../kit/pop/anchors.ts';
import { Pop } from '../kit/pop/Pop.tsx';
import { assistantUnknown } from '../listening.ts';
import { C, F, lerp } from '../motion/curves.ts';
import { type Drive, drive } from '../motion/drive.ts';
import { reduced } from '../motion/reduced.ts';
import { AssistantOrb } from '../orb/AssistantOrb.tsx';
import { waitingCount, waitingRead } from '../pending.ts';
import { phoneDoor } from '../phone-offer.ts';
import { waitingElsewhere } from '../projects.ts';
import { ReportEntry } from '../report/ReportEntry.tsx';
import { studioHash, type ViewRoute } from '../selection.ts';
import { UpdateRow } from '../update/UpdateRow.tsx';
import { focusContentSoon, livePlace } from './focus-content.ts';
import { PrefsButton } from './Preferences.tsx';
import { type BoardIcon, boardEntries, foldClip, type RailKey, railKey } from './rail-model.ts';
import { shellUi, useShellUi } from './shell-ui.ts';

// The rail (SPEC §7.2, mock:159-198, 1420-1458, 4038-4069): the head (fold, + Nuevo ítem, named so
// it never reads as a new view, P7-14), vistas with Hablar (the assistant's mark, lit while it
// listens), Te toca and Atasco (what waits for you),
// the boards with yours / open, Nuevo tablero, the project's Studio, settings and performance (set
// up and reviewed now and then), one selection pill that slides to the row in view, and
// Preferences at the foot. It folds to a 60 px strip of icons: the rail clips, the labels fade, badges come up, and the main
// pane slides from where it was, so nothing reflows. A tablet (768 px) or a desk at 150% zoom keeps
// the labels like any desk, and folds when the person says so (s-real D-3874e1: below 1024 px it was
// always folded, with the button disabled, and nobody found "Hablar" or "Te toca").

// The assistant's state on its row: a dot in its colour while it is there, a ring while it is away;
// nothing while the project has none. The colour is for the eye; the state is also said in words.
export function AssistantDot({
  status,
  mute = false,
}: {
  status: AssistantStatus | null | undefined;
  // The living mark beside it already shows the state to the eye: only the words stay.
  mute?: boolean;
}) {
  if (!status) return null;
  return (
    <>
      {mute ? null : <i className="assistant-dot" data-state={status.state} aria-hidden="true" />}
      <span className="visually-hidden">
        {t(`hablar.status.${status.state}`, { name: status.name })}
      </span>
    </>
  );
}

export function RowIcon({ icon }: { icon: BoardIcon }) {
  return icon.kind === 'mock' ? <Icon name={icon.name} /> : <TypeIcon name={icon.name} size={16} />;
}

type RowProps = {
  k: Exclude<RailKey, null>;
  on: boolean;
  icon: ReactNode;
  label: string;
  to: ViewRoute | string;
  pair?: ReactNode;
  // What the pair counts, when its numbers alone do not say (a board's yours / open): the row's tip
  // says it after the label, even unfolded, since the + covers the pair under the pointer.
  pairTip?: string | undefined;
  badge?: { n: number; warn?: boolean };
  plus?: ReactNode;
  // What the row's numbers say in words, after its label («1 pendiente»): its name is its label and
  // this, never the digits drawn beside it.
  say?: string | undefined;
  // What more is known of the row (the assistant's state), read after its name.
  hint?: string | undefined;
  // A small gap above it, no heading: a row of another kind in the same list.
  apart?: boolean;
};

// A row is one control, a button laid over the whole row, named by its label and what it says; the
// icon, the counts and the badge are the eye's and are hidden from a reader. Its «+» is a second
// control beside it, never inside it.
function Row({ k, on, icon, label, to, pair, pairTip, badge, plus, say, hint, apart }: RowProps) {
  const app = useApp();
  const go = () => {
    if (typeof to === 'string') window.location.hash = to;
    else app.go(to);
  };
  const hintId = `nrow-hint-${k}`;
  return (
    <div
      className={['nrow', on ? 'on' : '', apart ? 'apart' : ''].filter(Boolean).join(' ')}
      data-k={k}
      // The assistant's own place, and every project's Te toca: the on-screen guide lights them.
      data-guide={k === 'hablar' ? 'assistant-row' : k === 'all' ? 'everywhere' : undefined}
      data-tip={pairTip ? `${label} · ${pairTip}` : label}
      data-tip-more={pairTip ? '' : undefined}
    >
      <button
        type="button"
        className="ngo"
        aria-current={on ? 'page' : undefined}
        aria-describedby={hint ? hintId : undefined}
        // Enter or Space on a row (a click with no pointer, detail 0) takes the focus to the page
        // chosen, past the rest of the rail and Preferencias (D-ab7560).
        onClick={(e) => {
          const heading = livePlace('.main h1');
          go();
          if (e.detail === 0) focusContentSoon(heading);
        }}
      >
        <span className="visually-hidden">{say ? `${label}, ${say}` : label}</span>
      </button>
      {hint ? (
        // Kept out of the page and still its description: a reader says it after the name.
        <span id={hintId} hidden>
          {hint}
        </span>
      ) : null}
      <span className="ic" aria-hidden="true">
        {icon}
      </span>
      <span className="lb" aria-hidden="true">
        {label}
      </span>
      {pair === undefined ? (
        <span />
      ) : (
        <span className="pair" aria-hidden="true">
          {pair}
        </span>
      )}
      {badge ? (
        <i
          className={['badge', badge.warn ? 'warn' : '', badge.n ? 'has' : '']
            .filter(Boolean)
            .join(' ')}
          aria-hidden="true"
        >
          {badge.n}
        </i>
      ) : null}
      {plus}
    </div>
  );
}

// The selection pill under the row in view (mock:1439-1449): it slides there, 360 settle, and
// follows the row if the rows move under it (the Studio tree folding) while it slides.
function useSelPill(navs: React.RefObject<HTMLDivElement | null>, key: RailKey) {
  const sliding = useRef<Drive | null>(null);
  const lastKey = useRef<RailKey | undefined>(undefined);
  const place = (animate: boolean) => {
    const box = navs.current;
    const sel = box?.querySelector<HTMLElement>(':scope > .rsel');
    const on = box?.querySelector<HTMLElement>('.nrow.on');
    if (!box || !sel) return;
    if (!on) {
      sel.style.opacity = '0';
      return;
    }
    // The row's top inside .navs (rows sit in a .nav, itself placed in .navs).
    const target = () => {
      const parent = on.offsetParent as HTMLElement | null;
      return on.offsetTop + (parent && parent !== box ? parent.offsetTop : 0);
    };
    const from = Number.parseFloat(sel.style.transform.replace('translateY(', '')) || 0;
    const shown = sel.style.opacity === '1';
    sel.style.opacity = '1';
    sliding.current?.cancel();
    sliding.current = null;
    if (!animate || !shown || reduced()) {
      sel.style.transform = `translateY(${target()}px)`;
      return;
    }
    sliding.current = drive(360, (k) => {
      sel.style.transform = `translateY(${lerp(from, target(), F.settle(k))}px)`;
      if (k >= 1) sliding.current = null;
    });
  };
  // A new row in view: the pill slides there. Any other commit: it keeps its place under the row,
  // unless it is on its way (its slide follows the row by itself).
  useLayoutEffect(() => {
    const moved = lastKey.current !== undefined && lastKey.current !== key;
    lastKey.current = key;
    if (moved || !sliding.current) place(moved);
  });
  useEffect(() => {
    const box = navs.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    // A row moved under the pill (the tree folding, a board added): it follows, unless it slides.
    const ro = new ResizeObserver(() => {
      if (!sliding.current) place(false);
    });
    for (const nav of box.querySelectorAll('.nav')) ro.observe(nav);
    return () => ro.disconnect();
  });
  useEffect(() => () => sliding.current?.cancel(), []);
}

// A board published while you are here comes into the rail once it is listed (the mock's
// publish()): it resolves from a little above, 420 glide after 120; reduced motion fades it in.
function useBoardEntrance(navs: React.RefObject<HTMLDivElement | null>, version: number) {
  const state = useBoards(version);
  const before = useRef<BoardSummary[] | null>(null);
  const pending = useRef(new Set<string>());
  const flush = () => {
    for (const name of [...pending.current]) {
      const row = navs.current?.querySelector<HTMLElement>(
        `.nrow[data-k="board:${CSS.escape(name)}"]`,
      );
      if (!row) continue;
      pending.current.delete(name);
      const R = reduced();
      row.animate(
        R
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              { opacity: 0, transform: 'translateY(-4px)', filter: 'blur(1px)' },
              { opacity: 1, transform: 'none', filter: 'blur(0px)' },
            ],
        R
          ? { duration: 160, easing: C.drift }
          : { duration: 420, delay: 120, easing: C.glide, fill: 'backwards' },
      );
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each new list of boards
  useEffect(() => {
    if (state.status !== 'ready') return;
    for (const name of freshlyLive(before.current, state.boards)) pending.current.add(name);
    before.current = state.boards;
    flush();
  }, [state]);
  useLayoutEffect(flush);
}

// The gear at the rail's foot: what sets the project up or reviews it now and then (Studio, its
// Configuración, Rendimiento) lives under one menu, so the rail keeps to what is used every day.
// Always listed: without a session a page says how to sign in (it changes nothing).
// Settings is always the last entry of a menu that lists it.
export function projectEntries(): {
  key: string;
  label: string;
  icon: ReactNode;
  to: ViewRoute | string;
}[] {
  return [
    {
      key: 'studio',
      label: t('nav.studio'),
      icon: <TypeIcon name="ruler" size={16} />,
      to: studioHash(),
    },
    {
      key: 'performance',
      label: t('nav.performance'),
      icon: <Icon name="perf" />,
      to: { view: 'performance' },
    },
    {
      key: 'settings',
      label: t('nav.settings'),
      icon: <TypeIcon name="gear" size={16} />,
      to: { view: 'settings' },
    },
  ];
}

// The fixed, quiet way in to pairing a phone, beside the gear: there while no phone is paired and
// this desk can pair one, gone once one is (the same reading as the phone note: ui/src/phone-offer.ts).
export function PhoneDoor() {
  const app = useApp();
  if (
    !phoneDoor({
      offer: app.phoneOffer,
      canPair: app.session.canManageDevices,
      onPhone: app.phone,
    })
  )
    return null;
  return (
    <button
      type="button"
      className="gear-btn phone-door"
      aria-label={t('phoneNote.door')}
      data-tip={t('phoneNote.door')}
      onClick={() => app.go({ view: 'lan' })}
    >
      <Icon name="phone" />
    </button>
  );
}

export function ProjectMenu({ on }: { on: boolean }) {
  const app = useApp();
  const ui = useShellUi();
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const open = ui.project;
  const close = () => shellUi.set({ project: false });
  const entries = projectEntries();
  const place = (el: HTMLElement) => {
    if (!btn) return;
    anchorAbove(btn)(el);
    const r = btn.getBoundingClientRect();
    el.style.top = 'auto';
    el.style.bottom = `${window.innerHeight - r.top + 8}px`;
  };
  return (
    <>
      <button
        ref={setBtn}
        type="button"
        className="gear-btn"
        data-guide="project-menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-current={on ? 'page' : undefined}
        aria-label={t('nav.project')}
        data-tip={t('nav.project')}
        onClick={() => shellUi.set({ project: !open })}
      >
        <TypeIcon name="gear" size={18} />
      </button>
      <Pop
        open={open}
        anchor={btn}
        edge="bottom"
        place={place}
        role="menu"
        label={t('nav.project')}
        className="project-menu"
        onClose={close}
      >
        {entries.map((e) => (
          <button
            key={e.key}
            type="button"
            role="menuitem"
            className="plink"
            data-i=""
            onClick={() => {
              close();
              if (typeof e.to === 'string') window.location.hash = e.to;
              else app.go(e.to);
            }}
          >
            <span className="ic" aria-hidden="true">
              {e.icon}
            </span>
            {e.label}
          </button>
        ))}
      </Pop>
    </>
  );
}

export function Rail() {
  const app = useApp();
  const ws = useWorkspace();
  const folded = ws.folded;
  const railRef = useRef<HTMLElement>(null);
  const navs = useRef<HTMLDivElement>(null);
  const key = railKey(app.route);
  const { canWrite, canConfigure } = app.session;
  const yours = waitingRead(app) ? waitingCount(app) : 0;
  const boards = boardEntries(app.collections, app.all, app.now);
  // With more than one project, Te toca of them all: this one's number as its own row says it, plus
  // the others'.
  const many = (app.projects?.length ?? 0) > 1;
  const everywhere = yours + waitingElsewhere(app.projects ?? []).count;
  // A project that cannot be read is in no number: the row says which, with a mark and no count.
  const unread = (app.projects ?? []).filter((p) => p.unavailable !== undefined);
  const leftOut = unread.length
    ? t('all.unread', { count: unread.length, projects: listOf(unread.map((p) => p.name)) })
    : undefined;
  // The assistant as the whole desk shows it, read once (app.assistant), never again by the rail.
  const assistant = assistantUnknown(app) ? undefined : app.assistant;
  const foldLabel = folded ? t('nav.show') : t('nav.hide');

  useSelPill(navs, key);
  useBoardEntrance(navs, app.version);

  // The fold (mock:4039-4054): the main pane slides from its old left, the rail clips, both 560
  // settle; a second press mid-way turns them back from where they are.
  const toggleFold = () => {
    const rail = railRef.current;
    const main = rail?.closest('.app')?.querySelector<HTMLElement>(':scope > .main');
    if (!rail || !main) {
      workspace.set({ folded: !ws.folded });
      return;
    }
    const a = main.getBoundingClientRect().left;
    const clip = getComputedStyle(rail).clipPath;
    for (const x of [...rail.getAnimations(), ...main.getAnimations()]) {
      if (x.id === 'fold') x.cancel();
    }
    const width = rail.offsetWidth;
    const next = !ws.folded;
    flushSync(() => workspace.set({ folded: next }));
    if (reduced()) return;
    const b = main.getBoundingClientRect().left;
    const opts = { duration: 560, easing: C.settle, id: 'fold' };
    if (a !== b)
      main.animate([{ transform: `translateX(${a - b}px)` }, { transform: 'none' }], opts);
    rail.animate(
      [
        { clipPath: clip && clip !== 'none' ? clip : foldClip(!next, width) },
        { clipPath: foldClip(next, width) },
      ],
      opts,
    );
  };

  const plus = (board: string) => (
    <button
      type="button"
      className="plus"
      aria-label={t('nav.newItemIn', { board })}
      data-tip={t('nav.newItemIn', { board })}
      onClick={(e) => {
        e.stopPropagation();
        app.newItem({ board });
      }}
    >
      <Icon name="plus" />
    </button>
  );

  return (
    <aside className="rail" ref={railRef} aria-label={t('nav.views')}>
      <div className="rhead">
        <IconButton
          aria-expanded={!folded}
          aria-label={foldLabel}
          data-tip={foldLabel}
          onClick={toggleFold}
        >
          <Icon name="side" />
        </IconButton>
        {canWrite ? (
          <button type="button" className="rnew" onClick={() => app.newItem()}>
            <Icon name="plus" />
            <span className="lbl">{t('nav.newItem')}</span>
          </button>
        ) : null}
      </div>
      <div className="navs" ref={navs}>
        <i className="rsel" aria-hidden="true" />
        <div className="rail-label first">{t('nav.views')}</div>
        <nav className="nav">
          <Row
            k="hablar"
            on={key === 'hablar'}
            icon={<AssistantOrb size={22} />}
            label={t('hablar.nav')}
            to={{ view: 'hablar' }}
            pair={<AssistantDot status={assistant} mute />}
            hint={
              assistant
                ? t(`hablar.status.${assistant.state}`, { name: calledBy(assistant.name, app) })
                : undefined
            }
          />
          <Row
            k="toca"
            on={key === 'toca'}
            icon={<Icon name="toca" />}
            label={t('nav.toca')}
            to={{ view: 'toca' }}
            pair={waitingRead(app) ? <Count value={yours} tone="you" hold /> : undefined}
            badge={{ n: yours }}
            say={yours > 0 ? t('nav.pending', { count: yours }) : undefined}
          />
          {many ? (
            <Row
              k="all"
              on={key === 'all'}
              icon={
                <>
                  <Icon name="inbox" />
                  {leftOut ? <i className="unread-mark" /> : null}
                </>
              }
              label={t('rail.everywhere')}
              to={{ view: 'projects' }}
              pair={waitingRead(app) ? <Count value={everywhere} tone="you" hold /> : undefined}
              pairTip={leftOut}
              badge={{ n: waitingRead(app) ? everywhere : 0 }}
              say={
                [everywhere > 0 ? t('nav.pending', { count: everywhere }) : '', leftOut ?? '']
                  .filter(Boolean)
                  .join(', ') || undefined
              }
            />
          ) : null}
        </nav>
        <div className="rail-label">{t('nav.boards')}</div>
        <nav className="nav boards">
          {boards.map((b) => (
            <Row
              key={b.name}
              k={`board:${b.name}`}
              on={key === `board:${b.name}`}
              icon={
                <>
                  <RowIcon icon={b.icon} />
                  {b.letter ? <i className="ltr">{b.letter}</i> : null}
                </>
              }
              label={b.name}
              to={{ view: 'board', board: b.name }}
              pair={
                <>
                  <Count value={b.yours} tone="you" hold /> / <Count value={b.open} hold />
                </>
              }
              pairTip={t('nav.boardPair', { yours: b.yours, open: b.open })}
              say={t('nav.boardPair', { yours: b.yours, open: b.open })}
              badge={{ n: b.yours }}
              plus={canWrite ? plus(b.name) : undefined}
            />
          ))}
          {canConfigure ? (
            <button
              type="button"
              className="add"
              data-guide="new-board"
              data-tip={t('nav.newBoard')}
              onClick={() => openNewBoard()}
            >
              <span className="ic">
                <Icon name="plus" />
              </span>
              <span className="lb">{t('nav.newBoard')}</span>
            </button>
          ) : null}
        </nav>
      </div>
      <UpdateRow />
      <QuotaLine />
      <RailComputer />
      <div className="rail-foot">
        <ReportEntry />
        <PrefsButton />
        <PhoneDoor />
        <ProjectMenu on={key === 'studio' || key === 'settings' || key === 'performance'} />
      </div>
    </aside>
  );
}
