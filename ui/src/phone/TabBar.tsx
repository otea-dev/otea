import type { Ref } from 'react';
import { useApp } from '../app/context.tsx';
import { useWorkspace, type Workspace } from '../app/workspace.ts';
import { calledAssistant } from '../assistant/called.ts';
import { connectIntent } from '../assistant/connect-intent.ts';
import { t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import { assistantUnknown } from '../listening.ts';
import { AssistantOrb } from '../orb/AssistantOrb.tsx';
import { askedOf, connectsOf } from '../orb/orb-state.ts';
import { orbStatusText } from '../orb/orb-words.ts';
import { permitsAsked, waitingCount, waitingRead } from '../pending.ts';
import { useAssistantWorking } from '../progress.ts';
import type { Route } from '../selection.ts';
import { navSheet, useNavSheet } from './nav.ts';
import { useRise } from './rise.ts';
import { useTabLine } from './tab-line.ts';

// The phone's bottom bar: Te toca with what waits for you, the assistant's living mark raised in
// the middle (it opens Hablar: it is Hablar), and Panel, which opens the nav sheet. Nuevo ítem is in
// the Panel and on each board. It is solid and every page ends above it, so nothing floats over
// content. It stands on every page of the project and goes while an item, the new item page or the
// activity drawer takes the screen.

export type Tab = 'hablar' | 'toca' | 'panel';

export function tabBarFor(route: Route, ws: Pick<Workspace, 'intake' | 'activity'>): boolean {
  return !(route.item || ws.intake || ws.activity);
}

// The tab lit for where you are: your lists under Te toca, a board under Panel (it is where the
// boards are).
export function tabOn(route: Route): Tab | null {
  switch (route.view) {
    case 'toca':
    case 'lan':
    case 'atasco':
    case 'triage':
      return 'toca';
    case 'projects':
      return route.list ? null : 'toca';
    case 'hablar':
      return 'hablar';
    case 'board':
    case 'computer':
      return 'panel';
    default:
      return null;
  }
}

// What a new item opens the quick capture on: the board in view, else the capture's own pick.
export function captureTarget(route: Route): { board?: string } {
  return route.view === 'board' ? { board: route.board } : {};
}

export type TabBarViewProps = {
  on: Tab | null;
  toca: number;
  panelOpen: boolean;
  // The assistant's questions waiting for the person (the badge on its button) and its status in
  // words (what the button is described by).
  asked: number;
  status: string;
  // No assistant or it is away (and the computer can be reached): the button says «Conectar asistente».
  connect?: boolean;
  onToca: () => void;
  onHablar: () => void;
  onPanel: () => void;
  ref?: Ref<HTMLElement>;
};

export function TabBarView(p: TabBarViewProps) {
  const cls = (tab: Tab) => (p.on === tab ? 'tab on' : 'tab');
  const current = (tab: Tab) => (p.on === tab ? ('page' as const) : undefined);
  const line = useTabLine(p.on);
  return (
    <nav className="tabbar" aria-label={t('phone.tabs')} ref={p.ref}>
      <button
        type="button"
        className={cls('toca')}
        data-tab="toca"
        aria-current={current('toca')}
        onClick={p.onToca}
      >
        <Icon name="toca" />
        {p.toca > 0 ? <span className="tbadge">{p.toca}</span> : null}
        <span className="lb">{t('phone.toca')}</span>
      </button>
      <button
        type="button"
        className={`${cls('hablar')} orb-btn`}
        data-tab="hablar"
        data-connect={p.connect ? '' : undefined}
        aria-current={current('hablar')}
        aria-label={t(p.connect ? 'orb.connect' : 'orb.open')}
        aria-describedby="tab-assistant-status"
        onClick={p.onHablar}
      >
        <span className="orb-disc">
          <AssistantOrb size={44} />
        </span>
        {p.asked > 0 ? (
          <span className="tbadge" aria-hidden="true">
            {p.asked}
          </span>
        ) : null}
        <span className="lb">{t(p.connect ? 'orb.connect' : 'phone.assistant')}</span>
      </button>
      <span id="tab-assistant-status" hidden>
        {p.status}
      </span>
      <button
        type="button"
        className={cls('panel')}
        data-tab="panel"
        data-guide="prefs"
        aria-current={current('panel')}
        aria-haspopup="dialog"
        aria-expanded={p.panelOpen}
        onClick={p.onPanel}
      >
        <Icon name="panel" />
        <span className="lb">{t('phone.nav')}</span>
      </button>
      <i ref={line} className="tab-line" aria-hidden="true" />
    </nav>
  );
}

export function TabBar() {
  const app = useApp();
  const ws = useWorkspace();
  const open = useNavSheet();
  const working = useAssistantWorking();
  // It rises in with the page that has it and sinks away, mirrored, when an item takes the screen.
  const { mounted, ref } = useRise<HTMLElement>(app.phone && tabBarFor(app.route, ws));
  if (!mounted) return null;
  // The same facts the mark and the rest of the desk read: what the assistant asks is pending's.
  const asked = askedOf(app);
  const unreachable = assistantUnknown(app);
  const connects = connectsOf({ assistant: app.assistant, unreachable });
  return (
    <TabBarView
      ref={ref}
      on={tabOn(app.route)}
      toca={waitingRead(app) ? waitingCount(app) : 0}
      panelOpen={open}
      asked={unreachable ? 0 : asked}
      status={orbStatusText(
        calledAssistant(app),
        asked,
        unreachable,
        working,
        permitsAsked(app.pending),
      )}
      connect={connects}
      onHablar={() => {
        if (connects) connectIntent.want();
        navSheet.close();
        app.go({ view: 'hablar' });
      }}
      onToca={() => {
        navSheet.close();
        app.go({ view: 'toca' });
      }}
      onPanel={navSheet.toggle}
    />
  );
}
