// The page's lanes and the nodes that stand on them.
//
// The two lanes of the hero's conversation do not end there: each is ONE line from the top of the conversation to
// the end of the route. It leaves the conversation under the hero, bends round into the left margin and runs down beside
// what the page says. Where the page turns to what is closed, the two join in the grey trunk (the app's own pinch) and run
// on as one, with a grey loop that leaves it and comes back to it round what the page takes; where the page turns to what is
// still going on, the trunk opens into the two lanes again, which go on to the close. One renderer draws them (spine/layer.ts:
// a window of the page, the paths, one stroke), so there is no seam to see; the intro's conversation keeps its choreography and
// tells the renderer how far its lines are drawn (`lanes:reach`).
//
// Nodes of the route stand on the lanes in the look of who has the work there (an agent reads the board, the handoff comes to
// you, the work that is closed rests on the trunk). A node comes in when the pen's line reaches it, takes one soft breath and
// stays: nothing travels between the nodes, and a reader who goes back up finds the road drawn and its nodes standing. A demo
// has one node, level with its title and held with it; as the work changes hands in the demo (its steps, `step`) the node
// crossfades to the lane and look of its new holder. The first demo is the conversation itself: its thread stands on the page's
// own lanes (they bend into the app's own under 1100), its nodes and light are the app's, and the page's part is the sentence
// that leaves it (spine/wow.ts).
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
//                          work rests on the trunk where the lanes have joined, and on your lane elsewhere).
//   data-look="dropped"    the node's look when it is not the holder's (the discarded work of «when not»).
//   data-branch            the node stands on the grey loop (from 1100), not on the trunk.
//   data-trunk="join|part" the lanes join the trunk above this element (the first of them), or the trunk opens into the two
//                          lanes again above it.
//   data-spine-end         the route's last node: the lanes stop here. The close of the page goes on from it (see below).
//
// A demo (`section.scene[data-scene]`, except the first) says the same on its section, and what its node looks like at each of
// its steps is in spine/scene-looks.ts. Every node of the page says so in its own markup (no table lives in the script), so a
// section can be redesigned, moved or taken away and the route follows what the page says. The order of the nodes is the order
// of the page.
// The close is `[data-close]` (in the footer): where the route ends, at the last work that waits for you, the lanes part in
// two, cross to the middle of the page, draw a ring and a dot on it and become the wordmark's «o» (spine/close.ts). It plays
// once, when it is reached; the route itself is not changed by it.
//
// The pieces are the app's own, imported and not copied: the lane's bends (lanes/geometry's cubic), the node looks (lanes/looks),
// the pen's curve (the app's ink), the curves and the times. What is written here is where things are on this page and when they
// happen.
//
// Nothing here blocks reading or takes the scroll: the page is laid out as it is, and the pen follows the reading line (and
// never goes back). Nothing runs while the tab is hidden.
import './zoom.ts';
import { clamp } from '../../../ui/src/motion/curves.ts';
import { reduced } from '../../../ui/src/motion/reduced.ts';
import { closeBuild, closeCheck } from './spine/close.ts';
import { drawLines, drawNodes, fit, setFace, unfit } from './spine/layer.ts';
import { lightBuild, lightFace, lightLive, lightTalk } from './spine/light.ts';
import { fxLayer, introEl, main, spineEl, svg } from './spine/model.ts';
import { layout, org } from './spine/route.ts';
import { sceneSpec } from './spine/scene-looks.ts';
import { onTalkMessage } from './spine/talk.ts';
import {
  drawBridge,
  drawPen,
  holdMargin,
  leaveConversation,
  pen,
  reachTo,
  readLine,
  resetWork,
  runs,
  S,
  setMargin,
  wake,
} from './spine/work.ts';
import { wowBuild, wowSnap } from './spine/wow.ts';

if (main && spineEl && fxLayer && svg) start(main);

function start(main: HTMLElement) {
  let live = false; // the conversation has been said: from here the pen follows the reader
  let bridgeBegun = false; // and the lanes have begun to leave it

  // where the pen goes for where the reader is: a little ahead of the reading line, and at the foot of the page, the end
  const target = (l: NonNullable<typeof S.lay>) => {
    const atFoot = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    return reduced() || atFoot ? l.yEnd : clamp(readLine() + innerHeight * 0.22, l.yg0, l.yEnd);
  };
  let queued = false;
  function onScroll() {
    queued = false;
    const l = S.lay;
    if (!l) return;
    fit(l);
    closeCheck();
    if (!live) return;
    const to = target(l);
    // a reader who is taken far in one go (the menu, a link, the End key) finds the road drawn: there is nothing to draw on the way
    setMargin(to, to - pen.margin > innerHeight * 1.2);
  }
  addEventListener('light:end', closeCheck);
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
    if (d.scene === 'talk') {
      onTalkMessage(d);
      lightTalk();
    } else {
      // the demo's node shows the look its work has at this step
      const spec = sceneSpec(d.scene);
      const face =
        d.type === 'step' && d.step !== undefined
          ? spec?.steps[d.step]
          : d.type === 'state' && d.state === 'ready'
            ? 0
            : undefined;
      if (face !== undefined) {
        setFace(d.scene, face);
        lightFace(d.scene, face);
        drawPen();
      }
    }
    wake();
  });

  // ── start, and lay out again when the page changes ─────────────────────────────────────────────────
  function rebuild() {
    resetWork();
    wowSnap();
    wowBuild();
    unfit();
    S.lay = layout();
    sig = sigOf();
    const l = S.lay;
    if (!l) return;
    drawLines(l);
    drawNodes(l);
    fit(l, true);
    closeBuild(l);
    closeCheck();
    lightBuild(l);
    (spineEl as HTMLElement).dataset.ready = '';
    document.documentElement.dataset.spine = 'on';
    // the lines are drawn as the state of the pen says
    pen.reach = Math.min(pen.reach, l.conv.bottom);
    // (a new layout does not start the lanes' leaving the conversation again: the pen's fractions stay as they are)
    // the first demo's thread stands on the page's own lanes: where the agents' lane runs, for the stylesheet
    document.documentElement.style.setProperty('--lane-xa', `${l.xa - org.x}px`);
    // (and yours, where demo 3's blue line starts: on the lane, whatever the page's width and zoom)
    document.documentElement.style.setProperty('--lane-xb', `${l.xb - org.x}px`);
    if (!live) {
      drawPen();
      return;
    }
    if (reduced()) {
      // reduced motion draws all of it, at rest: the lanes to their end and every node
      pen.reach = l.conv.bottom;
      pen.bridge = 1;
    }
    // what the pen has passed is simply there (but the lanes that are leaving the conversation draw their way down to it)
    if (leaving()) holdMargin(target(l));
    else setMargin(target(l), true);
  }
  // the lanes are on their way out of the conversation: the pen that draws them has not got to the margin yet
  const leaving = () => bridgeBegun && !(pen.bridge >= 1 && !runs());

  // The page is laid out again only when something this draws on has moved (a width, the fonts, a block that grew):
  // a frame loading inside a scene, or the page's own height settling, leaves the lanes where they are.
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
      ...[
        ...document.querySelectorAll(
          'main [data-spine], main [data-trunk], main .scene-world, footer [data-spine], footer [data-trunk], footer.foot',
        ),
      ].map(rect),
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
    const d = (e as CustomEvent<{ y: number; ms?: number; last?: boolean }>).detail;
    // What is drawn here stands beside text and nodes that are in the page now: the intro moves the conversation (it narrows
    // the hero's text) with nothing that tells the layout, so before the lanes are drawn they are laid on what is there.
    if (!S.lay || sigOf() !== sig) rebuild();
    const top = main.getBoundingClientRect().top + scrollY;
    const l = S.lay;
    // The last turn's line does not stop at the foot of the conversation: the pen goes on out of it, through the bend and down, in one
    // stroke (the lanes leave the conversation as the last turn is begun, not when everything has been said)
    if (l && !bridgeBegun && !live && (d.ms ?? 0) > 0 && !reduced() && d.last) {
      bridgeBegun = true;
      leaveConversation(Math.max(l.yg0, target(l)));
      return;
    }
    reachTo(d.y - top, d.ms ?? 0);
  });

  // the conversation has been said: from here the pen follows the reader (and the lanes leave it, if they have not begun to)
  const go = () => {
    if (live) return;
    live = true;
    const begun = bridgeBegun;
    bridgeBegun = true;
    rebuild();
    const l = S.lay;
    if (!begun && l) {
      drawBridge(260, scrollY > 4, target(l));
      if (scrollY > 4 || reduced()) setMargin(target(l), true);
    }
    lightLive();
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
