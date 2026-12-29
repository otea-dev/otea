import { createRoot } from 'react-dom/client';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource-variable/schibsted-grotesk/wght.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '../../ui/src/styles/tokens.css';
import '../../ui/src/styles/tokens-legacy.css';
import '../../ui/src/styles/base.css';
import '../../ui/src/kit/kit.css';
import '../../ui/src/icons/icons.css';
import '../../ui/src/styles/frame.css';
import '../../ui/src/styles/lanes.css';
import '../../ui/src/styles/pops.css';
import '../../ui/src/styles/shell.css';
import '../../ui/src/styles/rail.css';
import '../../ui/src/styles/prefs.css';
import '../../ui/src/styles/toca.css';
import '../../ui/src/styles/agents.css';
import '../../ui/src/styles/board.css';
import '../../ui/src/styles/pasos.css';
import '../../ui/src/styles/matrix.css';
import '../../ui/src/styles/table.css';
import '../../ui/src/styles/tray.css';
import '../../ui/src/styles/sheet.css';
import '../../ui/src/styles/detail.css';
import '../../ui/src/styles/board-item.css';
import '../../ui/src/styles/route.css';
import '../../ui/src/styles/evidence.css';
import '../../ui/src/styles/responsive.css';
import '../../ui/src/styles/viewer.css';
import '../../ui/src/styles/review.css';
import '../../ui/src/styles/review-code.css';
import '../../ui/src/styles/review-media.css';
import '../../ui/src/styles/relations.css';
import '../../ui/src/styles/modules.css';
import '../../ui/src/styles/rounds.css';
import '../../ui/src/styles/notes.css';
import '../../ui/src/styles/compare.css';
import '../../ui/src/styles/triage.css';
import '../../ui/src/styles/activity.css';
import '../../ui/src/styles/intake.css';
import '../../ui/src/styles/projects.css';
import '../../ui/src/styles/performance.css';
import '../../ui/src/styles/hablar.css';
import '../../ui/src/styles/bandeja.css';
import '../../ui/src/styles/pairing.css';
import '../../ui/src/styles/brief.css';
import '../../ui/src/styles/empty.css';
import '../../ui/src/styles/studio.css';
import '../../ui/src/styles/studio-preview.css';
import '../../ui/src/styles/studio-home.css';
import '../../ui/src/styles/orb.css';
import '../../ui/src/styles/phone.css';
import '../../ui/src/styles/offline.css';
import '../../ui/src/styles/studio-editor.css';
import '../../ui/src/styles/studio-pair.css';
import '../../ui/src/styles/board-review.css';
import '../../ui/src/styles/topics.css';
import '../../ui/src/styles/scrollbar.css';
import '../../ui/src/styles/update.css';
import '../../ui/src/styles/touch.css';
import '../../ui/src/styles/room.css';
import '../../ui/src/styles/moments.css';
import '../../ui/src/styles/guide.css';
import '../../ui/src/styles/item-v2.css';
import '../../ui/src/styles/item-v2-bar.css';
import '../../ui/src/styles/voice.css';
import '../../ui/src/styles/link.css';
import '../../ui/src/styles/live.css';
import '../../ui/src/styles/mark.css';
import '../../ui/src/styles/project-switch.css';
import { useSyncExternalStore } from 'react';
import { Shell } from '../../ui/src/App.tsx';
import { AppTestProvider } from '../../ui/src/app/context.tsx';
import { workspace } from '../../ui/src/app/workspace.ts';
import { assistantPanel } from '../../ui/src/assistant/panel.ts';
import { startLanguage } from '../../ui/src/i18n/i18n.ts';
import { trackModality } from '../../ui/src/kit/input-modality.ts';
import { keepFocus } from '../../ui/src/kit/pop/keep-focus.ts';
import { toast } from '../../ui/src/kit/pop/toast.tsx';
import { applyMotionPref } from '../../ui/src/motion/reduced.ts';
import { applyChoice, loadChoice } from '../../ui/src/theme-dom.ts';
import { installDictation } from '../../ui/src/voice/controller.ts';
import { openMic } from '../../ui/src/voice/recorder.ts';
import { mounted, seated, watchSeats } from '../../ui/src/voice/seats.ts';
import { harnessApp } from './app.ts';
import { linkScene } from './link-scene.ts';
import { installLinkFetch, linkShellScene } from './link-shell-scenes.ts';
import {
  appOf,
  bump,
  chatCase,
  db,
  guideState,
  installFetch,
  scene,
  setAway,
  setElsewhere,
  subscribe,
  version,
} from './scenes.ts';

// The desk's real shell over fixture data (scenes.ts), for the toast check (run.mjs): the layout and
// the CSS are the product's own, the server is a fetch stub. Not part of the product.
applyChoice(loadChoice());
applyMotionPref();
startLanguage();
keepFocus();
trackModality();

const params = new URLSearchParams(window.location.search);
// `ear=fake` (dictation-check.mjs): dictation with a model that is there and always hears the same,
// over the real microphone and the real on-screen rule.
if (params.get('ear') === 'fake')
  installDictation({
    seats: { seated, mounted, watch: watchSeats },
    engine: {
      load: async () => undefined,
      transcribe: async () => 'mundo entero.',
      release: () => undefined,
    },
    mic: openMic,
    hold: async () => undefined,
    alive: async () => null,
    held: async () => ({ bytes: 1, total: 1, complete: true }),
    download: async () => undefined,
    remove: async () => undefined,
    online: () => true,
    storage: localStorage,
  });
const name = params.get('scene') ?? 'hablar';
const phone = params.get('phone') === '1';
const shell = linkShellScene(name);
scene(shell?.over ?? name, phone, Number(params.get('n')) || 0);
// `away=1`: the assistant is offline, with what waits for it (the connection's steps).
if (params.get('away') === '1') setAway(true);
// `elsewhere=30`: what waits in other projects, as the project pill's corner count.
setElsewhere(Number(params.get('elsewhere')) || 0);
// The guide's cases (guide-check.mjs): what the server keeps of it. `seen=a,b` moments already seen,
// `off=1` the guide off, `updated=1` a computer that had projects in use, `paired=1` a phone paired,
// `ask=1` a computer that is still to be asked whether to keep the guides.
if (name.startsWith('guide-') || params.get('off') === '1')
  guideState(
    (params.get('seen') ?? '').split(',').filter(Boolean),
    params.get('off') !== '1',
    params.get('updated') === '1',
    params.get('paired') === '1',
    name === 'guide-space',
    params.get('ask') === '1',
    // The page's scene has a rule listed too: its «Mostrarme dónde» is offered.
    name === 'guide-rules' || name === 'guide-page',
  );
// `door=1`: an agent has taken a task and no phone is paired, as the server says it, so the rail's foot
// holds the phone's door beside the gear.
const doorOffer =
  params.get('door') === '1'
    ? { phoneOffer: { paired: false as const, taken: true, notices: false } }
    : {};
// `case=notes|pill|list|many`: the chat's cases (chat-check.mjs).
chatCase(params.get('case') ?? '');
installFetch();
if (shell) installLinkFetch(shell);
// `link=<state>`: Otea holds the assistant (link-scene.ts, link-talk-check.mjs).
const talk = linkScene(params.get('link'));
// The check opens the assistant's panel when a case needs it, after the first-run note is put away.
(window as unknown as { openPanel: () => void }).openPanel = assistantPanel.open;
// An agent's sheet beside the list, opened as the rail's agents menu opens it.
(window as unknown as { openAgent: (name: string) => void }).openAgent = (name) =>
  workspace.set({ agent: name });
// A toast raised from the page the check drives (probe.mjs), as the product raises its own.
(window as unknown as { raiseToast: typeof toast }).raiseToast = toast;

// The desk's bar as the check wants it (topbar.mjs): the project's name, how many agents work and
// what waits in other projects, changed while the page stands.
type Bar = { name: string; working: number; elsewhere: number };
let bar: Bar | undefined;
(window as unknown as { setBar: (b: Bar) => void }).setBar = (b) => {
  bar = b;
  setElsewhere(b.elsewhere);
  bump();
};
function barred(app: ReturnType<typeof appOf>): ReturnType<typeof appOf> {
  if (!bar) return app;
  const { name, working } = bar;
  const agents = Array.from({ length: working }, (_, i) => ({
    name: `agente-de-cambios-${i + 1}`,
    harness: 'claude-code',
    holding: ['CAM-1'],
    lastSeen: new Date(db().now).toISOString(),
    live: true,
    status: 'working',
    profile: null,
  }));
  return {
    ...app,
    project: { id: 'hm', name, icon: null },
    agents: agents as unknown as ReturnType<typeof appOf>['agents'],
    ...(app.projects
      ? { projects: app.projects.map((p) => (p.current ? { ...p, name } : p)) }
      : {}),
  };
}

function Harness() {
  useSyncExternalStore(subscribe, version);
  const app = barred(appOf());
  app.short = window.matchMedia('(max-height: 700px)').matches;
  return (
    <AppTestProvider
      value={harnessApp(db().now, { ...app, ...shell?.app(app), ...doorOffer, ...talk() })}
    >
      <Shell />
    </AppTestProvider>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<Harness />);
