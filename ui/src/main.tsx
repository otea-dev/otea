import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource-variable/schibsted-grotesk/wght.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import { App } from './App.tsx';
import { currentProjectId, homeTarget, rememberProject } from './base.ts';
import { PageBoundary } from './components/PageBoundary.tsx';
import { PairScreen } from './components/PairScreen.tsx';
import { holdsWords } from './components/review/unsent.ts';
import { watchPageFaults } from './faults.ts';
import { applyGround } from './ground.ts';
import { startLanguage } from './i18n/i18n.ts';
import { sweepKept, wipeIfUnpaired } from './kept-device.ts';
import { trackModality } from './kit/input-modality.ts';
import { keepFocus } from './kit/pop/keep-focus.ts';
import { applyMotionPref } from './motion/reduced.ts';
import { startPushCheck } from './notify/push-client.ts';
import { announceFlushed, announceUpdated } from './offline/announce.ts';
import { startMarks } from './offline/marks-queue.ts';
import { reloadOnPreloadError } from './offline/preload-error.ts';
import { startQueue } from './offline/queue-store.ts';
import { startShell } from './offline/register.ts';
import { watchServerVersion } from './offline/update-watch.ts';
import { providedUpdater } from './offline/updater.ts';
// Every stylesheet, in the order of SPEC §11: the foundation's, then each slice's.
import './styles/tokens.css';
import './styles/tokens-legacy.css';
import './styles/base.css';
import './kit/kit.css';
import './icons/icons.css';
import './styles/frame.css';
import './styles/lanes.css';
import './styles/pops.css';
import './styles/update.css';
import './styles/shell.css';
import './styles/rail.css';
import './styles/prefs.css';
import './styles/toca.css';
import './styles/agents.css';
import './styles/board.css';
import './styles/pasos.css';
import './styles/matrix.css';
import './styles/table.css';
import './styles/tray.css';
import './styles/sheet.css';
import './styles/detail.css';
import './styles/board-item.css';
import './styles/responsive.css';
import './styles/board-review.css';
import './styles/route.css';
import './styles/evidence.css';
import './styles/viewer.css';
import './styles/review.css';
import './styles/review-code.css';
import './styles/review-media.css';
import './styles/relations.css';
import './styles/modules.css';
import './styles/rounds.css';
import './styles/notes.css';
import './styles/compare.css';
import './styles/triage.css';
import './styles/activity.css';
import './styles/intake.css';
import './styles/projects.css';
import './styles/performance.css';
import './styles/hablar.css';
import './styles/topics.css';
import './styles/scrollbar.css';
import './styles/bandeja.css';
import './styles/pairing.css';
import './styles/brief.css';
import './styles/empty.css';
import './styles/studio.css';
import './styles/studio-preview.css';
import './styles/studio-home.css';
import './styles/orb.css';
import './styles/phone.css';
import './styles/offline.css';
import './styles/studio-editor.css';
import './styles/studio-pair.css';
import './styles/touch.css';
import './styles/room.css';
import './styles/guide.css';
import './styles/item-v2.css';
import './styles/item-v2-bar.css';
import './styles/item-wide.css';
import './styles/moments.css';
import './styles/project-switch.css';
import './styles/voice.css';
import './styles/link.css';
import './styles/computer.css';
import './styles/live.css';
import './styles/mark.css';
import './styles/report.css';
import { watchProjectSwitch } from './projects/switch-cord.ts';
import { applyChoice, loadChoice } from './theme-dom.ts';

// What breaks in this page is kept on the computer, for a report (faults.ts).
watchPageFaults();
watchProjectSwitch();
applyChoice(loadChoice());
applyMotionPref();
applyGround();
startLanguage();
// The focus never drops to the page's body when the control that held it goes (a question
// answered, a move made, a notice closed).
keepFocus();
// A ring is for the keys: a tap or a click draws none (base.css).
trackModality();

// A phone on the LAN that has not paired yet is only served this screen.
const pairing = window.location.pathname === '/pair';

// Every project has its page at /p/<id>/. The installed app opens at `/`, which the PC answers with
// the last project; without the PC the cached page lands here and opens that project itself.
const here = currentProjectId();
if (here !== undefined) rememberProject(here);
const home = !pairing && here === undefined ? homeTarget() : undefined;
if (home !== undefined) window.location.replace(home);

// What was typed and not sent leaves the device after a month, and with its pairing.
void sweepKept();
if (pairing) void wipeIfUnpaired();

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <PageBoundary>{pairing ? <PairScreen /> : <App />}</PageBoundary>
    </StrictMode>,
  );
}

// The installed app over HTTPS: opens without the PC, updates itself, sends what was captured
// offline (offline/). Production builds only: the dev server has no /sw.js.
if (!pairing && import.meta.env.PROD) {
  // A lazy file the page cannot load (an old page whose files went, a file never kept and dropped by
  // the server) is a page that is not the server's: it reloads into the one that runs, once.
  try {
    reloadOnPreloadError(window, window.localStorage, Date.now, holdsWords);
  } catch {
    reloadOnPreloadError(window, undefined, Date.now, holdsWords);
  }
  void startShell(announceUpdated, holdsWords).then(() => {
    const updater = providedUpdater();
    if (updater) watchServerVersion(updater);
  });
  startQueue(announceFlushed);
  startMarks();
  // A subscription this browser lost (Android's block, then allow) is told to the PC (TS-3).
  startPushCheck();
}
