// The desk of the scenes: the real app's screens, captured from the running desk (scripts/capture-*.mjs),
// played with the real app's code. The list is the app's own LaneList, given the blocks the desk gave it,
// so a task that changes lane runs the app's handoff (Plegar) and its counts roll as they do there. The
// sheet opens with the app's own parts (a Choreo of the motion engine, the route drawn in, the pen from
// the row), the moves swap as the app swaps them, and the words that change swap as Swap does. What is
// written here is only the way from one captured screen to the next.
import { createElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { en } from '../../../ui/src/i18n/en.ts';
import { es } from '../../../ui/src/i18n/es.ts';
import { popParts } from '../../../ui/src/kit/pop/Pop.tsx';
import { type LaneBlock, LaneList, type LaneListHandle } from '../../../ui/src/lanes/LaneList.tsx';
import { motionBus } from '../../../ui/src/motion/bus.ts';
import { Choreo, part } from '../../../ui/src/motion/choreo.ts';
import { C } from '../../../ui/src/motion/curves.ts';
import { reduced } from '../../../ui/src/motion/reduced.ts';
import { relayoutList } from '../../../ui/src/motion/relayout.ts';
import { sheetParts } from '../../../ui/src/phone/sheet-parts.ts';
import { notesParts } from '../../../ui/src/views/detail/notes-parts.ts';
import { openParts } from '../../../ui/src/views/detail/open-parts.ts';
import { Pen } from '../../../ui/src/views/detail/pen.ts';
import { drawRoute } from '../../../ui/src/views/detail/Route.tsx';
import { fragmentOf, morphChildren, morphWith } from './morph.ts';
import { OrbMarks } from './orbs.ts';

export type CapturedBlock =
  | {
      kind: 'row';
      key: string;
      lane: 'ag' | 'you' | 'none';
      look: string;
      sec: string;
      className: string;
      child: boolean;
      selected: boolean;
      inert: boolean;
      content: string;
    }
  | {
      kind: 'sec';
      key: string;
      title: string;
      count: number;
      gloss?: string;
      glossTip?: string;
      actionHtml?: string;
    }
  | { kind: 'empty'; key: string; big: boolean; content: string }
  | { kind: 'other'; key: string; className: string; content: string };

export type DeskState = {
  topbar: string;
  navs: string;
  head: string;
  blocks: CapturedBlock[];
  narrow: boolean;
  listw: string;
  sheet: string | null;
  // the dialogs and toasts over the page (the desk's #layer)
  layer: string;
  // the phone's bar (Te toca · Asistente · Panel), which stands outside the app's frame
  tabbar?: string | null;
  typed?: string;
};

export type Frames = {
  lang: string;
  source: string;
  skeleton: string;
  states: Record<string, DeskState>;
};

// ── captured markup, as React elements: LaneList takes the row's words as nodes ──
const NS_ATTR: Record<string, string> = {
  class: 'className',
  for: 'htmlFor',
  tabindex: 'tabIndex',
};
const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

function styleOf(css: string): Record<string, string> {
  const o: Record<string, string> = {};
  for (const decl of css.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const k = decl.slice(0, i).trim();
    if (k) o[k.startsWith('--') ? k : camel(k)] = decl.slice(i + 1).trim();
  }
  return o;
}

function nodeToReact(n: Node, i: number): ReactNode {
  if (n.nodeType === 3) return n.nodeValue;
  if (n.nodeType !== 1) return null;
  const e = n as Element;
  const props: Record<string, unknown> = { key: i };
  for (const { name, value } of [...e.attributes]) {
    if (name === 'style') props.style = styleOf(value);
    else if (name.startsWith('data-') || name.startsWith('aria-')) props[name] = value;
    else props[NS_ATTR[name] ?? camel(name)] = value === '' && name !== 'class' ? true : value;
  }
  return createElement(e.tagName.toLowerCase(), props, ...[...e.childNodes].map(nodeToReact));
}

export function htmlToReact(html: string): ReactNode {
  const nodes = [...fragmentOf(html).childNodes];
  return nodes.length ? nodes.map(nodeToReact) : null;
}

function blocksOf(blocks: CapturedBlock[]): LaneBlock[] {
  return blocks.map((b): LaneBlock => {
    if (b.kind === 'row')
      return {
        kind: 'row',
        key: b.key,
        lane: b.lane,
        look: b.look as never,
        sec: b.sec,
        ...(b.className ? { className: b.className } : {}),
        child: b.child,
        selected: b.selected,
        inert: b.inert,
        content: htmlToReact(b.content),
      };
    if (b.kind === 'sec')
      return {
        kind: 'sec',
        key: b.key,
        title: b.title,
        count: b.count,
        ...(b.gloss ? { gloss: b.gloss, glossTip: b.glossTip ?? '' } : {}),
      };
    if (b.kind === 'empty')
      return { kind: 'empty', key: b.key, big: b.big, content: htmlToReact(b.content) };
    return { kind: 'other', key: b.key, className: b.className, content: htmlToReact(b.content) };
  });
}

const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) =>
  r.querySelector(s) as T;

const LAYER_KINDS = ['nsheet', 'toast'] as const;

const idle = () =>
  new Promise<void>((res) => {
    if (!motionBus.inFlight()) return res();
    const off = motionBus.onIdle(() => {
      off();
      res();
    });
  });

export class Desk {
  readonly frames: Frames;
  private readonly catalog: Record<string, string>;
  private readonly host: HTMLElement;
  private readonly rootEl: HTMLElement;
  private react: ReturnType<typeof createRoot> | null = null;
  private handle: LaneListHandle | null = null;
  private pen: Pen | null = null;
  readonly orbs = new OrbMarks();
  private mountEl: HTMLElement | null = null;
  private choreo: { frame: Choreo; inner: Choreo } | null = null;
  current: string | null = null;

  // `phone`: the screens are the phone's (the item is a page pushed over the list, and the bar is the phone's).
  // `layer`: the screens carry the dialogs and toasts over the page, and the scene plays them.
  private readonly phone: boolean;
  private readonly withLayer: boolean;
  constructor(
    host: HTMLElement,
    frames: Frames,
    options: { phone?: boolean; layer?: boolean } = {},
  ) {
    this.host = host;
    this.frames = frames;
    this.phone = options.phone ?? false;
    this.withLayer = options.layer ?? false;
    this.catalog = (frames.lang === 'es' ? es : en) as unknown as Record<string, string>;
    this.rootEl = document.documentElement;
  }

  state(name: string): DeskState {
    const s = this.frames.states[name];
    if (!s) throw new Error(`missing:${name}`);
    return s;
  }

  // The desk before anything has happened: the captured frame (the bar, the rail, the page), the list
  // empty. `name` is the screen it starts on.
  mount(name: string) {
    const first = this.state(name);
    this.dispose();
    this.host.innerHTML = this.frames.skeleton;
    const app = $('.app', this.host);
    const lanes = $('.lanes', app);
    const mount = document.createElement('div');
    lanes.replaceWith(mount);
    this.rootEl.style.setProperty('--listw', first.listw || '520px');
    this.fill(app, first);
    // The bar and the rail are the picture of a desk, no part of the story: out of the keyboard's way, so
    // Tab goes from the frame to the controls of the scene (the list, the sheet's Aprobar and Devolver…).
    for (const chrome of this.host.querySelectorAll('header.topbar, .rail, nav.tabbar'))
      chrome.setAttribute('inert', '');
    this.mountEl = mount;
    this.react = createRoot(mount);
    this.render(first);
    // the list is where the app puts it: a child of the page's column
    const list = $('.lanes', mount);
    mount.replaceWith(list);
    this.handle?.redraw();
    this.orbs.find(this.host);
    if (first.sheet) this.placeSheet(first, false);
    this.current = name;
  }

  dispose() {
    this.pen?.stop();
    this.pen = null;
    this.choreo = null;
    this.motions.clear();
    this.orbs.dispose();
    // the list went out of the mount that React renders into: it goes back before React lets go of it
    const list = this.handle?.el;
    if (list && this.mountEl && list.parentNode !== this.mountEl) this.mountEl.appendChild(list);
    this.react?.unmount();
    this.react = null;
    this.handle = null;
    this.host.innerHTML = '';
    this.rootEl.style.removeProperty('--listw');
  }

  // Regions that are plain markup in the desk: the bar's right end, the rail's lists, the page's head.
  private fill(app: HTMLElement, s: DeskState) {
    $('header.topbar .tb-end', app).innerHTML = s.topbar;
    $('.rail .navs', app).innerHTML = s.navs;
    $('section.listcol > header.head', app).innerHTML = s.head;
    const view = $('main.main > .view', app);
    view.classList.toggle('narrow', s.narrow);
    view.classList.toggle('chead', s.narrow);
    const bar = this.host.querySelector('nav.tabbar');
    if (bar && s.tabbar) bar.innerHTML = s.tabbar;
    const layer = this.layerEl();
    if (layer && this.withLayer) layer.innerHTML = s.layer;
  }

  // Where the dialogs and toasts go: the layer the captured phone brings, else the frame's own.
  private layerEl(): HTMLElement | null {
    return (
      this.host.querySelector<HTMLElement>('#layer') ??
      this.host.ownerDocument.getElementById('layer')
    );
  }

  private render(s: DeskState) {
    const blocks = blocksOf(s.blocks);
    flushSync(() =>
      this.react?.render(
        createElement(LaneList, {
          list: 'toca',
          blocks,
          handle: (h: LaneListHandle | null) => {
            this.handle = h;
          },
        }),
      ),
    );
  }

  // Sheet, divider and the pen's line, laid in the page as the detail host lays them.
  private placeSheet(s: DeskState, animate: boolean) {
    const main = $('main.main', this.host);
    const view = $('.view', main);
    const divider = document.createElement('div');
    divider.className = 'divider';
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-orientation', 'vertical');
    divider.setAttribute('aria-label', this.catalog['sheet.divider'] ?? '');
    divider.tabIndex = -1;
    divider.innerHTML = '<i class="dl"></i><i class="grip"></i>';
    const sheet = document.createElement('article');
    sheet.className = 'sheet';
    sheet.setAttribute('aria-label', this.catalog['sheet.label'] ?? '');
    sheet.innerHTML = s.sheet ?? '';
    const link = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    link.setAttribute('class', 'link');
    link.setAttribute('aria-hidden', 'true');
    const fxl = main.querySelector('.fxl');
    for (const e of [divider, sheet, link]) main.insertBefore(e, fxl);
    if (this.phone) return this.pushSheet(s, sheet, divider, view, animate);
    this.rootEl.style.setProperty('--listw', s.listw);
    const apply = () => {
      view.classList.add('narrow', 'chead');
    };
    const row = s.blocks.find((b) => b.kind === 'row' && b.selected);
    this.pen = new Pen(
      link,
      () => main,
      () => sheet,
    );
    if (row) this.pen.id = row.key;
    if (!animate) {
      apply();
      this.handle?.redraw();
      this.pen.u = 1;
      this.pen.draw();
      return;
    }
    // The list compacts beside the sheet (a FLIP of its leaves), the sheet's frame and content come in
    // as the detail host's own parts, the route draws in, and the pen reaches from the row.
    relayoutList(view, true, apply);
    const parts = openParts(sheet, divider, { phone: false, mainHeight: main.clientHeight });
    this.choreo = { frame: new Choreo(parts.frame), inner: new Choreo(parts.inner) };
    void this.choreo.frame.go(1);
    void this.choreo.inner.go(1);
    drawRoute(sheet.querySelector('.route-wrap'));
    this.pen.u = 0;
    this.pen.to(1, 140);
  }

  // The phone's item is a page pushed over the list: it slides in and the list slides away under it, with
  // its content resolving after (the detail host's own parts, in their phone form).
  private pushSheet(
    s: DeskState,
    sheet: HTMLElement,
    divider: HTMLElement,
    view: HTMLElement,
    animate: boolean,
  ) {
    void s;
    if (!animate) return;
    const parts = openParts(sheet, divider, { phone: true, view });
    // The list slides a quarter of its width away under the page, and the strip of it left beside the page's edge showed
    // letters cut at the screen's edge: it fades as it goes (and comes back as the page leaves, the parts being mirrored).
    const fade = part(view, { opacity: 1 }, { opacity: 0 }, 200, 'drift', 0);
    this.choreo = { frame: new Choreo([...parts.frame, fade]), inner: new Choreo(parts.inner) };
    void this.choreo.frame.go(1).then(() => {
      // the list stands under the page, out of sight: it no longer paints (a part of it showed at the page's edge)
      if (this.choreo) view.style.visibility = 'hidden';
    });
    void this.choreo.inner.go(1);
    drawRoute(sheet.querySelector('.route-wrap'));
  }

  // The page goes back as it came (the same parts, mirrored), and what it left is taken away.
  private async closeSheet() {
    const c = this.choreo;
    this.choreo = null;
    if (!c) return;
    const view = this.host.querySelector<HTMLElement>('main.main > .view');
    if (view) view.style.visibility = '';
    await Promise.all([c.frame.go(0), c.inner.go(0)]);
    for (const el of this.host.querySelectorAll(
      'main.main > :is(article.sheet, .divider, svg.link)',
    ))
      el.remove();
    c.frame.cancel();
    c.inner.cancel();
  }

  // Shows a screen at once: nothing plays.
  jump(name: string) {
    this.mount(name);
  }

  // From the screen on to another one, with the motion the desk makes for the change. Resolves once the
  // handoff in flight has landed.
  async go(name: string): Promise<void> {
    const to = this.state(name);
    const from = this.current ? this.state(this.current) : null;
    const app = $('.app', this.host);
    const layer = this.layerEl();
    // the dialogs and toasts over the page, which come and go by their own gestures
    const nextLayer =
      layer && this.withLayer && from?.layer !== to.layer ? fragmentOf(to.layer) : null;
    const left = layer && nextLayer ? this.leaveLayer(layer, nextLayer) : null;
    // A toast that leaves goes before the list moves: the list's change runs where the toast stands, and its edge
    // would cross the words that settle there.
    if (left && layer?.querySelector('.toast') && !nextLayer?.querySelector('.toast')) await left;
    // a quiet line that changes its words or its place waits out of sight while the list changes round it
    const hushed = this.hush(from, to);
    if (hushed.length) await Promise.all(hushed.map((a) => a.finished.catch(() => undefined)));
    // the list: the app's handoff, run by LaneList as the blocks change
    this.render(to);
    this.holdArrivals(from, to);
    // the rest of the page: what changed, morphed (counts roll at the handoff's half)
    if (from?.topbar !== to.topbar)
      morphChildren($('header.topbar .tb-end', app), fragmentOf(to.topbar));
    if (from?.navs !== to.navs) morphChildren($('.rail .navs', app), fragmentOf(to.navs));
    if (from?.head !== to.head)
      morphChildren($('section.listcol > header.head', app), fragmentOf(to.head));
    if (from?.tabbar !== to.tabbar && to.tabbar) {
      const bar = this.host.querySelector('nav.tabbar');
      if (bar) morphChildren(bar, fragmentOf(to.tabbar));
    }
    const sheetDone = (async () => {
      if (to.sheet && !from?.sheet) this.placeSheet(to, true);
      else if (to.sheet && from?.sheet && to.sheet !== from.sheet) this.swapSheet(to.sheet);
      else if (!to.sheet && from?.sheet) await this.closeSheet();
    })();
    // A toast comes once the page and the list have settled: it comes in over the part of the page that is still moving,
    // and its words crossed the ones that were going to their place.
    const toastComes = !!nextLayer?.querySelector('.toast') && !layer?.querySelector('.toast');
    const layerDone =
      layer && nextLayer && left
        ? left.then(async () => {
            if (toastComes) {
              await sheetDone;
              await idle();
            }
            this.arriveLayer(layer, nextLayer);
          })
        : null;
    await sheetDone;
    await layerDone;
    this.current = name;
    await idle();
    this.handle?.redraw();
    this.unhush(hushed);
  }

  // The quiet line of a lane («Sin atascos, preguntas para ti…») is one element that the list keeps while it changes its
  // words and goes down to make room for a row that arrives; the row and the line were painted on each other on the way.
  // It fades out before the change begins (these are its animations, held at nothing) and comes back once the list has
  // settled.
  private hush(from: DeskState | null, to: DeskState): Animation[] {
    if (!from || reduced()) return [];
    const out: Animation[] = [];
    to.blocks.forEach((b, i) => {
      if (b.kind !== 'empty') return;
      const j = from.blocks.findIndex((x) => x.kind === 'empty' && x.key === b.key);
      const was = from.blocks[j];
      if (was?.kind !== 'empty' || (j === i && was.content === b.content)) return;
      const el = this.host.querySelector<HTMLElement>(
        `.lanes .empty[data-k="${CSS.escape(b.key)}"]:not(.ghost)`,
      );
      if (!el) return;
      out.push(
        el.animate([{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }], {
          duration: 140,
          easing: C.drift,
          fill: 'forwards',
        }),
      );
    });
    return out;
  }

  // A row that is handed to you unfolds at its place while what is under it is still on its way down to make room: for a
  // moment its words stood over theirs. Its words come in a little after the others have gone by (the row's own node and
  // line are the engine's, and begin at once).
  private holdArrivals(from: DeskState | null, to: DeskState) {
    if (!from || reduced()) return;
    const had = new Set(from.blocks.map((b) => b.key));
    for (const b of to.blocks) {
      if (b.kind !== 'row' || had.has(b.key)) continue;
      const lift = this.host.querySelector<HTMLElement>(
        `.lanes .row[data-k="${CSS.escape(b.key)}"]:not(.ghost) > .lift`,
      );
      for (const words of lift?.querySelectorAll<HTMLElement>(':scope > :not(.band, .nd)') ?? [])
        words.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 200,
          delay: 150,
          easing: C.drift,
          fill: 'backwards',
        });
    }
  }

  private unhush(held: Animation[]) {
    for (const a of held) {
      const el = (a.effect as KeyframeEffect | null)?.target;
      a.cancel();
      el?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 340, easing: C.drift });
    }
  }

  // A sheet from below (the phone's Devolver…) and a toast come in and go out by the app's own gestures (the parts of
  // phone/sheet-parts.ts and kit/pop/Pop.tsx, the way BottomSheet and the toast host run them), not as markup that
  // appears: what leaves plays its gesture back and is then taken away; what arrives is placed and plays it.
  private readonly motions = new Map<string, Choreo>();
  private motionFor(kind: 'nsheet' | 'toast', layer: HTMLElement): Choreo | null {
    const el = layer.querySelector<HTMLElement>(`.${kind}`);
    if (!el) return null;
    const had = this.motions.get(kind);
    if (had) return had;
    const parts =
      kind === 'nsheet'
        ? sheetParts({
            scrim: layer.querySelector('.scrim'),
            sheet: el,
            grab: el.querySelector('.grab'),
            items: [...el.querySelectorAll('[data-i]')],
          })
        : [
            // (it closes at once, as before its words were held back: the close is not the open played back from its end)
            ...popParts(el, 'top').map((p) => ({ ...p, d1: 0 })),
            // (its words come when its ground has covered what stands under it: before, they stood over the page's own)
            ...[el.querySelector('.msgs'), el.querySelector('.tbtns')].flatMap((x, i) => [
              part(x, { opacity: 0 }, { opacity: 1 }, 360, 'drift', i ? 484 : 450, { d1: 0 }),
              part(
                x,
                { transform: 'translateY(-3px)' },
                { transform: 'translateY(0px)' },
                400,
                'glide',
                i ? 484 : 450,
                { d1: 0 },
              ),
            ]),
          ];
    const choreo = new Choreo(parts);
    this.motions.set(kind, choreo);
    return choreo;
  }

  // what is leaving plays its gesture back first
  private async leaveLayer(layer: HTMLElement, next: Element) {
    const leaving = LAYER_KINDS.filter(
      (k) => layer.querySelector(`.${k}`) && !next.querySelector(`.${k}`),
    );
    await Promise.all(leaving.map((k) => this.motionFor(k, layer)?.go(0)));
    for (const k of leaving) this.motions.delete(k);
  }

  private arriveLayer(layer: HTMLElement, next: Element) {
    const kinds = LAYER_KINDS;
    const arriving = kinds.filter(
      (k) => !layer.querySelector(`.${k}`) && next.querySelector(`.${k}`),
    );
    // a toast that replaces another is the same toast with other words
    morphWith(
      (el) => arriving.some((k) => el.matches(`.${k}${k === 'nsheet' ? ', .scrim' : ''}`)),
      () => morphChildren(layer, next),
    );
    // they arrive while the page goes on
    for (const k of arriving) void this.motionFor(k, layer)?.go(1);
  }

  private swapSheet(html: string) {
    const sheet = $('article.sheet', this.host);
    const live = sheet.querySelector(':scope > .sheet-in');
    const next = fragmentOf(html).querySelector(':scope > .sheet-in');
    const hadNotes = !!live?.querySelector('.notes');
    // where the block below the form sat before the form came in (the app takes it when Devolver… is pressed)
    const belowTop = live?.querySelector('.d-details')?.getBoundingClientRect().top ?? null;
    if (live && next) {
      const opened: Element[] = [];
      morphWith(
        (el) => {
          const own = el.matches('.notes');
          if (own) opened.push(el);
          return own;
        },
        () => morphChildren(live, next),
      );
      for (const n of opened) if (!hadNotes) this.openNotes(n as HTMLElement, sheet, belowTop);
      // What stands under the form starts from where it sat before the form came in, which is where the line under the moves
      // stands now: its words come in a little after, once they are clear of it.
      if (opened.length && !hadNotes)
        for (const x of live.querySelectorAll<HTMLElement>('.d-said, .d-details, .d-main'))
          x.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 260,
            delay: 100,
            easing: C.drift,
            fill: 'backwards',
          });
    }
    // the row's pen follows whatever moves it
    this.pen?.followFor(900);
  }

  // The notes form opens as NotesForm opens it (the app's own parts): its line inks across, the box
  // unrolls, what is under it makes room (from where it sat before the form came in), and its parts
  // resolve one after another.
  private openNotes(node: HTMLElement, sheet: HTMLElement, belowTop: number | null) {
    const pressed = sheet.querySelector('.acts .actions .btn.on');
    const parts = notesParts(node, pressed, belowTop);
    void new Choreo(parts).go(1);
    // the box comes into view, no more than needed (the app scrolls it there after 220 ms)
    window.setTimeout(() => {
      const over = node.getBoundingClientRect().bottom - sheet.getBoundingClientRect().bottom + 20;
      if (over > 0) sheet.scrollTo({ top: sheet.scrollTop + over, behavior: 'smooth' });
    }, 220);
  }

  rootNode(): HTMLElement {
    return this.host;
  }

  get list(): HTMLElement | null {
    return this.handle?.el ?? null;
  }
}
