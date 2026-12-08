// The route, read from the page: which elements are nodes, who holds the work at each, where the lanes bend, and
// from those the two lanes themselves (lanes.ts) and the places the work stands in each scene.
//
// A section declares its part of the route with data attributes (documented at the top of ../spine.ts). The page is
// measured, never assumed: every height comes from the DOM, so a section that grows, moves or goes away changes the
// route and nothing else.
import { buildLanes, gridFor } from './lanes.ts';
import {
  arc,
  chain,
  type Holder,
  type HoldZone,
  introEl,
  type Layout,
  type LookK,
  main,
  type Node,
  poly,
  type Route,
  type SceneLay,
} from './model.ts';
import { sceneSpec } from './scene-stops.ts';

export const org = { x: 0, y: 0 };
export const box = (el: Element) => {
  const r = el.getBoundingClientRect();
  const x = r.left + scrollX - org.x;
  const y = r.top + scrollY - org.y;
  return { x, y, w: r.width, h: r.height, r: x + r.width, b: y + r.height };
};
// a height with no transform in it (an element that rises into place is measured where it will stand)
const layoutBottom = (el: HTMLElement) => {
  let y = 0;
  let e: HTMLElement | null = el;
  while (e && e !== main) {
    y += e.offsetTop;
    e = e.offsetParent as HTMLElement | null;
  }
  return y + el.offsetHeight;
};

const LOOKS: Record<Holder, LookK> = {
  you: 'yours',
  agents: 'working',
  assistant: 'assistant',
  closed: 'done',
};

type Raw = {
  el: HTMLElement;
  id: string;
  hold: Holder;
  look?: LookK;
  bend?: 'trunk';
  line?: HTMLElement;
  end: boolean;
};

function declared(): Raw[] {
  const out: Raw[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(
    'main [data-spine], footer [data-spine]',
  )) {
    const d = el.dataset;
    out.push({
      el,
      id: d.spine || 'node',
      hold: (d.hold ?? 'you') as Holder,
      look: d.look as LookK | undefined,
      bend: d.bend === 'trunk' ? d.bend : undefined,
      line: (el.matches('[data-spine-line]') ? el : el.querySelector('[data-spine-line]')) as
        | HTMLElement
        | undefined,
      end: d.spineEnd !== undefined,
    });
  }
  return out.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node_FOLLOWING ? -1 : 1));
}
const Node_FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING

export function layout(): Layout | null {
  const list = document.querySelector<HTMLElement>('#content .hb-lanes');
  const col = document.querySelector<HTMLElement>('main .pg .wrap, main .how .wrap');
  const raws = declared();
  if (!main || !col || !raws.length) return null;
  // while the intro replaces the conversation its list is away for a while (the wordmark's two seconds): it stands where
  // its container (#content) stands, which is where the list will be
  const holder = document.getElementById('content');
  if (!list && !(convIn && holder)) return null;
  const mr = main.getBoundingClientRect();
  org.x = mr.left + scrollX;
  org.y = mr.top + scrollY;
  const foot = document.querySelector<HTMLElement>('footer.foot');
  const mainH = Math.ceil(mr.height + (foot ? foot.getBoundingClientRect().height : 0));
  main.style.setProperty('--spine-h', `${mainH}px`);

  const dpr = window.devicePixelRatio || 1;
  const grid = gridFor(dpr, org.x, org.y);
  const wide = innerWidth >= 980;
  const mid = innerWidth >= 600;
  const gap = wide ? 24 : mid ? 18 : 14;
  const L = box(col).x + Number.parseFloat(getComputedStyle(col).paddingLeft);
  const xb = grid.snapX(L - (wide ? 24 : mid ? 22 : 16));
  const xa = grid.snapX(xb - gap);

  // the conversation's lanes
  // Never a place measured earlier: the intro narrows the hero's text once the fonts are in and the whole conversation
  // moves sideways (7 px at 1440, 16 at 2560), and a lane drawn on the old place stands beside its nodes, not on them.
  let lb: ReturnType<typeof box>;
  if (list) {
    lb = box(list);
    if (holder) {
      const hb = box(holder);
      convIn = { dx: lb.x - hb.x, dy: lb.y - hb.y, w: lb.w, h: lb.h };
    }
  } else {
    const hb = box(holder as HTMLElement);
    const c = convIn as NonNullable<typeof convIn>;
    const x = hb.x + c.dx;
    const y = hb.y + c.dy;
    lb = { x, y, w: c.w, h: c.h, r: x + c.w, b: y + c.h };
  }
  const conv = { xa: lb.x + 16.5, xb: lb.x + 40.5, top: lb.y, bottom: lb.b };
  // the work starts at the hero's mark: its light is the ring's lower edge, and it leaves from there
  const slotEl = document.getElementById('slot');
  const hn = slotEl ? box(slotEl) : null;
  const kOrb =
    Number.parseFloat(getComputedStyle(introEl as Element).getPropertyValue('--orb-k')) || 1;
  const orb = hn ? { x: hn.x + hn.w / 2, y: hn.y + hn.h / 2, r: 0.27 * hn.w * kOrb } : null;
  const sub = document.querySelector<HTMLElement>('.hero .sub');
  const pass = Math.max(lb.b + 20, wide && sub ? layoutBottom(sub) + 44 : 0);

  // A block that holds and has nodes in it (not a demo: those stand on the passages) draws them itself and they travel with it, so
  // they are laid where the block stands in the flow, whatever the scroll is when the page is laid out: the part of the block's
  // way that is already taken (`shift`, 0 until it sticks) is taken out of what is measured in it.
  const zones = new Map<HTMLElement, HoldZone>();
  const zoneFor = (el: Element): HoldZone | undefined => {
    const sec = el.closest<HTMLElement>('.hold[data-held]');
    if (!sec || sec.matches('[data-scene]')) return undefined;
    const have = zones.get(sec);
    if (have) return have;
    const inner = sec.querySelector<HTMLElement>(':scope > .hold-in');
    const extra = Number.parseFloat(getComputedStyle(sec, '::after').height) || 0;
    if (!inner || extra <= 0) return undefined;
    const flow = box(sec).y + (Number.parseFloat(getComputedStyle(sec).paddingTop) || 0);
    const ib = box(inner);
    const z: HoldZone = {
      el: inner,
      x: ib.x,
      y: flow,
      shift: Math.max(0, Math.min(extra, ib.y - flow)),
      extra,
    };
    zones.set(sec, z);
    return z;
  };

  // the nodes of the page
  const raw: { r: Raw; y: number; right: number; z?: HoldZone }[] = raws.map((r) => {
    const z = zoneFor(r.el);
    const sh = z?.shift ?? 0;
    const b = box(r.el);
    if (r.line) {
      const lb2 = box(r.line);
      const lh = Number.parseFloat(getComputedStyle(r.line).lineHeight) || lb2.h;
      return { r, y: lb2.y + lh * 0.52 - sh, right: lb2.x, z };
    }
    // a row of discarded work (a sentence that may wrap) has its mark at the middle of its first line, not above it
    if (r.look === 'dropped') {
      const rg = document.createRange();
      rg.selectNodeContents(r.el);
      const first = rg.getClientRects()[0];
      if (first && first.height > 0)
        return { r, y: first.top + scrollY - org.y + first.height / 2 - sh, right: b.r, z };
    }
    return { r, y: b.y + 0.5 - sh, right: b.r, z };
  });
  // Under 600 the two lanes stay two, at x 14 and 28, from the bend under the hero to the close: they do not join the trunk
  // (the margin is too narrow to move them, and a lane that changes place or spacing is the one thing the page must not do)
  const straight = innerWidth < 600;
  const trunkNode = straight ? undefined : raw.find((n) => n.r.bend === 'trunk');
  const endNode = raw.find((n) => n.r.end);
  // the bend into the trunk takes this much road, as the app's own do: never shorter than 24
  const BEND = wide ? 56 : 44;
  const fuse = trunkNode ? { y: trunkNode.y - BEND, bend: BEND } : undefined;
  // the join of the lanes into the trunk, where a block that holds has it, is drawn by the block
  if (trunkNode?.z && fuse) trunkNode.z.cut = { y0: fuse.y, y1: fuse.y + fuse.bend };
  const yEnd = endNode ? endNode.y : (raw.at(-1)?.y ?? lb.b) + 60;
  // from 600 to 1100 the first demo's picture is the app's phone, whose own lanes (30.5 and 54.5 from its left, edge to edge) the
  // page's lanes meet: they bend over 48 px into them and out again below the stage. Under 600 there is no bend: the thread
  // stands on the page's own lanes (scripts/scene.ts, `flush`)
  const detours: { y0: number; y1: number; xa: number; xb: number; bend: number }[] = [];
  const phoneStage =
    innerWidth < 1100 && !straight
      ? document.querySelector<HTMLElement>('#talk [data-stage]')
      : null;
  if (phoneStage && document.getElementById('talk')?.dataset.mode !== 'stills') {
    const sb = box(phoneStage);
    detours.push({
      y0: sb.y,
      y1: sb.b,
      xa: grid.snapX(sb.x + 30.5),
      xb: grid.snapX(sb.x + 54.5),
      bend: 48,
    });
  }
  // A branch of yours (from 1100, where the page has a right half to give it): what the page takes is on a lane of its own,
  // parted from the trunk in the gap above the headings, and the nodes that say `data-branch` stand on it, not on the margin.
  const onBranch = (r: Raw) => r.el.dataset.branch !== undefined && innerWidth >= 1100 && !!fuse;
  const bn = raw.filter((n) => onBranch(n.r));
  let branch: { y: number; x: number; end: number } | undefined;
  if (bn.length) {
    const first = bn[0] as (typeof bn)[number];
    const head = first.r.el.closest('section')?.querySelector<HTMLElement>('.yes-col .sec-title');
    const col = first.r.el.closest<HTMLElement>('.yes-col');
    if (head && col) {
      const lane0 = grid.snapX((xa + xb) / 2);
      // the lane keeps the distance to the words the trunk keeps: it stands that far left of the column
      const x = col.getBoundingClientRect().left + scrollX - org.x - (L - lane0);
      // (the run is 40 above the heading's top, in the gap between the sections; the bend is 16 high)
      branch = {
        y: box(head).y - (first.z?.shift ?? 0) - 40 - 16,
        x,
        end: (bn.at(-1) as (typeof bn)[number]).y,
      };
      if (first.z) first.z.branch = true;
    }
  }
  const lanes = buildLanes({
    grid,
    conv,
    pass,
    margin: { xa, xb },
    detours,
    fuse,
    end: { y: yEnd },
    branch,
  });

  const xOf = (h: Holder, trunk: boolean) =>
    trunk ? lanes.xm : h === 'you' || h === 'closed' ? lanes.xb : lanes.xa;
  const anchors: Node[] = [];
  if (orb) {
    anchors.push({
      id: 'hero',
      holder: 'assistant',
      look: 'assistant',
      x: orb.x,
      y: orb.y + orb.r,
      right: orb.x,
      at: Number.NEGATIVE_INFINITY,
      glyph: false,
    });
  }
  const branchNodes: Node[] = [];
  for (const { r, y, right, z } of raw) {
    if (lanes.br && onBranch(r)) {
      branchNodes.push({
        zone: z,
        id: r.id,
        holder: 'you',
        look: 'yours',
        x: lanes.br.at(lanes.br.len).x,
        y,
        right,
        at: Number.POSITIVE_INFINITY,
        glyph: true,
        branch: true,
      });
      continue;
    }
    // a node after the lanes have joined stands on the trunk; one that closes the work before that, on yours
    const trunk = !!fuse && y >= fuse.y + fuse.bend - 0.5;
    anchors.push({
      zone: z,
      id: r.id,
      holder: r.hold,
      look: r.look ?? LOOKS[r.hold],
      x: xOf(r.hold, trunk),
      y,
      right,
      at: y - 24,
      glyph: true,
      trunk,
    });
  }

  // the stages and the nodes that stand with them: beside the stage when it leaves the room, else above and below it
  const scenes = new Map<string, SceneLay>();
  for (const section of document.querySelectorAll<HTMLElement>('section.scene[data-scene]')) {
    const id = section.dataset.scene as string;
    const spec = sceneSpec(id);
    const world = section.querySelector<HTMLElement>('.scene-world');
    if (!spec || !world) continue;
    // a demo pinned under the bar is laid from its section: its stage moves with the reader, the section does not
    const sb = section.dataset.kind === 'talk' ? box(section) : null;
    // (a desk that holds the whole screen has its words as a band above it: the work's nodes are the desk's, not the band's)
    // (and a phone's panels, the second and third demos, stand 16 px from the lanes with the nodes beside them)
    const stageEl =
      (section.dataset.kind === 'desk' && innerWidth >= 1100) ||
      (straight && section.dataset.kind !== 'talk' && section.dataset.mode !== 'stills')
        ? section.querySelector<HTMLElement>('[data-stage]')
        : null;
    // A demo that holds (styles/hold.css) stands, for the route, as the span it takes in the page: from the pin where it stands
    // before it sticks to the end of the held scroll. Its nodes are never beside it (the stage stands while the page goes on):
    // the first above, the rest under, on the passages.
    const holdPin = section.hasAttribute('data-held')
      ? section.querySelector<HTMLElement>('.hold-in')
      : null;
    let wb: ReturnType<typeof box>;
    if (holdPin) {
      const sec = box(section);
      const st = box(section.querySelector<HTMLElement>('[data-stage]') ?? world);
      const extra = Number.parseFloat(getComputedStyle(section, '::after').height) || 0;
      const y = sec.y + (Number.parseFloat(getComputedStyle(section).paddingTop) || 0);
      const h = holdPin.offsetHeight + extra;
      wb = { x: st.x, y, w: st.w, h, r: st.r, b: y + h };
    } else {
      wb = sb
        ? { ...sb, h: world.offsetHeight, b: sb.y + world.offsetHeight }
        : box(stageEl ?? world);
    }
    const beside = !holdPin && wb.x - lanes.xb >= (straight ? 12 : 22);
    const stops: Node[] = spec.stops.map((s, i) => {
      const y = beside
        ? wb.y + (i === 0 ? 28 : wb.h * s.f)
        : i === 0
          ? wb.y - 22
          : s.below === undefined
            ? wb.y + wb.h * s.f
            : wb.b + 28 + s.below * 46;
      return {
        id: s.id,
        holder: s.holder,
        look: s.look,
        // (the work that closes there closes on your lane: the approval is yours)
        x: s.holder === 'agents' || s.holder === 'assistant' ? lanes.xa : lanes.xb,
        y,
        // (the line of light a stop's work folds into and unfolds from reaches the stage's edge where the stage is the row that
        // unfolds, the desk; the phone is drawn by its own scene, and the line there is a short one)
        right: section.dataset.kind === 'phone' ? lanes.xb + 72 : wb.r,
        at: Number.POSITIVE_INFINITY,
        glyph: !s.quiet,
        driven: i > 0,
      };
    });
    const first = stops[0] as Node;
    // the work sets out as the stage comes into sight, so the stage opens as it appears
    // (a demo that pins under the bar is reached when it is well in the screen: it draws in as it comes, and takes the work then)
    first.at = wb.y - (sb ? 0.1 : 0.4) * innerHeight;
    scenes.set(id, { id, world, box: wb, beside, held: !!holdPin, stops });
    anchors.push(first);
  }
  anchors.sort((a, b) => a.y - b.y);
  // the first statement's light comes as the conversation is left behind
  const firstReal = anchors.find((a) => a.id !== 'hero');
  if (firstReal) firstReal.at = Math.min(firstReal.at, pass);
  let prev = Number.NEGATIVE_INFINITY;
  for (const a of anchors) {
    a.at = Math.max(a.at, prev);
    prev = a.at;
  }
  const byId = new Map(anchors.map((a) => [a.id, a]));
  for (const sc of scenes.values()) for (const s of sc.stops) byId.set(s.id, s);

  // From the mark: down the open space under it to the lane's horizontal run (the page is wide), or, on a narrow
  // page where the conversation lies right under the mark, round to the conversation's own lane and down it.
  let heroRoute: Route | null = null;
  if (orb) {
    const start = { x: orb.x, y: orb.y + orb.r };
    const m = lanes.ag.marks;
    const sMargin = m.get('margin') as number;
    if (wide) {
      // the open space under the mark to the lane's horizontal run, then the run's last bend into the margin
      const sBend = m.get('bend2') as number;
      const run = lanes.ag.at(sBend);
      heroRoute = chain([
        poly([start, { x: start.x, y: run.y }, run]),
        lanes.ag.between(sBend, sMargin),
      ]);
    } else {
      // round to the conversation's own lane, and down it, and along the bridge into the margin
      const sTop = 8;
      heroRoute = chain([arc(start, lanes.ag.at(sTop)), lanes.ag.between(sTop, sMargin)]);
    }
  }

  return {
    lanes,
    holds: [...zones.values()].filter((z) => z.cut || z.branch || raw.some((n) => n.z === z)),
    branch: branchNodes,
    anchors,
    byId,
    mainH,
    mainW: mr.width,
    yg0: lanes.bridgeEnd,
    yEnd,
    xa: lanes.xa,
    xb: lanes.xb,
    xm: lanes.xm,
    fused: !!fuse,
    wide,
    orb,
    conv,
    heroRoute,
    grid,
    scenes,
  };
}
// where the conversation's list stands in its container, from the last time the list was there to measure
let convIn: { dx: number; dy: number; w: number; h: number } | null = null;
