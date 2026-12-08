// The frame of the handoff scene on a phone (/scene/handoff/phone/): the app's own phone layout, in a page 390 px wide, so
// the app's styles see a phone. The way every frame boots is src/scenes/frame-kit.ts; the script is phone-scene.ts.
import { Desk, type Frames } from '../desk.ts';
import { boot, guarded } from '../frame-kit.ts';
import { asTouchScreen } from '../touch-screen.ts';
import { missingStates, PHONE_HANDOFF_STATES } from './manifest.mjs';
import { playPhone } from './phone-scene.ts';
import { STEPS } from './scene.ts';

guarded(async () => {
  const lang = document.documentElement.lang === 'en' ? 'en' : 'es';
  const frames = (await import(`./frames/phone-${lang}.json`)).default as Frames;
  asTouchScreen(document);
  const root = document.getElementById('root') as HTMLElement;
  const desk = new Desk(root, frames, { phone: true, layer: true });
  boot({
    scene: 'handoff',
    steps: STEPS,
    states: frames.states,
    missing: (states) => missingStates(states, PHONE_HANDOFF_STATES),
    mount: () => desk.mount('working'),
    jump: (name) => desk.jump(name),
    play: (run) => playPhone(run, desk),
    live: (on) => desk.orbs.setLive(on),
    expose: { desk },
    root,
  });
});
