// The frame of the «one message, several tasks» scene (/scene/talk/): the desk at its real size, built from the
// captured screens, in an iframe of the landing. The way every frame boots is src/scenes/frame-kit.ts.
import { boot, guarded } from '../frame-kit.ts';
import { type ShotFrames, Shots } from '../shots.ts';
import { missingStates } from './manifest.mjs';
import { play, REST, STEPS, seed } from './scene.ts';

guarded(async () => {
  const lang = document.documentElement.lang === 'en' ? 'en' : 'es';
  const frames = (await import(`./frames/${lang}.json`)).default as ShotFrames;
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
