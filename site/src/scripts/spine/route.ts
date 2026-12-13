// The route, read from the page: which elements are nodes, who holds the work at each, where the lanes join the trunk and
// open again, and from those the two lanes themselves (lanes.ts) and the faces of each demo's node.
//
// A section declares its part of the route with data attributes (documented at the top of ../spine.ts). The page is
// measured, never assumed: every height comes from the DOM, so a section that grows, moves or goes away changes the
// route and nothing else.
import { buildLanes, gridFor } from './lanes.ts';
import { type Holder, type HoldZone, type Layout, type LookK, main, type Node } from './model.ts';
import { sceneSpec } from './scene-looks.ts';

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
  line?: HTMLElement;
  end: boolean;
};

const FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING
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
      line: (el.matches('[data-spine-line]') ? el : el.querySelector('[data-spine-line]')) as
        | HTMLElement
        | undefined,
      end: d.spineEnd !== undefined,
    });
  }
  return out.sort((a, b) => (a.el.compareDocumentPosition(b.el) & FOLLOWING ? -1 : 1));
}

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
  const colR = box(col).r - Number.parseFloat(getComputedStyle(col).paddingRight);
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
  const sub = document.querySelector<HTMLElement>('.hero .sub');
  const pass = Math.max(lb.b + 20, wide && sub ? layoutBottom(sub) + 44 : 0);

  // A block that holds and has nodes in it draws them itself and they travel with it, so they are laid where the block stands in
  // the flow, whatever the scroll is when the page is laid out: the part of the block's way that is already taken (`shift`, 0
  // until it sticks) is taken out of what is measured in it.
  const zones = new Map<HTMLElement, HoldZone>();
  const zoneFor = (el: Element): HoldZone | undefined => {
    const sec = el.closest<HTMLElement>('.hold[data-held]');
    if (!sec) return undefined;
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

  // the nodes of the page, each at the middle of the first line of what it stands for
  const raw: { r: Raw; y: number; z?: HoldZone }[] = raws.map((r) => {
    const z = zoneFor(r.el);
    const sh = z?.shift ?? 0;
    const b = box(r.el);
    if (r.line) {
      const lb2 = box(r.line);
      const lh = Number.parseFloat(getComputedStyle(r.line).lineHeight) || lb2.h;
      // (a box that is taller than its text line, a chip, has its node at the middle of the box: `data-spine-mid`)
      if (r.line.hasAttribute('data-spine-mid')) return { r, y: lb2.y + lb2.h / 2 - sh, z };
      return { r, y: lb2.y + lh * 0.52 - sh, z };
    }
    // a row of discarded work (a sentence that may wrap) has its mark at the middle of its first line, not above it
    if (r.look === 'dropped') {
      const rg = document.createRange();
      rg.selectNodeContents(r.el);
      const first = rg.getClientRects()[0];
      if (first && first.height > 0)
        return { r, y: first.top + scrollY - org.y + first.height / 2 - sh, z };
    }
    return { r, y: b.y + 0.5 - sh, z };
  });

  // Under 600 the two lanes stay two, at x 14 and 28, from the bend under the hero to the close: they do not join the trunk
  // (the margin is too narrow to move them, and a lane that changes place or spacing is the one thing the page must not do)
  const straight = innerWidth < 600;
  const yOf = (el: Element) => box(el).y - (zoneFor(el)?.shift ?? 0);
  // where the lanes join the trunk and where it opens again: above the first heading of the join, and above the part's
  const joinTop = Math.min(
    ...[...document.querySelectorAll('main [data-trunk="join"]')].map(yOf),
    Number.POSITIVE_INFINITY,
  );
  const partEl = document.querySelector('[data-trunk="part"]');
  // the bend into the trunk takes this much road, as the app's own do: never shorter than 24
  const BEND = wide ? 56 : 44;
  // (the loop's own first bend is 56 above the headings: the join is done 20 above that)
  const fuse =
    !straight && Number.isFinite(joinTop) ? { y: joinTop - 56 - 20 - BEND, bend: BEND } : undefined;
  const part = fuse && partEl ? { y: yOf(partEl) - 24 - BEND, bend: BEND } : undefined;
  // the join of the lanes into the trunk, where a block that holds has it, is drawn by the block
  const joinZone = fuse
    ? zoneFor(document.querySelector('main [data-trunk="join"]') as Element)
    : undefined;
  if (joinZone && fuse) joinZone.cut = { y0: fuse.y, y1: fuse.y + fuse.bend };
  const endNode = raw.find((n) => n.r.end);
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
  // A loop of the trunk (from 1100, where the page has a right half to give it): the lane parts from the trunk in the gap above
  // the headings, goes down the right column past what the page takes, and below both columns comes back to the trunk. The
  // nodes that say `data-branch` stand on it, not on the trunk.
  const onLoop = (r: Raw) => r.el.dataset.branch !== undefined && innerWidth >= 1100 && !!fuse;
  const loopNodes = raw.filter((n) => onLoop(n.r));
  let loop: { y: number; x: number; foot: number } | undefined;
  const first = loopNodes[0];
  const yesCol = first?.r.el.closest<HTMLElement>('.yes-col');
  const cols = yesCol?.parentElement;
  if (first && yesCol && cols) {
    const lane0 = grid.snapX((xa + xb) / 2);
    // the lane keeps the distance to the words the trunk keeps: it stands that far left of the column
    const x = yesCol.getBoundingClientRect().left + scrollX - org.x - (L - lane0);
    const sh = first.z?.shift ?? 0;
    // (the run is 40 above the headings' top, in the gap between the sections; the bend is 16 high; the foot's run is 48 above
    // the columns' foot, which has the room for it)
    loop = { y: joinTop - 40 - 16, x, foot: box(cols).b - sh - 48 };
    if (first.z) first.z.branch = true;
  }
  const lanes = buildLanes({
    grid,
    conv,
    pass,
    margin: { xa, xb },
    detours,
    fuse,
    part,
    end: { y: yEnd },
    loop,
  });
  const loopX = lanes.br ? lanes.br.at(lanes.br.marks.get('down') ?? 0).x : 0;

  const nodes: Node[] = [];
  const scenes = new Map<string, Node[]>();
  for (const { r, y, z } of raw) {
    // a demo's node has a face for each way its work can look
    const spec = sceneSpec(r.id);
    if (spec) {
      const faces = spec.looks.map(
        (lk, face): Node => ({
          zone: z,
          id: r.id,
          holder: lk.holder,
          look: lk.look,
          x: lk.holder === 'agents' || lk.holder === 'assistant' ? lanes.xa : lanes.xb,
          y,
          scene: r.id,
          face,
        }),
      );
      scenes.set(r.id, faces);
      nodes.push(...faces);
      continue;
    }
    if (lanes.br && onLoop(r)) {
      nodes.push({
        zone: z,
        id: r.id,
        holder: r.hold,
        look: r.look ?? LOOKS[r.hold],
        x: loopX,
        y,
        branch: true,
      });
      continue;
    }
    // a node between the join and the opening stands on the trunk
    const trunk = !!fuse && y >= fuse.y + fuse.bend - 0.5 && (!part || y < part.y);
    nodes.push({
      zone: z,
      id: r.id,
      holder: r.hold,
      look: r.look ?? LOOKS[r.hold],
      x: trunk ? lanes.xm : r.hold === 'you' || r.hold === 'closed' ? lanes.xb : lanes.xa,
      y,
    });
  }

  return {
    lanes,
    holds: [...zones.values()].filter((z) => z.cut || z.branch || nodes.some((n) => n.zone === z)),
    nodes,
    scenes,
    mainH,
    mainW: mr.width,
    yg0: lanes.bridgeEnd,
    yEnd,
    xa: lanes.xa,
    xb: lanes.xb,
    xm: lanes.xm,
    fused: !!fuse,
    wide,
    conv,
    col: { l: L, r: colR },
    grid,
  };
}
// where the conversation's list stands in its container, from the last time the list was there to measure
let convIn: { dx: number; dy: number; w: number; h: number } | null = null;
