// The frame of the handoff scene: a page of its own (/scene/handoff/) that the landing shows in an
// iframe at the desk's real size, so the app's styles (and their media queries) see a desk and not the
// landing's column. The way every frame boots is src/scenes/frame-kit.ts.
import { Desk, type Frames } from '../desk.ts';
import { boot, guarded } from '../frame-kit.ts';
import { missingStates } from './manifest.mjs';
import { play, STEPS } from './scene.ts';

guarded(async () => {
  const lang = document.documentElement.lang === 'en' ? 'en' : 'es';
  const frames = (await import(`./frames/${lang}.json`)).default as Frames;
  const root = document.getElementById('root') as HTMLElement;
  const desk = new Desk(root, frames);
  boot({
    scene: 'handoff',
    steps: STEPS,
    states: frames.states,
    missing: missingStates,
    mount: () => desk.mount('working'),
    jump: (name) => desk.jump(name),
    play: (run) => play(run, desk),
    live: (on) => desk.orbs.setLive(on),
    expose: { desk },
    root,
  });
});
