// The message that leaves the thread: the sentence becomes the tasks, large, over the whole pinned screen. This is the one
// designed moment of the first demo where light and words meet.
//
// On send the message lifts out of the box of the thread (its words grow from where they were) onto the page's ground at 94 %,
// over the whole screen. At `replied` its three clauses each fold (Plegar) into a line of light and unfold as the three rows
// the assistant made of them, which hold for a moment; then each row folds again and flies, as light, to its own chip in the
// thread, 150 ms apart, and the chip is drawn there as the app draws a branch (the thread's chips wait for it:
// scenes/shots.ts). The words are the scene's own captured ones (scenes/talk/words.ts). Every move is a gesture of the
// scene's clock, so pausing the scene holds them and a replay, a scroll away or a new width puts them away at once.

import {
  type CarryGeom,
  FOLD,
  handoffClock,
  LAND,
  plegarPose,
} from '../../../../ui/src/lanes/handoff-pose.ts';
import { clamp, F, sstep } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { Tt } from '../../../../ui/src/motion/time.ts';
import { nodesOf } from '../markup.ts';
import { COLOR, mixOf, type Where } from './model.ts';
import { talk, talkData, tk, world } from './talk-state.ts';
import { finish, type Gesture, hideRider, paintRider, type Rider, rider, run } from './work.ts';

const wowData = talkData.wow;
let wowEl: HTMLElement | null = null;
let wowRiders: Rider[] = [];
// want: the stage the scene says (1 the sentence stands, 4 it becomes the rows, they stand, and they go to the thread);
// vis: the stage that is shown (1 the sentence, 2 the rows, 3 they have stood, 4 they are in the thread)
export const wow = { want: 0, vis: 0, busy: null as Gesture | null, where: null as Where | null };
// (the tests read where the sentence is)
Object.assign(window, { __wow: wow });

const frameOf = () => talk?.querySelector<HTMLIFrameElement>('iframe.scene-frame') ?? null;
// the scene's own part, in its frame: it holds the chips of the branch until each is let in
const tell = (msg: Record<string, unknown>) =>
  frameOf()?.contentWindow?.postMessage({ source: 'otea-page', ...msg }, location.origin);

export function wowBuild() {
  wowEl?.remove();
  wowEl = null;
  if (!world || !wowData || wowData.clauses.length !== 3 || wowData.tasks.length !== 3) return;
  // The sentence in pieces, each one a line (or two) of its own, as a person would break it: the lead («Tres cosas para
  // la tienda:»), then each clause (what folds into a task). The comma that ends a clause goes with it, and so do the «y»
  // that opens the last one and the full stop that closes it, so none stands alone at the head or the foot of a line.
  // What is left (the lead) is no task's, so it goes before the first fold, whole (wowSplit).
  const typed = wowData.typed;
  const says = document.createElement('p');
  says.className = 'wow-says';
  const piece = (cls: string, text: string) => {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    says.append(span);
  };
  let from = 0;
  const last = wowData.clauses.length - 1;
  for (const [i, c] of wowData.clauses.entries()) {
    const at = typed.indexOf(c, from);
    if (at < 0) return;
    let between = typed.slice(from, at);
    let head = '';
    if (i === last) {
      const m = /(?:^|\s)(y|and)\s+$/.exec(between);
      if (m) {
        head = between.slice(m.index === 0 ? 0 : m.index + 1);
        between = between.slice(0, m.index === 0 ? 0 : m.index + 1);
      }
    }
    if (between) piece('wg', between);
    let end = at + c.length;
    while (typed[end] === ',') end++;
    if (i === last) end = typed.length;
    piece('wc', head + typed.slice(at, end));
    from = end;
  }
  if (from < typed.length) piece('wg', typed.slice(from));
  const el = document.createElement('div');
  el.className = 'wow';
  el.setAttribute('aria-hidden', 'true');
  const dim = document.createElement('div');
  dim.className = 'wow-dim';
  const body = document.createElement('div');
  body.className = 'wow-body wrap';
  const rows = document.createElement('ul');
  rows.className = 'wow-rows';
  for (const t of wowData.tasks) {
    const li = document.createElement('li');
    const chip = document.createElement('div');
    chip.className = 'hb-chip';
    chip.replaceChildren(...nodesOf(t.queued));
    li.append(chip);
    rows.append(li);
  }
  body.append(says, rows);
  el.append(dim, body);
  world.append(el);
  wowEl = el;
  wowRiders = [rider(el), rider(el), rider(el)];
}
const wowPart = (sel: string) => wowEl?.querySelector<HTMLElement>(sel) as HTMLElement;
export function wowSnap() {
  finish(wow.busy);
  wow.busy = null;
  wow.vis = 0;
  wow.want = 0;
  // the chips the sentence was to bring are in the thread, whatever happened to it
  tell({ cmd: 'hold', on: false });
  if (!wowEl) return;
  wowEl.removeAttribute('data-on');
  for (const r of wowRiders) hideRider(r);
  wowPart('.wow-dim').style.opacity = '0';
  const says = wowPart('.wow-says');
  says.style.cssText = '';
  for (const c of wowEl.querySelectorAll<HTMLElement>('.wc')) {
    c.style.clipPath = '';
    c.style.opacity = '';
  }
  for (const g of wowEl.querySelectorAll<HTMLElement>('.wg')) g.style.opacity = '';
  const rows = wowEl.querySelectorAll<HTMLElement>('.wow-rows li');
  rows.forEach((li, i) => {
    li.style.cssText = '';
    const chip = li.firstElementChild as HTMLElement;
    chip.style.cssText = '';
    chip.replaceChildren(...nodesOf(wowData?.tasks[i]?.queued ?? ''));
  });
}
// the sentence waits while its own demo is paused (the reader may be at the next demo's node already, on a phone, and that one's pause is not this one's)
const held = () => tk.held;
const GLUE_OUT = 130; // ms the words that are no task's take to go, from the start of the split
const HOLD = 1100; // ms the three rows stand
const inset = (h: number, k: number) =>
  `inset(${((h / 2) * k).toFixed(1)}px 0 ${((h / 2) * k).toFixed(1)}px 0)`;

// 1 · the message lifts out of the box and the page's ground comes over the thread
function wowIn(w: Where | null): Gesture | null {
  const el = wowEl;
  const fr = frameOf();
  if (!el || !fr || !world) return null;
  el.dataset.on = '';
  const says = wowPart('.wow-says');
  const dim = wowPart('.wow-dim');
  // the chips of the branch wait, in the thread, for the rows that become them
  tell({ cmd: 'hold', on: true });
  // where the words were: the box of the thread (else the button that was pressed), as a shift of the sentence from where it
  // settles, and the size they had there
  let dx = 0;
  let dy = 0;
  let k0 = 0.4;
  const er = el.getBoundingClientRect();
  const sr = says.getBoundingClientRect();
  const box = fr.contentDocument?.querySelector<HTMLElement>('.hb-composer textarea');
  const fb = fr.getBoundingClientRect();
  if (box) {
    const br = box.getBoundingClientRect();
    const cx = fb.left + br.left + br.width / 2;
    const cy = fb.top + br.top + br.height / 2;
    dx = cx - (sr.left + sr.width / 2);
    dy = cy - (sr.top + sr.height / 2);
    k0 = clamp(br.width / Math.max(sr.width, 1), 0.3, 0.7);
  } else if (w) {
    dx = w.x + w.w / 2 - (sr.left + sr.width / 2);
    dy = w.y + w.h / 2 - (sr.top + sr.height / 2);
  }
  // the ground comes over the whole conversation from just right of the lanes: the edge is placed in the page's coordinates
  // (the lanes' own) and this screen may start further in (a phone's text column), so no strip of the conversation stays
  // undimmed and the lanes are not covered
  const laneXa =
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lane-xa')) ||
    24.5;
  const edge = laneXa + (innerWidth < 600 ? 20 : 36) - er.left;
  dim.style.left = `${edge.toFixed(1)}px`;
  dim.style.clipPath = '';
  // The message box spans the whole column, under the lanes: its left end stands left of the ground's edge. The ground covers the
  // box whole, so it is not cut across by the edge (the lanes pass behind the box, so none of them is covered there).
  const bar = fr.contentDocument
    ?.querySelector<HTMLElement>('.hb-composer')
    ?.getBoundingClientRect();
  if (bar && fb.left + bar.left < er.left + edge) {
    const left = fb.left + bar.left - er.left - 6; // (its ring stands outside it on this side too)
    const top = fb.top + bar.top - er.top;
    dim.style.left = `${left.toFixed(1)}px`;
    const e0 = edge - left;
    const t = top - 6; // (its own ring and shadow stand a little outside it)
    const b = top + bar.height + 8;
    dim.style.clipPath = `polygon(${e0}px 0, 100% 0, 100% 100%, ${e0}px 100%, ${e0}px ${b}px, 0 ${b}px, 0 ${t}px, ${e0}px ${t}px)`;
  }
  return run(
    780,
    (t) => {
      const k = F.glide(t / 780);
      // the ground comes first and the words after it: the sentence is never over the thread's own words, only over the ground
      dim.style.opacity = F.drift(clamp(t / 260)).toFixed(3);
      says.style.opacity = F.drift(clamp((t - 160) / 520)).toFixed(3);
      says.style.transform = `translate3d(${(dx * (1 - k)).toFixed(1)}px, ${(dy * (1 - k)).toFixed(1)}px, 0) scale(${(k0 + (1 - k0) * k).toFixed(3)})`;
    },
    () => {
      says.style.transform = '';
      says.style.opacity = '1';
      dim.style.opacity = '1';
      wow.busy = null;
      wow.vis = 1;
      wowReconcile();
    },
    held,
  );
}
// 2 · replied: each clause folds into a line of light and unfolds as its task row
function wowSplit(): Gesture | null {
  const el = wowEl;
  if (!el) return null;
  const says = wowPart('.wow-says');
  const clauses = [...el.querySelectorAll<HTMLElement>('.wc')];
  const glue = [...el.querySelectorAll<HTMLElement>('.wg')];
  const rows = [...el.querySelectorAll<HTMLElement>('.wow-rows li')];
  const er = el.getBoundingClientRect();
  // the rows are placed (invisible, folded) where they will stand; measure each against the overlay
  for (const li of rows) {
    li.style.opacity = '1';
    (li.firstElementChild as HTMLElement).style.clipPath = inset(2, 1);
  }
  const plans = clauses.map((c, i) => {
    const cr = c.getBoundingClientRect();
    const rr = (rows[i] as HTMLElement).getBoundingClientRect();
    const cy = cr.top - er.top + cr.height / 2;
    const ry = rr.top - er.top + rr.height / 2;
    const dist = ry - cy;
    const T = Tt.travel(dist);
    const base: CarryGeom = {
      dy0: 0,
      dy1: dist,
      xa: cr.left - er.left,
      xb: rr.left - er.left,
      xc: cr.left - er.left,
      h: 2,
      w: cr.right - er.left + 16,
      off: 1,
      ct: cy - 1,
      preVirtual: false,
      postVirtual: false,
      arrive: true,
    };
    return {
      c,
      chip: (rows[i] as HTMLElement).firstElementChild as HTMLElement,
      ch: cr.height,
      rh: rr.height,
      T,
      clock: handoffClock([dist]),
      from: base,
      to: { ...base, w: rr.right - er.left + 16 },
      delay: GLUE_OUT + i * 150, // the first clause folds when the words between them have gone
    };
  });
  const total = Math.max(...plans.map((p) => p.delay + p.clock.total)) + 60;
  return run(
    total,
    (time) => {
      // what is no task's (the lead, the commas, «y») is gone in the first moments, before the first clause folds
      const away = (1 - F.drift(clamp(time / GLUE_OUT))).toFixed(3);
      for (const g of glue) g.style.opacity = away;
      says.style.opacity = (1 - sstep(clamp((time - 120) / (FOLD + 380)))).toFixed(3);
      for (const [i, p] of plans.entries()) {
        const t = clamp(time - p.delay, 0, p.clock.total);
        const pose = plegarPose(t, p.T, t < p.clock.FA ? p.from : p.to);
        const k = clamp(pose.lift.clip[0], 0, 1); // off is 1, so the clip is k
        const inC = t >= p.clock.FA + p.T * LAND;
        p.c.style.clipPath = time - p.delay <= 0 ? '' : inset(p.ch, inC ? 1 : k);
        // a clause that wraps onto two lines folds to the middle of both, and its first line's words would be the last
        // thing seen of it: it fades as it folds, so nothing of it stands alone once the rest has gone
        p.c.style.opacity =
          time - p.delay <= 0 ? '' : inC ? '0' : (1 - sstep(clamp((k - 0.3) / 0.5))).toFixed(3);
        p.chip.style.clipPath =
          time - p.delay <= 0 ? inset(p.rh, 1) : t < p.clock.FA ? inset(p.rh, 1) : inset(p.rh, k);
        paintRider(
          wowRiders[i] as Rider,
          pose,
          { x: pose.nx, y: pose.ny },
          Math.PI / 2,
          mixOf(COLOR.assistant, COLOR.agents, pose.mix),
        );
      }
    },
    () => {
      for (const r of wowRiders) hideRider(r);
      for (const p of plans) {
        p.chip.style.clipPath = '';
        p.c.style.clipPath = 'inset(50% 0 50% 0)';
        p.c.style.opacity = '0';
      }
      for (const g of glue) g.style.opacity = '0';
      says.style.opacity = '0';
      wow.busy = null;
      wow.vis = 2;
      wowReconcile();
    },
    held,
  );
}
// 3 · the three rows stand for a moment
function wowHold(): Gesture | null {
  return run(
    HOLD,
    () => {},
    () => {
      wow.busy = null;
      wow.vis = 3;
      wowReconcile();
    },
    held,
  );
}
// 4 · each row itself travels to its own chip in the thread and shrinks into it, 150 ms apart (the page's ground goes as the
// first of them leaves); the chip is drawn in the thread as the row lands on it, and the row gives way to it
const FLY = 900; // ms a row takes to cross to its chip
function wowFly(): Gesture | null {
  const el = wowEl;
  const fr = frameOf();
  if (!el || !fr) return null;
  const rows = [...el.querySelectorAll<HTMLElement>('.wow-rows li')];
  const dim = wowPart('.wow-dim');
  const er = el.getBoundingClientRect();
  const fb = fr.getBoundingClientRect();
  const doc = fr.contentDocument;
  const chips = doc ? [...doc.querySelectorAll<HTMLElement>('.hb-branch > li')] : [];
  const plans = rows.map((li, i) => {
    const rr = li.getBoundingClientRect();
    // where its chip stands in the thread, as the overlay measures it (the frame is at scale 1, laid by the page)
    const target = chips[i]?.querySelector<HTMLElement>('.hb-chip');
    const tr = target?.getBoundingClientRect();
    const tw = tr ? tr.width : rr.width;
    const s = clamp(tw / Math.max(rr.width, 1), 0.2, 1);
    // (the row's left edge to the chip's, its middle to the chip's middle)
    const dx = tr ? fb.left + tr.left - rr.left : 0;
    const dy = tr ? fb.top + tr.top + tr.height / 2 - (rr.top + rr.height / 2) : 0;
    li.style.transformOrigin = '0 50%';
    li.style.willChange = 'transform, opacity';
    return { li, dx, dy, s, delay: i * 150, revealed: false, i };
  });
  void er;
  // Rows that go down leave from the last one up, so each moves into room the one under it has left, and rows that go up leave
  // from the first (they never cross each other on the way: the rows are stacked as the chips will be)
  if (plans.reduce((n, p) => n + p.dy, 0) > 0)
    for (const p of plans) p.delay = (plans.length - 1 - p.i) * 150;
  const total = Math.max(...plans.map((p) => p.delay)) + FLY + 60;
  // the page's ground stays over the words until the last row has crossed them (a row is past them, shrunk, in 55 % of its flight),
  // and goes after that: the explanation never comes back to full strength under a card
  const OUT = 440;
  const DIM_AT = Math.max(...plans.map((p) => p.delay)) + FLY * 0.55;
  return run(
    total,
    (time) => {
      dim.style.opacity = (1 - F.drift(clamp((time - DIM_AT) / OUT))).toFixed(3);
      for (const p of plans) {
        const u = clamp((time - p.delay) / FLY);
        if (u <= 0) continue;
        // it lifts a little off the page as it goes (the shadow of a thing in the air) and settles into its chip
        const k = F.glide(u);
        const sc = 1 + (p.s - 1) * k;
        p.li.style.transform = `translate3d(${(p.dx * k).toFixed(1)}px, ${(p.dy * k).toFixed(1)}px, 0) scale(${sc.toFixed(4)})`;
        // the chip is drawn in the thread as the row arrives, and the row gives way to it at the very end
        if (!p.revealed && u >= 0.72) {
          p.revealed = true;
          tell({ cmd: 'reveal', i: p.i });
        }
        p.li.style.opacity = (1 - sstep(clamp((u - 0.86) / 0.14))).toFixed(3);
      }
    },
    () => {
      // (put away; it stands as done until a replay, so it does not begin again)
      wowSnap();
      wow.vis = 4;
      wow.want = 4;
    },
    held,
  );
}
export function wowReconcile() {
  if (!wowEl || wow.busy || reduced()) return;
  if (wow.want > wow.vis) {
    const next = wow.vis + 1;
    wow.busy =
      next === 1 ? wowIn(wow.where) : next === 2 ? wowSplit() : next === 3 ? wowHold() : wowFly();
    if (!wow.busy) wow.vis = next;
  }
}
