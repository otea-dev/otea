import { type ReactNode, useEffect } from 'react';
import { AppProvider, useApp } from './app/context.tsx';
import { useFirstOpenLanding } from './app/first-open.ts';
import { useKeepSideways } from './app/keep-pane.ts';
import { ViewHost } from './app/ViewHost.tsx';
import { useWorkspace } from './app/workspace.ts';
import { AssistantHost } from './assistant/AssistantHost.tsx';
import { applyAttention } from './attention-dom.ts';
import { BoardStudio } from './board-studio/BoardStudio.tsx';
import { StudioDialogs } from './board-studio/home/StudioDialogs.tsx';
import { catalogEntries } from './catalog.ts';
import { ActivityDrawer } from './components/ActivityDrawer.tsx';
import { BriefView } from './components/BriefView.tsx';
import { ConnectDialog } from './components/ConnectDialog.tsx';
import { LanPanel, pairingBack } from './components/LanPanel.tsx';
import { ModelPerformance } from './components/ModelPerformance.tsx';
import { CatalogOverview, ModuleIndex, ModulePanel } from './components/ModuleCatalog.tsx';
import { StoredMarkHost } from './components/mark/StoredMarkHost.tsx';
import { ProjectSettings } from './components/ProjectSettings.tsx';
import { SignedOutGate } from './components/SignedOut.tsx';
import { Triage } from './components/Triage.tsx';
import { ComputerPage } from './computer/ComputerPage.tsx';
import { GuideHost } from './guide/GuideHost.tsx';
import { GuidePage } from './guide/GuidePage.tsx';
import { useAttention, useRoute } from './hooks.ts';
import { t, useLanguage } from './i18n/i18n.ts';
import { Dialog } from './kit/pop/Dialog.tsx';
import { cleared, ToastHost } from './kit/pop/toast.tsx';
import { Resizer } from './kit/Resizer.tsx';
import { railBounds } from './kit/resize.ts';
import { Tooltip } from './kit/Tooltip.tsx';
import { LaneDefs } from './lanes/LaneDefs.tsx';
import { useKeepLanguage } from './language-sync.ts';
import { MODULES } from './modules/registry.ts';
import { BrowserNotices } from './notify/BrowserNotices.tsx';
import { useQuestionNotice } from './notify/question-notice.ts';
import { OfflineBar } from './offline/OfflineBar.tsx';
import { waitingRead } from './pending.ts';
import { CaptureSheet } from './phone/CaptureSheet.tsx';
import { DeskOnly, deskOnlyOf } from './phone/DeskOnly.tsx';
import { NavSheet } from './phone/NavSheet.tsx';
import { SearchSheet } from './phone/SearchSheet.tsx';
import { TabBar } from './phone/TabBar.tsx';
import { ProjectDialogs } from './projects/ProjectDialogs.tsx';
import { ProjectGone } from './projects/ProjectGone.tsx';
import { ReportHost } from './report/ReportHost.tsx';
import type { Route } from './selection.ts';
import { PreferencesView } from './shell/PreferencesView.tsx';
import { Rail } from './shell/Rail.tsx';
import { SkipLinks } from './shell/SkipLinks.tsx';
import { Topbar } from './shell/Topbar.tsx';
import { UpdateHost } from './update/UpdateHost.tsx';
import { AllTocaView } from './views/all/AllTocaView.tsx';
import { ProjectsPage } from './views/all/ProjectsPage.tsx';
import { useWayBack, WayBackBar } from './views/all/WayBackBar.tsx';
import { BoardView } from './views/board/BoardView.tsx';
import { DetailHost } from './views/detail/DetailHost.tsx';
import { HablarView } from './views/hablar/HablarView.tsx';
import { RulesPage } from './views/rules/RulesPage.tsx';
import { AtascoRedirect } from './views/toca/AtascoRedirect.tsx';
import { TocaView } from './views/toca/TocaView.tsx';
import { VoiceShell } from './voice/VoiceShell.tsx';

// The app (SPEC §11): AppProvider › the lanes' gradients, the toasts, the tooltip, then .app with
// the topbar, the rail and .main, where the view host shows the route's view, the detail sits
// beside it and the activity drawer slides over it.

// The view's identity: a new key is a new view (the old one leaves, the new one draws in).
export function viewKeyOf(route: Route): string {
  if (route.view === 'board') return `board:${route.board}`;
  if (route.view === 'lan') return route.over ?? 'toca';
  if (route.view === 'studio' && route.page.kind === 'board') return `studio:${route.page.board}`;
  if (route.view === 'projects' && route.list) return 'projects:list';
  return route.view;
}

function Catalog({ name }: { name: string | undefined }) {
  const app = useApp();
  const presets = app.presetsRemote;
  const entries = catalogEntries(MODULES, app.presets);
  const entry = entries.find((candidate) => candidate.name === name);
  return (
    <main className="layout catalog">
      <div className="list-pane">
        <ModuleIndex entries={entries} selected={name} />
      </div>
      <div className="detail-pane">
        <div className="detail-panel raised">
          {name === undefined ? (
            <CatalogOverview presets={presets} />
          ) : entry ? (
            <ModulePanel key={entry.name} entry={entry} presets={presets} />
          ) : (
            <p className="pane-message t-small">{t('app.noModule', { name })}</p>
          )}
        </div>
      </div>
    </main>
  );
}

function View({ route }: { route: Route }): ReactNode {
  const app = useApp();
  // On the phone, the pages that set the project up are on the computer: they say so.
  const desk = app.phone ? deskOnlyOf(route) : null;
  if (desk) return <DeskOnly page={desk} />;
  const settings = () => (
    <ProjectSettings
      version={app.version}
      connection={app.connection}
      canWrite={app.session.canConfigure}
    />
  );
  switch (route.view) {
    case 'lan':
      return route.over === 'settings' ? settings() : <TocaView />;
    case 'toca':
      return <TocaView />;
    case 'atasco':
      return <AtascoRedirect item={route.item} />;
    case 'board':
      return <BoardView board={route.board} />;
    case 'triage':
      return app.session.canWrite ? <Triage /> : <TocaView />;
    case 'projects':
      return route.list ? <ProjectsPage /> : <AllTocaView />;
    case 'settings':
      return settings();
    case 'performance':
      return <ModelPerformance />;
    case 'preferences':
      return <PreferencesView />;
    case 'rules':
      return <RulesPage />;
    case 'guide':
      return <GuidePage />;
    case 'computer':
      return <ComputerPage />;
    case 'hablar':
      return (
        <HablarView
          turn={route.turn}
          bandeja={route.bandeja}
          topic={route.topic}
          rules={route.rules}
        />
      );
    case 'studio':
      return <BoardStudio page={route.page} canWrite={app.session.canConfigure} />;
    case 'modules':
      return <Catalog name={route.name} />;
    case 'brief':
      return <BriefView ids={route.ids} items={app.all} version={app.version} />;
  }
}

// Exported for the toast check's page (scripts/toast-check): the shell over fixture data.
export function Shell() {
  const app = useApp();
  const ws = useWorkspace();
  const { yours: waiting, working } = useAttention(app.all, app.pending);
  const yours = waitingRead(app) ? waiting : 0;
  const projectName = app.project?.name;
  const phone = app.phone;
  useEffect(
    () => applyAttention({ yours, working }, { project: projectName, phone }),
    [yours, working, projectName, phone],
  );
  useQuestionNotice(app.feed, {
    open: app.route.item,
    listed: app.route.view === 'hablar' || app.route.view === 'toca',
    onAnswer: app.openItem,
  });
  // What failed for want of the connection (a note that waits in the queue, a message not sent) is
  // over when the connection is back.
  const online = !app.sync.offline;
  useEffect(() => {
    if (!online) return;
    cleared('queue');
    cleared('offline');
  }, [online]);
  useKeepSideways();
  // A project nobody has set up opens on the assistant view, desk and phone alike.
  useFirstOpenLanding(app.firstOpen);
  const route = app.route;
  const way = useWayBack(app.project?.id, route, app.projects);
  return (
    <>
      <SkipLinks />
      <LaneDefs />
      <div
        className="app"
        data-folded={ws.folded ? '' : undefined}
        data-offline={app.sync.offline ? '' : undefined}
        data-back={way.back ? '' : undefined}
      >
        <Topbar />
        <OfflineBar
          sync={app.sync}
          now={app.now}
          host={window.location.hostname}
          phone={app.phone}
          queues={app.canCapture}
          onRetry={app.retry}
        />
        {way.back ? <WayBackBar back={way.back} close={way.close} /> : null}
        <Rail />
        {app.phone ? null : (
          <Resizer
            at="rail"
            cssVar="--rail-set"
            storeKey="otea.railWidth"
            def={244}
            dir={1}
            label={t('resize.rail')}
            bounds={railBounds}
            hidden={ws.folded}
          />
        )}
        <main className="main">
          <ViewHost
            viewKey={viewKeyOf(route)}
            kind={route.view === 'lan' ? (route.over ?? 'toca') : route.view}
          >
            <View route={route} />
          </ViewHost>
          <DetailHost />
          <ActivityDrawer open={ws.activity} onClose={app.closeActivity} />
          <div className="fxl" />
        </main>
      </div>
      <Dialog
        open={route.view === 'lan'}
        label={t('lan.title')}
        onClose={() => app.go(pairingBack(route))}
      >
        <LanPanel canManage={app.session.canManageDevices} />
      </Dialog>
      <ConnectDialog />
      <ProjectDialogs />
      <ProjectGone />
      <StudioDialogs />
      <AssistantHost />
      <BrowserNotices />
      <TabBar />
      <NavSheet />
      <CaptureSheet />
      <SearchSheet />
      <ToastHost />
      <StoredMarkHost />
      <ReportHost />
      <UpdateHost />
      <GuideHost />
      <VoiceShell />
      <Tooltip />
      <div id="layer" className="layer" />
    </>
  );
}

export function App() {
  // Every word on screen follows the language: a switch renders the whole app again.
  useLanguage();
  useKeepLanguage();
  useRoute();
  return (
    <AppProvider>
      <SignedOutGate>
        <Shell />
      </SignedOutGate>
    </AppProvider>
  );
}
