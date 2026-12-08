// The talk demo's part in the route. The conversation is its own: its two lanes are the page's (they come from above and
// run on at the same x), the nodes in the thread are the app's and its light is the app's, so the page lights nothing
// there. Where the page takes part: your blue light, which came down the margin to the demo, goes out as the demo takes
// over; the sentence that leaves the thread fills the pinned screen and comes back as three rows (wow.ts); and when the
// reader leaves, the agent's task goes on as light in ink, down the agents' lane, to the next demo (the next scene's own
// enter takes the work from where this one rests).
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { lightsOff } from './layer.ts';
import { arc, type Node, type Where } from './model.ts';
import { org } from './route.ts';
import { talk, tk } from './talk-state.ts';
import { finish, type Gesture, hop, rest, S } from './work.ts';
import { wow, wowReconcile, wowSnap } from './wow.ts';

const scene = () => S.lay?.scenes.get('talk');
// Where the agent's task leaves from: the agents' lane, at the foot of the demo's screen (the demo's own thread has its chip a
// little above, out of the page's reach)
function leaving(): Node | null {
  const sc = scene();
  const l = S.lay;
  if (!sc || !l) return null;
  // (under 1100 the thread is the app's phone and the lanes leave it in one bend below it: the work waits past the bend)
  const stage =
    innerWidth < 1100 ? document.querySelector<HTMLElement>('#talk [data-stage]') : null;
  const y = stage ? stage.getBoundingClientRect().bottom + scrollY - org.y + 72 : sc.box.b - 24;
  // (the lane's own x there: under 1100 it has bent to meet the app's)
  const x = l.lanes.ag.at(l.lanes.ag.sOfY(y)).x;
  return {
    id: 'talk',
    holder: 'agents',
    look: 'working',
    x,
    y,
    right: x,
    at: 0,
    glyph: false,
  };
}

// the work rests where the next demo will take it from; nothing of the page is lit in the conversation
export function restTalk() {
  const n = leaving();
  if (!n) return;
  tk.inTalk = true;
  S.sceneHeld = tk.held;
  lightsOff();
  rest(n);
}
export function enterTalk() {
  restTalk();
}
export function leaveTalk() {
  // (the sentence is not put away: a demo that scrolls off the screen holds, with its gestures, and goes on when it is back)
  tk.inTalk = false;
  finish(tk.busy);
  tk.busy = null;
}

// The message leaves a demo of the desk: where it was pressed, the button's line of light folds, the pulse rises out of the
// frame and crosses the page to your lane (the app's Plegar, with the button as the row that folds).
export function flight(
  w: Where,
  sceneEl: HTMLElement,
  to: Node,
  busy: { busy: Gesture | null },
  after: () => void,
) {
  const fr = sceneEl.querySelector<HTMLIFrameElement>('iframe.scene-frame');
  if (!fr || reduced()) return;
  finish(busy.busy);
  const r = fr.getBoundingClientRect();
  const sx = r.width / (fr.width ? Number(fr.width) : 1280) || 1;
  const bx = r.left + scrollX - org.x + w.x * sx;
  const by = r.top + scrollY - org.y + w.y * sx;
  const from: Node = {
    id: 'press',
    holder: 'you',
    look: 'yours',
    x: bx,
    y: by + (w.h * sx) / 2,
    right: bx + w.w * sx,
    at: 0,
    glyph: true,
  };
  const route = arc({ x: bx + (w.w * sx) / 2, y: from.y }, { x: to.x, y: to.y });
  busy.busy = hop(from, to, {
    scene: true,
    light: 'you',
    route,
    done: () => {
      busy.busy = null;
      after();
    },
  });
}

// what the scene tells the page (its steps, its state, and where the pressed control is)
export function onTalkMessage(d: { type?: string; step?: string; state?: string; where?: Where }) {
  if (d.type === 'step') {
    // it made three tasks: the sentence folds into three rows, and each flies to its chip in the thread
    if (d.step === 'replied' && wow.want >= 1) {
      wow.want = 4;
      wowReconcile();
    }
  } else if (d.type === 'state') {
    tk.held = d.state === 'paused';
    if (tk.inTalk) S.sceneHeld = tk.held;
    // a replay: what the sentence left on the screen goes away at once
    if (d.state === 'ready') wowSnap();
  } else if (d.type === 'decided' && d.where && d.where.w > 0 && talk) {
    wow.where = d.where;
    wow.want = Math.max(wow.want, 1);
    wowReconcile();
  }
}
