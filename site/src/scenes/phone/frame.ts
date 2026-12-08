// The frame of the «desk to phone» scene (/scene/phone/): the desk's pairing dialog alone on the field, and the phone in a
// frame of its own (/scene/phone/screen/, 390 px wide, so the app's styles see a phone), drawn out of the dialog's line when
// the phone scans the code. The way every frame boots is src/scenes/frame-kit.ts.
import { C } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { Desk, type DeskState } from '../desk.ts';
import { boot, fail, guarded } from '../frame-kit.ts';
import { Camera } from './camera.ts';
import { missingStates } from './manifest.mjs';
import { play, STEPS } from './scene.ts';
import type { PhoneScreen } from './screen.ts';

// The phone's page is ready once it says so; a phone that never comes stops the frame, by name.
function phoneOf(frame: HTMLIFrameElement): Promise<PhoneScreen> {
  return new Promise((ok, no) => {
    const t0 = performance.now();
    const look = () => {
      const w = frame.contentWindow as (Window & { __phone?: PhoneScreen }) | null;
      if (w?.__phone && frame.contentDocument?.documentElement.dataset.phoneReady)
        return ok(w.__phone);
      if (performance.now() - t0 > 15000) return no(new Error('missing:phone frame'));
      setTimeout(look, 40);
    };
    look();
  });
}

guarded(async () => {
  const lang = document.documentElement.lang === 'en' ? 'en' : 'es';
  const capture = (await import(`./frames/${lang}.json`)).default as {
    desk: { skeleton: string; states: Record<string, DeskState> };
    phone: { states: Record<string, unknown> };
  };
  const missing = missingStates(capture);
  if (missing.length) return fail(`missing:${missing.join(',')}`);
  const root = document.getElementById('root') as HTMLElement;
  const world = document.getElementById('world') as HTMLElement;
  const box = document.getElementById('phone') as HTMLElement;
  const frame = document.getElementById('phone-frame') as HTMLIFrameElement;
  const phone = await phoneOf(frame);
  const phoneDoc = frame.contentDocument as Document;
  const desk = new Desk(
    root,
    { lang, source: 'capture', skeleton: capture.desk.skeleton, states: capture.desk.states },
    { layer: true },
  );
  const camera = new Camera(world, box);

  // the phone's page follows the theme of this one
  const theme = () => {
    phoneDoc.documentElement.dataset.theme = document.documentElement.dataset.theme ?? 'dark';
  };
  new MutationObserver(theme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  theme();

  const onDesk = (name: string) => name in capture.desk.states;
  boot({
    scene: 'phone',
    steps: STEPS,
    states: { ...capture.desk.states, ...capture.phone.states },
    // the manifest reads the capture whole, split by where each screen lies
    missing: () => [],
    mount: () => {
      desk.mount('qr');
      phone.show('pair');
      camera.set('desk');
    },
    jump: (name) => {
      desk.mount('qr');
      if (onDesk(name)) {
        phone.show('pair');
        camera.set('desk');
      } else {
        phone.show(name);
        camera.set('phone');
      }
    },
    play: (run) => play(run, { phone, camera }),
    live: (on) => {
      desk.orbs.setLive(on);
      phone.live(on);
    },
    documents: [phoneDoc],
    // the page's stage comes into the screen: the dialog is drawn on the dots, hanging from its line (the app's own way for a
    // dialog to come in)
    command: (m) => {
      if (m.cmd !== 'arrive' || reduced()) return;
      world.querySelector<HTMLElement>('#layer .dialog')?.animate(
        [
          { clipPath: 'inset(0 0 100% 0)', opacity: 0.4 },
          { clipPath: 'inset(0 0 0 0)', opacity: 1 },
        ],
        { duration: 460, easing: C.glide, fill: 'backwards' },
      );
    },
    expose: { desk, phone, camera },
    root: world,
  });
});
