import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useApp } from '../app/context.tsx';
import { QuotaLine } from '../components/Quota.tsx';
import { besideTitle } from '../computer/model.ts';
import { type ComputerRead, useComputer } from '../computer/store.ts';
import type { AssistantStatus } from '../conversation.ts';
import { t } from '../i18n/i18n.ts';
import { Count } from '../kit/Count.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Buddy } from '../kit/Marks.tsx';
import { assistantUnknown } from '../listening.ts';
import { AssistantOrb } from '../orb/AssistantOrb.tsx';
import { waitingCount } from '../pending.ts';
import { leftOutOf, waitingElsewhere } from '../projects.ts';
import { openReport } from '../report/flow.ts';
import { useInvited, useWhere } from '../report/ReportEntry.tsx';
import type { Route, ViewRoute } from '../selection.ts';
import { AssistantDot, RowIcon } from '../shell/Rail.tsx';
import { type BoardEntry, boardEntries } from '../shell/rail-model.ts';
import { shellUi } from '../shell/shell-ui.ts';
import { BottomSheet } from './BottomSheet.tsx';
import { openCapture } from './capture.ts';
import { navSheet, useNavSheet } from './nav.ts';
import { captureTarget } from './TabBar.tsx';

// The phone's Panel (mobile mock 5): the rail as a sheet from below. Te toca, the boards (read on
// the phone) with yours / open, Preferencias at its foot, and a line saying Studio and Settings
// are on the computer, where a button that fails would be. The bottom bar's Panel opens it, and it
// rises out of that tab. A row closes it at once (the way there does not wait for it); the scrim
// or a flick takes it down the way it came.

// Where you are, as the sheet marks it: Te toca (Atasco is one of its sections) or a board.
export function navOn(route: Route): string | null {
  switch (route.view) {
    case 'toca':
    case 'lan':
    case 'atasco':
      return 'toca';
    case 'board':
      return `board:${route.board}`;
    case 'hablar':
      return 'hablar';
    case 'computer':
      return 'computer';
    case 'projects':
      return route.list ? null : 'all';
    default:
      return null;
  }
}

export type NavBodyProps = {
  route: Route;
  toca: number;
  // Te toca of every project: its number, there only with more than one.
  everywhere?: number | undefined;
  // The projects that number leaves out, unread.
  unread?: string | undefined;
  // The assistant's state, for the dot on Hablar's row.
  assistant?: AssistantStatus | null | undefined;
  boards: BoardEntry[];
  onGo: (to: ViewRoute) => void;
  onPrefs: () => void;
  // Nuevo ítem: the quick capture (the bottom bar no longer carries it). Absent when the person
  // cannot write or capture.
  onNew?: (() => void) | undefined;
  // The plan's quota, over the foot.
  quota?: ReactNode;
  // «Recursos del equipo», while the turns are on: a row under the boards, by its place in the list.
  computer?: ((i: number) => ReactNode) | undefined;
  // «Enviar comentario», while this computer is invited: a row over Preferencias.
  report?: ((i: number) => ReactNode) | undefined;
};

type RowProps = {
  i: number;
  on?: boolean;
  icon: ReactNode;
  label: string;
  pair?: ReactNode;
  // What the mark on the icon means, read after the label.
  more?: string | undefined;
  className?: string;
  onPress: () => void;
};

function Row({ i, on = false, icon, label, pair, more, className, onPress }: RowProps) {
  return (
    <button
      type="button"
      className={['nrow', on ? 'on' : '', className].filter(Boolean).join(' ')}
      data-i={i}
      aria-current={on ? 'page' : undefined}
      onClick={onPress}
    >
      <span className="ic">{icon}</span>
      <span className="lb">{label}</span>
      {more ? <span className="visually-hidden">{more}</span> : null}
      {pair === undefined ? null : <span className="pair">{pair}</span>}
    </button>
  );
}

export function NavBody(props: NavBodyProps) {
  const { route, toca, everywhere, assistant, boards, onGo, onPrefs, onNew, quota } = props;
  const { computer, report, unread } = props;
  const on = navOn(route);
  let i = 0;
  return (
    <>
      <nav className="nav">
        <Row
          i={i++}
          on={on === 'hablar'}
          icon={<AssistantOrb size={22} />}
          label={t('hablar.nav')}
          pair={<AssistantDot status={assistant} mute />}
          onPress={() => onGo({ view: 'hablar' })}
        />
        <Row
          i={i++}
          on={on === 'toca'}
          icon={<Icon name="toca" />}
          label={t('phone.toca')}
          pair={<Count value={toca} tone="you" hold />}
          onPress={() => onGo({ view: 'toca' })}
        />
        {everywhere === undefined ? null : (
          <Row
            i={i++}
            on={on === 'all'}
            icon={
              <>
                <Icon name="inbox" />
                {unread ? <i className="unread-mark" /> : null}
              </>
            }
            label={t('rail.everywhere')}
            more={unread}
            pair={<Count value={everywhere} tone="you" hold />}
            onPress={() => onGo({ view: 'projects' })}
          />
        )}
        {onNew ? (
          <Row
            i={i++}
            className="new"
            icon={<Icon name="plus" />}
            label={t('nav.newItem')}
            onPress={onNew}
          />
        ) : null}
      </nav>
      <div className="rail-label" data-i={i++}>
        {t('phone.boards')}
      </div>
      <nav className="nav">
        {boards.map((b) => (
          <Row
            key={b.name}
            i={i++}
            on={on === `board:${b.name}`}
            icon={
              <>
                <RowIcon icon={b.icon} />
                {b.letter ? <i className="ltr">{b.letter}</i> : null}
              </>
            }
            label={b.name}
            pair={
              <>
                <Count value={b.yours} tone="you" hold /> / <Count value={b.open} hold />
              </>
            }
            onPress={() => onGo({ view: 'board', board: b.name })}
          />
        ))}
      </nav>
      {quota}
      <div className="foot">
        <nav className="nav">
          {computer?.(i++)}
          {report?.(i++)}
          <Row i={i++} icon={<Buddy />} label={t('phone.prefs')} onPress={onPrefs} />
        </nav>
        <p className="desk" data-i={i++}>
          <Icon name="sys" />
          <span>{t('phone.desk')}</span>
        </p>
      </div>
    </>
  );
}

type ComputerRowProps = { i: number; on?: boolean; onPress?: () => void };

// The way to «Recursos del equipo», over what was read: there only while the turns are on.
export function ComputerNavRow({
  read,
  i,
  on = false,
  onPress = () => {},
}: ComputerRowProps & { read: ComputerRead }) {
  const { view } = read;
  if (!view || view.state === 'off') return null;
  return (
    <Row
      i={i}
      on={on}
      icon={<Icon name="perf" />}
      label={t('computer.title')}
      pair={besideTitle(view, read.now - read.at) || undefined}
      onPress={onPress}
    />
  );
}

// The way to «Enviar comentario», there only while this computer is invited.
export function ReportNavRow({ i, onPress }: { i: number; onPress: () => void }) {
  if (!useInvited()) return null;
  return <Row i={i} icon={<Icon name="send" />} label={t('report.send')} onPress={onPress} />;
}

// It reads while the sheet is open, never while it is away.
function ComputerRow(props: ComputerRowProps) {
  return <ComputerNavRow read={useComputer(useApp().version)} {...props} />;
}

export function NavSheet() {
  const app = useApp();
  const open = useNavSheet();
  const after = useRef<(() => void) | null>(null);
  // A row takes it away at once; the scrim, Escape or a flick take it down the way it came.
  const [now, setNow] = useState(false);
  const phone = app.phone;
  const view = navOn(app.route) ?? app.route.view;
  const assistant = assistantUnknown(app) ? undefined : app.assistant;
  const where = useWhere();

  // Off the phone there is no sheet to keep open.
  useEffect(() => {
    if (!phone) navSheet.close();
  }, [phone]);

  // Going somewhere else (the back button, a link) puts it away.
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on a change of place
  useEffect(() => navSheet.close(), [view]);

  if (open && now) setNow(false);
  if (!phone) return null;
  const closeNow = (then?: () => void) => {
    after.current = then ?? null;
    setNow(true);
    navSheet.close();
  };
  return (
    <BottomSheet
      open={open}
      instant={now}
      label={t('phone.nav')}
      from={() => document.querySelector('.tabbar [data-tab="panel"]')}
      onClose={navSheet.close}
      onClosed={() => {
        const fn = after.current;
        after.current = null;
        fn?.();
      }}
    >
      <NavBody
        quota={<QuotaLine />}
        // The window opens once the sheet is away, so it names the view under it.
        report={(i) => (
          <ReportNavRow i={i} onPress={() => closeNow(() => void openReport(where()))} />
        )}
        computer={(i) => (
          <ComputerRow
            i={i}
            on={view === 'computer'}
            onPress={() => {
              closeNow();
              app.go({ view: 'computer' });
            }}
          />
        )}
        route={app.route}
        toca={waitingCount(app)}
        everywhere={
          (app.projects?.length ?? 0) > 1
            ? waitingCount(app) + waitingElsewhere(app.projects ?? []).count
            : undefined
        }
        unread={leftOutOf(app.projects ?? [])}
        assistant={assistant}
        boards={boardEntries(app.collections, app.all, app.now)}
        onGo={(to) => {
          closeNow();
          app.go(to);
        }}
        // The capture grows out of the Panel's tab once the sheet is away (a board in view is the
        // board it goes to).
        onNew={
          app.canCapture
            ? () =>
                closeNow(() =>
                  openCapture({
                    ...captureTarget(app.route),
                    from: () => document.querySelector('.tabbar [data-tab="panel"]'),
                  }),
                )
            : undefined
        }
        // Preferences are the shell's: its button sits in the rail, which the phone hides. The
        // pop is pinned to the bottom on the phone (phone.css); it opens once the panel is gone.
        onPrefs={() => closeNow(() => shellUi.set({ prefs: true }))}
      />
    </BottomSheet>
  );
}
