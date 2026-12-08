// The page's lanes and the work that runs on them.
//
// The two lanes of the hero's conversation do not end there: each is ONE line from the top of the conversation to
// the end of the route. It leaves the conversation under the hero, bends round into the left margin, runs down beside
// what the page says and, where the route says so, the two join in the grey trunk, which runs on to the foot. One
// renderer draws them (spine/layer.ts: a window of the page, two paths, one stroke), so there is no seam to see; the
// intro's conversation keeps its choreography and tells the renderer how far its lines are drawn (`lanes:reach`).
//
// Nodes of the route stand on the lanes in the look of who has the work there (an agent reads the board, the handoff
// comes to you, the gate waits for you, the work rests on the trunk), and one light, the work, moves from node to node
// as the page is read. When it changes hands it is the app's handoff, Plegar. The scenes have nodes of their own in the
// margin beside their stage and follow the scene's steps (`step`, `decision`, `decided`): the handoff scene's task goes
// agent to person, back to an agent with a note, and is approved; the phone scene's work crosses from the desk to the
// phone. The first demo is the conversation itself: its thread stands on the page's own lanes (they bend into the app's
// own under 1100), its nodes and light are the app's, and the page's part is the sentence that leaves it (spine/wow.ts)
// and the light that goes on from it, in ink, to the next demo (spine/talk.ts).
//
// ── The route is declarative ──────────────────────────────────────────────────────────────────────────
// A section (or any element of it) is a node of the route when it says so with data attributes:
//
//   data-spine="id"        this element is a node of the route, named `id`. It stands at the element's top edge, or at
//                          the middle of the first line of the descendant (or the element itself) marked
//                          `data-spine-line` (a title, say).
//   data-hold="you|agents|assistant|closed"
//                          who holds the work at that node (default `you`): it is drawn in the look the app gives that
//                          holder, on that holder's lane (you on the right lane, the others on the left one; closed
//                          work rests on the trunk once the lanes have joined), and the light takes that colour.
//   data-bend="trunk"      the lanes join the trunk here: they begin to bend before the node and both are one grey line
//                          from it on. Unlit: the trunk carries no light.
//   data-spine-end         the route's last node: the trunk stops here. The close of the page goes on from it (see below).
//
//   data-look="dropped"    the node's look when it is not the holder's (the discarded work of «when not»).
//
// Every node of the page says so in its own markup (no table lives in the script), so a section can be redesigned,
// moved or taken away and the route follows what the page says. The order of the nodes is the order of the page.
// A scene is a `section.scene[data-scene]` whose `scene-world` is its stage; what it does on the route is in spine/scene-stops.ts (its nodes, and which of them each step of the scene is at).
// The close is `[data-close]` (in the footer): where the route ends, at the last work still going on, the lanes part in
// two, cross to the middle of the page, draw a ring and a dot on it and become the wordmark's «o» (spine/close.ts). It plays
// once, when it is reached; the route itself is not changed by it.
//
// The pieces are the app's own, imported and not copied: the lane's bends (lanes/geometry's cubic), the node looks and
// the light (lanes/looks, lanes/light), Plegar's pose (lanes/handoff-pose: plegarPose is pure, this writes what it
// returns), the breath along a lane (lanes/breathe), the pen's curve (the app's ink), the count's roll (motion/roll), the
// curves and the times. What is written here is where things are on this page and when they happen.
//
// Nothing here blocks reading or takes the scroll: the page is laid out as it is, and the light follows the reading
// line. A gesture in flight is taken over by the next one from where it is; nothing runs while the tab is hidden or the
// scene is paused.
import './zoom.ts';
import { clamp } from '../../../ui/src/motion/curves.ts';
import { reduced } from '../../../ui/src/motion/reduced.ts';
import { closeBuild, closeCheck } from './spine/close.ts';
import { Follow } from './spine/follow.ts';
import {
  drawCarries,
  drawLines,
  drawNodes,
  fit,
  lightAt,
  lightKey,
  lightsOff,
  unfit,
} from './spine/layer.ts';
import { fxLayer, introEl, main, type Node, spineEl, svg } from './spine/model.ts';
import { layout, org } from './spine/route.ts';
import { enterTalk, leaveTalk, onTalkMessage, restTalk } from './spine/talk.ts';
import { tk } from './spine/talk-state.ts';
import {
  drawBridge,
  drawPen,
  goTo,
  pen,
  reachTo,
  readLine,
  resetWork,
  rest,
  S,
  setMargin,
  wake,
} from './spine/work.ts';
import { wowBuild, wowSnap } from './spine/wow.ts';

if (main && spineEl && fxLayer && svg) start(main, spineEl);

function start(main: HTMLElement, spine: HTMLElement) {
  const follows = new Map<string, Follow>();
  for (const id of ['handoff', 'phone'])
    if (document.getElementById(id)) follows.set(id, new Follow(id));
  let live = false; // the conversation has been said: from here the work moves
  let bridgeBegun = false; // and the lanes have begun to leave it
  let idx = -1;

  // which scene (if any) a node is the first stop of
  const sceneOf = (n: Node | undefined) => {
    if (!n || !S.lay) return null;
    for (const [id, sc] of S.lay.scenes) if (sc.stops[0] === n) return id;
    return null;
  };
  const enterScene = (id: string) => {
    if (id === 'talk') enterTalk();
    else follows.get(id)?.enter();
  };
  const leaveScene = (id: string) => {
    if (id === 'talk') leaveTalk();
    else follows.get(id)?.leave();
  };

  // ── which node the reader is at ────────────────────────────────────────────────────────────────────
  function pick() {
    const l = S.lay;
    if (!l) return 0;
    const r = readLine();
    let i = 0;
    for (let k = 0; k < l.anchors.length; k++) if ((l.anchors[k] as Node).at <= r) i = k;
    return i;
  }
  let still = 0;
  let queued = false;
  function onScroll() {
    queued = false;
    const l = S.lay;
    if (!l) return;
    fit(l);
    closeCheck();
    if (!live) return;
    // while the page is moving the light's slow breath holds (a blurred light that breathes is the costliest thing the
    // lanes paint, and nobody reads it in motion)
    if (spine.dataset.moving === undefined) spine.dataset.moving = '';
    clearTimeout(still);
    still = window.setTimeout(() => delete spine.dataset.moving, 220);
    const r = readLine();
    const atFoot = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    setMargin(reduced() || atFoot ? l.yEnd : clamp(r + innerHeight * 0.22, l.yg0, l.yEnd), false);
    const i = pick();
    if (i !== idx) {
      const was = idx;
      idx = i;
      const n = l.anchors[i] as Node;
      const now = sceneOf(n);
      const before = was >= 0 ? sceneOf(l.anchors[was]) : null;
      if (now) enterScene(now);
      else {
        if (before) leaveScene(before);
        goTo(n);
      }
      if (now && before && before !== now) leaveScene(before);
    }
    // the light's own breath rests while it is out of sight
    const c = S.cur;
    spine.toggleAttribute('data-idle', !!c && Math.abs(c.y - r) > innerHeight * 1.1);
    // a desk opens from its line once, the first time it comes into sight
    for (const f of follows.values()) if (f.near()) f.open();
  }
  addEventListener(
    'scroll',
    () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(onScroll);
    },
    { passive: true },
  );

  // what the scenes tell the page (their steps, their state, and where the pressed control is)
  addEventListener('message', (e) => {
    const d = e.data as {
      source?: string;
      scene?: string;
      type?: string;
      step?: string;
      state?: string;
      where?: { x: number; y: number; w: number; h: number };
    } | null;
    if (e.origin !== location.origin || d?.source !== 'otea-scene' || !d.scene) return;
    const section = document.getElementById(d.scene);
    const fr = section?.querySelector<HTMLIFrameElement>('iframe.scene-frame');
    if (!fr || e.source !== fr.contentWindow) return;
    if (d.scene === 'talk') onTalkMessage(d);
    else follows.get(d.scene)?.message(d);
    wake();
  });

  // ── start, and lay out again when the page changes ─────────────────────────────────────────────────
  function rebuild() {
    resetWork();
    for (const f of follows.values()) {
      f.busy = null;
      f.inScene = false;
    }
    tk.busy = null;
    tk.inTalk = false;
    wowSnap();
    wowBuild();
    unfit();
    S.lay = layout();
    sig = sigOf();
    const l = S.lay;
    if (!l) return;
    drawLines(l);
    drawCarries(l);
    drawNodes([
      ...l.anchors,
      ...l.branch,
      ...[...l.scenes.values()].flatMap((s) => s.stops.slice(1)),
    ]);
    fit(l, true);
    closeBuild(l);
    closeCheck();
    spine.dataset.ready = '';
    document.documentElement.dataset.spine = 'on';
    // the lines are drawn as the state of the pen says
    pen.reach = Math.min(pen.reach, l.conv.bottom);
    // a new layout does not start the bridge's drawing again: once it was begun, it stands drawn
    if (bridgeBegun) pen.bridge = 1;
    S.cur = null;
    idx = -1;
    lightsOff();
    // the first demo's thread stands on the page's own lanes: where the agents' lane runs, for the stylesheet
    document.documentElement.style.setProperty('--lane-xa', `${l.xa - org.x}px`);
    // a desk still below the screen waits folded, a line, until it comes into sight; one in sight is never folded
    for (const f of follows.values()) f.initFold();
    if (!live) {
      drawPen();
      return;
    }
    onScroll();
    // the work rests where the reader is
    const n = l.anchors[idx] as Node | undefined;
    const sc = sceneOf(n);
    if (n && !sc) {
      rest(n);
      lightAt(lightKey(n), n);
    } else if (sc === 'talk') {
      restTalk();
    } else if (sc) {
      const f = follows.get(sc);
      if (f) {
        f.inScene = true;
        f.snap(f.want);
      }
    }
    if (reduced()) {
      // reduced motion draws all of it, at rest: the lanes to their end, every node, the talk's three taken
      pen.reach = l.conv.bottom;
      pen.bridge = 1;
      setMargin(l.yEnd, true);
      for (const sc2 of l.scenes.values()) {
        for (const [i, s] of sc2.stops.entries()) {
          if (i === 0) continue;
          s.el?.setAttribute('data-on', '');
          if (sc2.id === 'talk') s.el?.setAttribute('data-taken', '');
        }
      }
    } else setMargin(clamp(readLine() + innerHeight * 0.22, l.yg0, l.yEnd), true);
  }

  // The page is laid out again only when something this draws on has moved (a width, the fonts, a block that grew):
  // a frame loading inside a scene, or the page's own height settling, leaves the work where it is.
  const sigOf = () => {
    const rect = (e: Element | null) => {
      if (!e) return '-';
      const r = e.getBoundingClientRect();
      return `${Math.round(r.left + scrollX)},${Math.round(r.top + scrollY)},${Math.round(r.width)},${Math.round(r.height)}`;
    };
    return [
      innerWidth,
      window.devicePixelRatio,
      rect(document.getElementById('content')),
      rect(document.querySelector('#content .hb-lanes')),
      rect(document.getElementById('slot')),
      ...[...document.querySelectorAll('main [data-spine], main .scene-world, footer.foot')].map(
        rect,
      ),
      rect(main),
    ].join('|');
  };
  let sig = '';
  let rz = 0;
  const settle = () => {
    if (sigOf() === sig) {
      // nothing the lines are laid on has moved: only the window may need to follow
      if (S.lay) fit(S.lay);
      return;
    }
    rebuild();
  };
  const relayout = () => {
    clearTimeout(rz);
    rz = window.setTimeout(settle, 120);
  };
  let rf = 0;
  addEventListener('resize', () => {
    relayout();
    // While the conversation is being said, the lanes beside it stand where it stands in every frame, the one the window
    // changed in too (the resize event comes before the frame's own callbacks): the conversation reflows with the window at
    // once and a lane that came 120 ms later would be the line that jumped.
    if (!introDone() && !rf)
      rf = requestAnimationFrame(() => {
        rf = 0;
        settle();
      });
  });
  new ResizeObserver(relayout).observe(main);
  // the lines of the conversation are drawn by the intro as it says its turns: it tells how far
  addEventListener('lanes:reach', (e) => {
    const d = (e as CustomEvent<{ y: number; ms?: number }>).detail;
    // What is drawn here stands beside text and nodes that are in the page now: the intro moves the conversation (it narrows
    // the hero's text) with nothing that tells the layout, so before the lanes are drawn they are laid on what is there.
    if (!S.lay || sigOf() !== sig) rebuild();
    const top = main.getBoundingClientRect().top + scrollY;
    reachTo(d.y - top, d.ms ?? 0);
  });

  // the conversation has been said: the lanes leave it, and from here the work moves with the reader
  const go = () => {
    if (live) return;
    live = true;
    rebuild();
    bridgeBegun = true;
    drawBridge(260, scrollY > 4);
    wake();
  };
  const introDone = () => !introEl || introEl.dataset.intro === 'done';
  rebuild();
  document.fonts?.ready.then(relayout);
  if (introDone()) go();
  else {
    const mo = new MutationObserver(() => {
      if (introDone()) {
        mo.disconnect();
        go();
      }
    });
    if (introEl) mo.observe(introEl, { attributes: true, attributeFilter: ['data-intro'] });
    setTimeout(() => {
      mo.disconnect();
      go();
    }, 14000);
  }
}
