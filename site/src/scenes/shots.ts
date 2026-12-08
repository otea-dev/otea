// The desk of a scene whose screens are not a list: the real app's page (Talk, the pairing dialog…), captured
// from the running desk (scripts/capture-*.mjs) as the markup of the regions that change, laid in the desk's
// own frame. Going from one screen to the next morphs those regions (what stays is kept, so what the app
// animates in place can be; what is new arrives as the app's own parts do). What is written here is only the
// way from one captured screen to the next.

import { F, lerp } from '../../../ui/src/motion/curves.ts';
import { drive } from '../../../ui/src/motion/drive.ts';
import { fragmentOf, morphChildren, morphWith } from './morph.ts';
import { OrbMarks } from './orbs.ts';
import { fitBox, markFresh } from './shots-parts.ts';

export type ShotState = { regions: Record<string, string | null>; typed?: string };

export type ShotFrames = {
  lang: string;
  source: string;
  skeleton: string;
  // the selector of each region in the skeleton
  regions: Record<string, string>;
  states: Record<string, ShotState>;
};

export class Shots {
  readonly frames: ShotFrames;
  readonly orbs = new OrbMarks();
  private readonly host: HTMLElement;
  current: string | null = null;

  constructor(host: HTMLElement, frames: ShotFrames) {
    this.host = host;
    this.frames = frames;
  }

  state(name: string): ShotState {
    const s = this.frames.states[name];
    if (!s) throw new Error(`missing:${name}`);
    return s;
  }

  private region(name: string, within: ParentNode = this.host): Element {
    const selector = this.frames.regions[name];
    const el = selector ? within.querySelector(selector) : null;
    if (!el) throw new Error(`missing:region ${name}`);
    return el;
  }

  // The desk as a screen shows it, at once: nothing plays.
  mount(name: string) {
    const s = this.state(name);
    this.dispose();
    this.holding = false;
    this.revealed.clear();
    this.host.innerHTML = this.frames.skeleton;
    for (const [region, html] of Object.entries(s.regions)) {
      if (html !== null) this.region(region).innerHTML = html;
    }
    // The bar and the rail are the picture of a desk (and the phone's bar of a phone), no part of the story: out of
    // the keyboard's way, so Tab goes from the frame to the controls of the scene (the box, Enviar…).
    for (const chrome of this.host.querySelectorAll('header.topbar, .rail, nav.tabbar'))
      chrome.setAttribute('inert', '');
    this.orbs.find(this.host);
    // the conversation stands at its foot, as the app places it when it first reads it
    const box = this.host.querySelector<HTMLElement>('.hb-chat');
    if (box) box.scrollTop = box.scrollHeight;
    this.current = name;
  }

  jump(name: string) {
    this.mount(name);
  }

  // The box of Talk holding the first words of its message, as a person who has begun to write leaves it: the scene
  // goes on from there.
  prefill(text: string) {
    const box = this.host.querySelector<HTMLTextAreaElement>('.hb-composer textarea');
    if (!box) return;
    box.value = text;
    fitBox(box);
    const send = this.host.querySelector<HTMLButtonElement>('.hb-composer .hb-send');
    if (send) send.disabled = text === '';
  }

  // The page lifts the message over the thread and brings it back as the branch's chips: while it does, the chips of
  // the branch wait (hidden, in their places) and each one is let in by `reveal`, drawn as the app draws a branch.
  private holding = false;
  private revealed = new Set<number>();
  hold(on: boolean) {
    this.holding = on;
    if (on) this.revealed.clear();
    else this.reveal();
  }
  private branchItems() {
    return [...this.host.querySelectorAll<HTMLElement>('.hb-branch > li')];
  }
  private holdBranch() {
    for (const [i, li] of this.branchItems().entries()) {
      if (this.revealed.has(i)) continue;
      li.removeAttribute('data-fresh');
      li.setAttribute('data-held', '');
    }
  }
  // lets chip `i` in (all of them without an argument)
  reveal(i?: number) {
    for (const [n, li] of this.branchItems().entries()) {
      if (i !== undefined && n !== i) continue;
      this.revealed.add(n);
      if (!li.hasAttribute('data-held')) continue;
      li.removeAttribute('data-held');
      // each is let in at its own moment: the branch's stagger (150 ms a chip) is already in when they come
      li.style.setProperty('--i', '0');
      li.setAttribute('data-fresh', '');
    }
  }

  // From the screen on to another one: every region that changed is morphed. The new items of a branch draw
  // with the app's own ink (`data-fresh`), and the box that held the words lets them go.
  go(name: string) {
    const to = this.state(name);
    const from = this.current ? this.state(this.current) : null;
    for (const [region, html] of Object.entries(to.regions)) {
      if (html === null || html === from?.regions[region]) continue;
      const live = this.region(region);
      const next = fragmentOf(html);
      if (!this.holding) markFresh(next);
      morphWith(
        (el) => el.matches('.hb-branch > li'),
        () => morphChildren(live, next),
      );
    }
    this.current = name;
    if (this.holding) this.holdBranch();
    this.settleBox();
    this.followFoot();
  }

  // The newest turn stays in sight as the thread grows (a phone's thread is shorter than the page, so it scrolls): the
  // app settles the thread to its foot, and keeps it there while what it holds draws in (Hablar's own follow).
  private follow: ResizeObserver | null = null;
  private followFoot() {
    const box = this.host.querySelector<HTMLElement>('.hb-chat');
    const inner = box?.firstElementChild;
    if (!box || !inner) return;
    this.follow?.disconnect();
    const toFoot = () => {
      box.scrollTop = box.scrollHeight;
    };
    const from = box.scrollTop;
    if (box.scrollHeight - box.clientHeight - from > 8) {
      drive(560, (k) => {
        box.scrollTop = lerp(from, box.scrollHeight - box.clientHeight, F.settle(k));
      });
    }
    this.follow = new ResizeObserver(toFoot);
    this.follow.observe(inner);
    setTimeout(() => this.follow?.disconnect(), 4000);
  }

  // The box of Talk after a message was sent: empty and at its one line, as the app leaves it.
  private settleBox() {
    const box = this.host.querySelector<HTMLTextAreaElement>('.hb-composer textarea');
    if (!box || box.value === '') return;
    box.value = '';
    box.readOnly = false;
    fitBox(box);
  }

  rootNode(): HTMLElement {
    return this.host;
  }

  dispose() {
    this.follow?.disconnect();
    this.orbs.dispose();
    this.host.innerHTML = '';
  }
}
