// The page's side of every demo: it shows the scene's frame (an iframe) in the way its kind asks, tells the scene when it
// is on screen (it plays only then), follows the steps the scene announces in the hidden list beside it, shows the hint
// only at the moments the visitor is asked to act, and offers a pause that becomes a replay. With reduced motion there is
// no film: the key frames stand one after another.
//
// How a frame stands on the page (`mode`):
//   crop   the talk scene on a desk: the iframe is the whole desk, laid so that only Hablar's thread shows, at scale 1, on
//          the page's own ground, its lanes on the page's (the stage's left edge is set by the lane's x: styles/scene-talk.css)
//   fill   a phone's form: the app's own phone layout, as large as the stage is
//   scale  a whole desk (or a phone) at its own size, scaled to the stage; where the screen is too narrow for the whole
//          desk, the camera looks at a part of it
import './zoom.ts';
import { C } from '../../../ui/src/motion/curves.ts';
import { ownUrl } from './markup.ts';

type Data = {
  id: string;
  kind: 'talk' | 'desk' | 'phone';
  frame: string;
  // the scene's phone form (the app's own phone layout), for a phone's screen; null when the scene has none
  phone: { frame: string; label: string; hint: string; hintTouch: string } | null;
  hint: string;
  hintTouch: string;
  // the steps at which the hint shows
  hintSteps: string[];
  cameras: Record<string, string>;
  regions?: Record<string, { x: number; y: number; w: number; h: number }>;
  stills: { name: string; text: string; camera: string }[];
  poster: string; // the picture of the scene's first frame, without the theme and extension
  frameLabel: string;
  pause: string;
  resume: string;
  beats: string[][];
};

const DESK = { w: 1280, h: 800 };
// Hablar's thread on the desk: its two lanes stand at x 317.5 and 341.5 of the desk, which the page's own lanes meet. The
// thread ends before the column of Historial (x 925).
export const CROP = { x: 301, y: 60, w: 617 };
// where the camera looks on a screen too narrow for the whole desk
const REGIONS: Record<string, { x: number; y: number; w: number; h: number }> = {
  wide: { x: 0, y: 0, w: DESK.w, h: DESK.h },
  list: { x: 262, y: 60, w: 528, h: 740 },
  listwide: { x: 290, y: 60, w: 650, h: 740 },
  sheet: { x: 790, y: 60, w: 490, h: 740 },
};
// Under this the stage is too small to read the whole desk in: the camera looks at a part of it.
const NARROW = '(max-width: 1099px)';
const REDUCED = '(prefers-reduced-motion: reduce)';
// A phone's screen gets the app's own phone layout instead of a crop of the desk (scenes that have that form). From 600 px
// the crop is shown at its own size or larger, which reads (a tablet keeps it); under it, the phone's own layout reads
// better. A phone on its side (the app's own rule, ui/src/styles/phone-media.ts) is wider than that and too short for the
// crop. The talk scene goes to its phone form earlier, under 1100.
const PHONE_FORM = '(max-width: 599px), (max-height: 500px) and (pointer: coarse)';
const PHONE = { w: 390, h: 720 };
// Under 600 the page's lanes run straight at x 14 and 28 and the first demo's thread stands on them (nothing of the app's own
// lanes is drawn there); every other demo is a framed panel at the real width of the stage.
const FLUSH = '(max-width: 599px)';

for (const section of document.querySelectorAll<HTMLElement>('section.scene[data-scene]')) {
  const data = JSON.parse(
    document.getElementById(`${section.dataset.scene}-data`)?.textContent ?? '{}',
  ) as Data;
  mount(section, data);
}

function mount(section: HTMLElement, d: Data) {
  const stage = section.querySelector<HTMLElement>('[data-stage]') as HTMLElement;
  const win = section.querySelector<HTMLElement>('[data-win]') as HTMLElement;
  const still = section.querySelector<HTMLElement>('[data-stills]') as HTMLElement;
  const beats = [...section.querySelectorAll<HTMLElement>('[data-beat]')];
  const replay = section.querySelector<HTMLButtonElement>('[data-replay]') as HTMLButtonElement;
  const hint = section.querySelector<HTMLElement>('[data-hint]') as HTMLElement;
  const pause = section.querySelector<HTMLButtonElement>('[data-pause]') as HTMLButtonElement;
  const pauseText = pause.querySelector<HTMLElement>('[data-pause-text]') as HTMLElement;
  const pauseIcon = pause.querySelector<SVGElement>('[data-pause-icon] path') as SVGElement;
  const reduced = matchMedia(REDUCED);
  const narrow = matchMedia(NARROW);
  // there is no cursor and no «click» on a touch screen: the hint says tap, and that the scene goes on alone
  const coarse = matchMedia('(pointer: coarse)');
  const hintBox = hint.querySelector<HTMLElement>('[data-hint-text]') ?? hint;
  // which form of the scene this screen gets: a phone's own layout, or the desk. A device builds only that one.
  const phoneMedia = matchMedia(d.kind === 'talk' ? NARROW : PHONE_FORM);
  // (the third demo has one frame for both: a phone's screen is the phone itself, with no outline, but the same page)
  const formNow = (): 'phone' | 'desk' =>
    (d.phone || d.kind === 'phone') && phoneMedia.matches ? 'phone' : 'desk';
  let form = formNow();
  // `real`: the second demo's desk on a screen that holds it, laid out at the panel's own size, at scale 1: it is the app's
  // responsive page in a window of that size, and what does not fit is below its own fold, as in a short window
  const mode = (): 'crop' | 'fill' | 'real' | 'scale' =>
    form === 'phone' || d.kind === 'phone'
      ? 'fill'
      : d.kind === 'talk'
        ? 'crop'
        : narrow.matches
          ? 'scale'
          : 'real';
  // The first demo's frame shows only a part of the app, and the third's an object alone on the field: the page tells the
  // frame, which then paints nothing of its own ground (styles/scene-frame.css)
  // (on a phone under 600 the first demo's thread is laid on the page's own lanes, at x 14 and 28: `flush`, styles/scene-frame.css)
  const flush = matchMedia(FLUSH);
  const flushNow = () => d.kind === 'talk' && formNow() === 'phone' && flush.matches;
  const query = () =>
    d.kind === 'talk'
      ? form === 'phone'
        ? flushNow()
          ? '?bare&flush'
          : '?bare'
        : '?crop'
      : d.kind === 'phone'
        ? '?solo'
        : '';
  const frameUrl = () => (form === 'phone' && d.phone ? d.phone.frame : d.frame) + query();
  const frameLabel = () => (form === 'phone' && d.phone ? d.phone.label : d.frameLabel);
  const setHint = () => {
    const say = form === 'phone' && d.phone ? d.phone : d;
    hintBox.textContent = coarse.matches ? say.hintTouch : say.hint;
  };
  setHint();
  coarse.addEventListener('change', setHint);
  const origin = location.origin;
  const regionsOf = { ...REGIONS, ...d.regions };

  let linkTimer = 0;
  let frame: HTMLIFrameElement | null = null;
  let near = false; // the stage has come near the screen once
  let arrived = false; // and into it: the thread draws in as an app's list does
  let ready = false; // the frame has said it is ready
  let built = false; // and the frame (or the stills) have been made
  let on = false; // the stage is on screen
  let held = false; // the visitor paused the film
  let camera = 'wide';
  let frames: { el: HTMLIFrameElement; box: HTMLElement; camera: string }[] = [];
  let poster: HTMLImageElement | null = null;
  const lazies: IntersectionObserver[] = [];

  const post = (f: HTMLIFrameElement | null, msg: Record<string, unknown>) =>
    f?.contentWindow?.postMessage({ source: 'otea-page', ...msg }, origin);
  const theme = () => document.documentElement.dataset.theme ?? 'dark';

  // The film can be stopped and let go on (WCAG 2.2.2): a round control beside the words, kept while it plays.
  const showPause = (on: boolean) => {
    pause.hidden = !on;
    held = false;
    syncPause();
  };
  const syncPause = () => {
    pauseText.textContent = held ? d.resume : d.pause;
    pauseIcon.setAttribute('d', held ? 'M8 5.5v13l10-6.5z' : 'M9 5.5v13M15 5.5v13');
    pause.dataset.held = String(held);
  };

  // the size a frame is made at (CSS px), and how it is laid on its box
  const sizeOf = (box: HTMLElement) => {
    const m = mode();
    if (m === 'crop') return { w: DESK.w, h: Math.max(1, box.clientHeight) + CROP.y };
    if (m === 'fill' || m === 'real')
      return { w: Math.max(1, box.clientWidth), h: Math.max(1, box.clientHeight) };
    return form === 'phone' ? PHONE : DESK;
  };
  // the frame, laid on a box: the whole desk, or the region the camera looks at
  const fit = (f: HTMLElement, box: HTMLElement, cam: string, animate: boolean) => {
    const W = box.clientWidth;
    const H = box.clientHeight;
    if (!W || !H) return;
    const m = mode();
    // the picture of a frame that shows only a part is that part: it fills the stage, pixel for pixel, from its corner
    if (f instanceof HTMLImageElement && m !== 'scale') {
      // (a picture of a phone's screen, taken at 390 wide, in a panel a little narrower than that: it is the panel's size, the
      // way the frame that replaces it is laid out, and not a crop of it)
      const panel = m === 'fill' && d.kind !== 'talk';
      Object.assign(f.style, {
        width: '100%',
        height: '100%',
        // (the desk's picture is the whole desk at its widest: it fills the stage's width, from its top)
        objectFit: m === 'real' || panel ? 'cover' : 'none',
        objectPosition: '0 0',
        transform: 'none',
      });
      return;
    }
    const sz = sizeOf(box);
    f.style.width = `${sz.w}px`;
    f.style.height = `${sz.h}px`;
    // (the page that reads where a pressed control is (spine/talk.ts) takes the frame's laid size from its width)
    if (f instanceof HTMLIFrameElement) f.width = String(sz.w);
    let to: string;
    if (m === 'real') {
      to = 'none';
      box.dataset.look = 'wide';
    } else if (m === 'crop') {
      // scale 1: the thread's own pixels, the part of the desk left of it and above it out of the box
      to = `translate(${-CROP.x}px, ${-CROP.y}px)`;
      box.dataset.look = 'crop';
    } else if (m === 'fill') {
      to = 'none';
      box.dataset.look = 'phone';
    } else {
      // a phone's form is the whole of its frame, with no camera (and no crop to soften)
      const look = form === 'phone' ? 'wide' : narrow.matches ? cam : 'wide';
      const r =
        form === 'phone'
          ? { x: 0, y: 0, w: PHONE.w, h: PHONE.h }
          : (regionsOf[look] ?? REGIONS.wide);
      if (!r) return;
      // the page's CSS softens the edges of a cropped look, so a crop never cuts a word in two
      box.dataset.look = look;
      const s = Math.min(W / r.w, H / r.h);
      const tx = (W - r.w * s) / 2 - r.x * s;
      const ty = (H - r.h * s) / 2 - r.y * s;
      to = `translate(${tx}px, ${ty}px) scale(${s})`;
    }
    if (animate && f.style.transform && f.style.transform !== to && !reduced.matches) {
      f.animate([{ transform: f.style.transform }, { transform: to }], {
        duration: 820,
        easing: C.glide,
      });
    }
    f.style.transform = to;
  };
  const refit = (animate = false) => {
    for (const x of frames) fit(x.el, x.box, x.camera, animate);
    if (poster) fit(poster, stage, Object.values(d.cameras)[0] ?? 'wide', false);
  };

  // The scene's first frame as a picture, put on the stage when the stage comes into the screen before the frame is
  // ready, so the visitor never sees an empty stage while the frame's code loads (on a phone that waits for the intro to
  // end). It is laid exactly as the frame is, and it goes when the frame has faded in over it.
  const posterSrc = () =>
    `${d.poster}-${theme()}${form === 'phone' ? '-phone' : ''}.${d.kind === 'desk' ? 'jpg' : 'png'}`;
  const showPoster = () => {
    if (poster || ready || reduced.matches) return;
    const img = document.createElement('img');
    img.className = 'scene-poster';
    img.alt = '';
    img.decoding = 'async';
    img.src = ownUrl(posterSrc());
    poster = img;
    win.append(img);
    refit();
  };
  const dropPoster = () => {
    const img = poster;
    if (!img) return;
    poster = null;
    setTimeout(() => img.remove(), reduced.matches ? 0 : 520);
  };

  // `src` is left out for a frame that waits to come near the screen (a still of reduced motion)
  const make = (src: string | null, label: string) => {
    const f = document.createElement('iframe');
    f.className = 'scene-frame';
    f.title = label;
    f.setAttribute('loading', 'eager');
    f.addEventListener('load', () => {
      f.classList.add('on');
      if (d.kind === 'desk') dropPoster();
    });
    if (src) f.src = ownUrl(src);
    return f;
  };

  // beats: the list the scene lights says where the scene is (for a screen reader, and for the tests)
  let doneBeat = -1;
  const lightBeat = (i: number) => {
    for (const [n, el] of beats.entries()) {
      el.dataset.state = n < i ? 'done' : n === i ? 'now' : 'next';
      if (n === i) el.setAttribute('aria-current', 'step');
      else el.removeAttribute('aria-current');
    }
    doneBeat = i;
  };

  const live = () => {
    const keep = poster; // the picture stays under the frame until the frame has loaded
    teardown();
    if (keep) win.append(keep);
    section.dataset.mode = 'film';
    showPause(true);
    camera = Object.values(d.cameras)[0] ?? 'wide';
    const f = make(frameUrl(), frameLabel());
    frame = f;
    win.append(f);
    frames = [{ el: f, box: stage, camera }];
    refit();
    f.addEventListener('load', () => post(f, { cmd: 'theme', theme: theme() }));
    lightBeat(-1);
  };

  const stills = () => {
    teardown();
    section.dataset.mode = 'stills';
    showPause(false);
    for (const s of d.stills) {
      const fig = document.createElement('figure');
      fig.className = 'scene-still';
      const box = document.createElement('div');
      box.className = 'scene-stage';
      const w = document.createElement('div');
      w.className = 'scene-win';
      const f = make(null, `${frameLabel()} ${s.text}`);
      w.append(f);
      box.append(w);
      const cap = document.createElement('figcaption');
      cap.textContent = s.text;
      fig.append(box, cap);
      still.append(fig);
      frames.push({ el: f, box, camera: s.camera });
      f.addEventListener('load', () => post(f, { cmd: 'theme', theme: theme() }));
      // each still is built when it comes near the screen, not all three at once
      const lazy = new IntersectionObserver(
        (es) => {
          if (!es.some((x) => x.isIntersecting)) return;
          lazy.disconnect();
          f.src = ownUrl(
            `${frameUrl().replace(/\?.*$/, '')}?still=${s.name}${query().replace('?', '&')}`,
          );
        },
        { rootMargin: '300px 0px' },
      );
      lazy.observe(box);
      lazies.push(lazy);
    }
    refit();
  };

  function teardown() {
    for (const l of lazies.splice(0)) l.disconnect();
    frame = null;
    ready = false;
    frames = [];
    win.replaceChildren();
    still.replaceChildren();
    replay.hidden = true;
    pause.hidden = true;
  }

  // what the scene tells the page
  addEventListener('message', (e) => {
    if (e.origin !== origin || e.data?.source !== 'otea-scene' || e.data.scene !== d.id) return;
    if (e.source !== frame?.contentWindow) return;
    const m = e.data as { type: string; step?: string; state?: string };
    if (m.type === 'ready') {
      ready = true;
      stage.dataset.ready = '';
      post(frame, { cmd: 'visible', on });
      post(frame, { cmd: 'theme', theme: theme() });
      if (arrived) post(frame, { cmd: 'arrive' });
      if (held) post(frame, { cmd: 'pause', on: true });
      // the frame's own thread stands in the picture's place once it can be drawn in
      if (d.kind !== 'desk') dropPoster();
    } else if (m.type === 'step' && m.step) {
      const i = d.beats.findIndex((steps) => steps.includes(m.step as string));
      if (i >= 0 && i !== doneBeat) lightBeat(i);
      hint.hidden = !d.hintSteps.includes(m.step);
      // the third demo's line of blue is drawn last, when the phone is
      if (d.kind === 'phone') {
        clearTimeout(linkTimer);
        if (m.step === 'qr') section.removeAttribute('data-linked');
        else if (m.step === 'camera')
          linkTimer = window.setTimeout(() => section.setAttribute('data-linked', ''), 1250);
      }
      const cam = d.cameras[m.step];
      if (cam && cam !== camera) {
        camera = cam;
        if (frames[0]) frames[0].camera = cam;
        if (narrow.matches) refit(true);
      }
    } else if (m.type === 'state') {
      section.dataset.state = m.state ?? '';
      if (m.state === 'done') {
        lightBeat(d.beats.length);
        pause.hidden = true;
        replay.hidden = false;
        hint.hidden = true;
      }
    }
  });
  // How much of the stage must be in the screen for the demo to play: 60 % of it, or of the screen under the bar when the stage
  // is taller than that (so a demo that fills the screen can always be reached).
  const needOf = () => {
    const bar = document.querySelector('.bar')?.getBoundingClientRect().height ?? 0;
    const room = Math.max(1, innerHeight - bar);
    return Math.min(0.6, (0.92 * room) / Math.max(1, stage.getBoundingClientRect().height));
  };
  // Pressing play is the visitor asking for the demo: it plays though most of it is not in the screen (a control under a tall
  // stage is reached with the stage half out of it); it stops again at the next change of what is in the screen.
  const asked = () => {
    if (on) return;
    on = true;
    post(frame, { cmd: 'visible', on });
  };
  // Watching again brings the stage into the screen, if most of it is not there: the replay is for being seen.
  const bring = () => {
    const bar = document.querySelector('.bar')?.getBoundingClientRect().height ?? 0;
    const r = stage.getBoundingClientRect();
    const shown = Math.min(r.bottom, innerHeight) - Math.max(r.top, bar);
    if (shown / Math.max(1, r.height) >= needOf()) return;
    const room = Math.max(1, innerHeight - bar);
    scrollTo({
      top: scrollY + r.top - bar - Math.max(0, (room - r.height) / 2),
      behavior: reduced.matches ? 'auto' : 'smooth',
    });
  };
  pause.addEventListener('click', () => {
    held = !held;
    syncPause();
    if (!held) asked();
    post(frame, { cmd: 'pause', on: held });
  });
  replay.addEventListener('click', () => {
    bring();
    replay.hidden = true;
    showPause(true);
    hint.hidden = true;
    camera = d.cameras[Object.keys(d.cameras)[0] ?? ''] ?? 'wide';
    if (frames[0]) frames[0].camera = camera;
    refit();
    lightBeat(-1);
    post(frame, { cmd: 'replay' });
  });

  // The frame is made when the stage comes near the screen, and plays only while it is on it. On a phone the intro is
  // still playing when the visitor scrolls here: the frame (the desk's code, the biggest cost of the page) waits until
  // the intro is over or skipped, so the two do not compete for the phone.
  const intro = document.getElementById('stage');
  // (it starts once the fonts are in, so «not over yet» is anything but done; a page whose intro never
  // runs does not wait for ever)
  let introGaveUp = false;
  setTimeout(() => {
    introGaveUp = true;
    build();
  }, 15000);
  const introPlaying = () =>
    !introGaveUp && narrow.matches && !reduced.matches && !!intro && intro.dataset.intro !== 'done';
  const build = () => {
    if (near && !built && d.kind === 'desk') showPoster();
    if (!near || built || introPlaying()) return;
    built = true;
    reduced.matches ? stills() : live();
    // (the stage came into the screen before the frame could be made, the intro was still playing: its picture stands in now)
    if (arrived && d.kind !== 'desk' && !reduced.matches) showPoster();
  };
  new IntersectionObserver(
    (es) => {
      if (es.some((x) => x.isIntersecting)) near = true;
      build();
    },
    // (on a phone the demos are close to each other, and a demo's code is not paid for while the reader is still at the one before)
    { rootMargin: innerWidth < 600 ? '260px 0px' : '600px 0px' },
  ).observe(stage);
  // The stage comes into the screen: its thread draws in as an app's list does (the lanes are the page's, the rows
  // resolve). A frame that is not ready yet is covered by its picture until it is.
  new IntersectionObserver(
    (es) => {
      if (!es.some((x) => x.isIntersecting) || arrived) return;
      arrived = true;
      if (frame && ready) post(frame, { cmd: 'arrive' });
      else if (d.kind !== 'desk' && built) showPoster();
    },
    { rootMargin: '0px 0px -12% 0px' },
  ).observe(stage);
  if (intro)
    new MutationObserver(build).observe(intro, {
      attributes: true,
      attributeFilter: ['data-intro'],
    });
  // A demo plays only once most of it is in the screen (so the visitor sees it begin, and two demos never play at once): 60 %
  // of it, or of the screen under the bar when the demo is taller than that.
  new IntersectionObserver(
    (es) => {
      const e = es[es.length - 1];
      if (!e) return;
      const now = e.isIntersecting && e.intersectionRatio >= needOf() - 0.001;
      if (now === on) return;
      on = now;
      post(frame, { cmd: 'visible', on });
    },
    { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
  ).observe(stage);

  new ResizeObserver(() => refit()).observe(stage);
  narrow.addEventListener('change', () => {
    refit();
    build();
  });
  // A screen that turns (a phone on its side, a window made narrower) may need the other form: the one it had goes, and
  // the one it needs is built (nothing of the other is loaded before that).
  let flushed = flushNow();
  const turn = () => {
    if (formNow() === form && flushNow() === flushed) return;
    flushed = flushNow();
    form = formNow();
    setHint();
    const was = built;
    built = false;
    poster = null;
    delete section.dataset.state;
    delete stage.dataset.ready;
    hint.hidden = true;
    if (was) teardown();
    else win.replaceChildren();
    build();
  };
  phoneMedia.addEventListener('change', turn);
  flush.addEventListener('change', turn);
  reduced.addEventListener('change', () => {
    if (!built) return;
    reduced.matches ? stills() : live();
  });
  // The frame is the page's own origin, so its theme is set in the same turn as the page's: the app's theme circle
  // (header.ts) then sweeps over the new frame too, and the scene is not reloaded or restarted. A message follows
  // for the frame's own listeners (the orb), and covers a frame that is not reachable.
  new MutationObserver(() => {
    for (const x of frames) {
      try {
        const html = x.el.contentDocument?.documentElement;
        if (html) html.dataset.theme = theme();
      } catch {}
      post(x.el, { cmd: 'theme', theme: theme() });
    }
    if (poster) poster.src = ownUrl(posterSrc());
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
