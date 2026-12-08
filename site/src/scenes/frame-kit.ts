// What the frame page of every scene does the same way: it builds the scene's desk from the captured screens and plays
// the scene when the page around it says the scene is on screen. `?still=<screen>` shows one screen and plays
// nothing (the stills of reduced motion); `?speed=<n>` runs the clock n times faster (the tests). A screen the
// capture lacks stops the frame before it shows anything, by name.
import { arrive } from './arrive.ts';
import { SceneRun } from './engine.ts';
import { keepFitted } from './fit-baked.ts';

export type SceneBoot = {
  scene: string;
  steps: readonly string[];
  // the screens the capture wrote, by name, and the ones the scene needs of them
  states: Record<string, unknown>;
  missing: (states: Record<string, unknown>) => string[];
  // the desk before anything has happened, and one screen of it shown at once
  mount: () => void;
  jump: (screen: string) => void;
  // the scene's script, and what plays with it (the assistant's marks draw only while it plays)
  play: (run: SceneRun) => Promise<void>;
  live: (on: boolean) => void;
  // what the tests and the page reach
  expose: Record<string, unknown>;
  // the element the scene watches itself with when it is not embedded
  root: HTMLElement;
  // pages the scene plays in besides its own (a phone in a frame): what they animate holds with the scene
  documents?: Document[];
  // what the page asks of the scene besides the common ones (the talk scene's chips wait for the sentence)
  command?: (data: Record<string, unknown>) => void;
};

const html = document.documentElement;
const params = new URLSearchParams(location.search);
// the page around shows only a part of the frame: `crop` is a desk seen as its thread alone (transparent, on the page's
// own ground), `bare` a phone without its bars, `solo` an object alone on the field (styles/scene-frame.css)
// (`flush`: the bare phone laid on the page's own lanes at x 14 and 28, as wide as the stage: styles/scene-frame.css)
for (const k of ['crop', 'bare', 'solo', 'flush']) if (params.has(k)) html.dataset[k] = '';
const isPartial = () =>
  html.dataset.crop !== undefined ||
  html.dataset.bare !== undefined ||
  html.dataset.solo !== undefined;

export function fail(why: string) {
  html.dataset.sceneError = why;
  console.error(`scene: ${why}`);
}

export function boot(b: SceneBoot) {
  const missing = b.missing(b.states);
  if (missing.length) return fail(`missing:${missing.join(',')}`);
  // (a screen drawn to a width of its own is made to fit the frame it stands in: scenes/fit-baked.ts)
  keepFitted(b.root);

  const still = params.get('still');
  if (still) {
    if (!b.states[still]) return fail(`missing:${still}`);
    b.jump(still);
    html.dataset.sceneState = 'still';
    html.dataset.sceneStill = still;
    return;
  }

  b.mount();
  // A frame that shows only a part of the app waits, hidden, until the page's stage comes into the screen: then it draws in
  // as an app's view does (the page says `arrive`). Alone, it has no one to wait for.
  const embedded = window.parent !== window;
  if (embedded && isPartial()) html.dataset.pending = '';
  // (`arrive` brings in the part of the app a frame shows)
  const speed = Number(params.get('speed') ?? 1);
  const run = new SceneRun({ scene: b.scene, steps: [...b.steps], speed });
  for (const doc of b.documents ?? []) run.watchDocument(doc);
  run.onState((s) => b.live(s === 'playing'));
  const start = () => void run.play((r) => b.play(r));
  Object.assign(window, { __scene: { run, ...b.expose } });

  // The page around says when the scene is seen; alone, the scene watches itself.
  const partial = isPartial();
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.data?.source !== 'otea-page') return;
    if (e.data.cmd === 'visible') run.setVisible(!!e.data.on);
    else if (e.data.cmd === 'pause') run.setHeld(!!e.data.on);
    else if (e.data.cmd === 'replay') {
      run.setHeld(false);
      run.reset();
      b.mount();
      if (partial) arrive(b.root);
      if (partial) b.command?.({ cmd: 'arrive' });
      start();
    } else if (e.data.cmd === 'arrive') {
      if (html.dataset.pending === undefined) return;
      delete html.dataset.pending;
      b.mount();
      arrive(b.root);
      b.command?.(e.data);
    } else if (e.data.cmd === 'theme') html.dataset.theme = e.data.theme;
    else b.command?.(e.data);
  });
  if (!embedded) {
    new IntersectionObserver((es) => run.setVisible(es.some((x) => x.isIntersecting))).observe(
      b.root,
    );
  }
  html.dataset.sceneState = 'ready';
  start();
  run.emit({ type: 'state', state: run.state });
  if (embedded)
    parent.postMessage({ source: 'otea-scene', scene: b.scene, type: 'ready' }, location.origin);
}

// Runs the frame's async start and reports what went wrong on the page, for the tests and the console.
export function guarded(start: () => Promise<void>) {
  start().catch((e) => fail(`error:${e instanceof Error ? e.message : String(e)}`));
}
