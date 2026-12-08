// The frame of the «one message, several tasks» scene on a phone (/scene/talk/phone/): the app's own phone layout, in a
// page 390 px wide (so the app's styles see a phone, and not the landing's column), built from the screens a phone
// browser showed (scripts/capture-talk.mjs --form phone). It plays the same script as the desk's, step for step, and
// tells the page the same things (src/scenes/frame-kit.ts); only the screens differ.
import { boot, guarded } from '../frame-kit.ts';
import { type ShotFrames, Shots } from '../shots.ts';
import { asTouchScreen } from '../touch-screen.ts';
import { missingStates } from './manifest.mjs';
import { play, REST, STEPS, seed } from './scene.ts';

guarded(async () => {
  const lang = document.documentElement.lang === 'en' ? 'en' : 'es';
  const frames = (await import(`./frames/phone-${lang}.json`)).default as ShotFrames;
  asTouchScreen(document);
  const root = document.getElementById('root') as HTMLElement;
  const shots = new Shots(root, frames);
  boot({
    scene: 'talk',
    steps: STEPS,
    states: frames.states,
    missing: missingStates,
    mount: () => {
      shots.mount(REST);
      seed(shots);
    },
    jump: (name) => shots.jump(name),
    play: (run) => play(run, shots),
    live: (on) => shots.orbs.setLive(on),
    command: (m) => {
      if (m.cmd === 'hold') shots.hold(!!m.on);
      else if (m.cmd === 'reveal') shots.reveal(typeof m.i === 'number' ? m.i : undefined);
    },
    expose: { shots },
    root,
  });
});
