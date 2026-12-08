// The phone of the «desk to phone» scene: the real phone UI, captured from a phone browser (scripts/capture-phone.mjs)
// and played in a page of its own, 390 px wide, so the app's styles see a phone (their media queries) and not the
// desk. The pairing screens are one page (the lane draws in, the node turns to your colour); Te toca and the task
// are the app's own list and pushed page, played by the Desk of the scenes in its phone form.
import { Desk, type DeskState, type Frames } from '../desk.ts';
import { fragmentOf, morphChildren, morphSoft } from '../morph.ts';

export type PhoneFrames = {
  lang: string;
  source: string;
  skeleton: string;
  states: Record<string, DeskState | { root: string }>;
};

const isPage = (s: unknown): s is { root: string } => !!s && typeof s === 'object' && 'root' in s;

export class PhoneScreen {
  private readonly desk: Desk;
  private readonly frames: PhoneFrames;
  private readonly root: HTMLElement;
  current: string | null = null;

  constructor(root: HTMLElement, frames: PhoneFrames) {
    this.root = root;
    this.frames = frames;
    // the app's screens (the list and the task) are the ones that are not pages
    const states = Object.fromEntries(
      Object.entries(frames.states).filter(([, s]) => !isPage(s)),
    ) as Frames['states'];
    this.desk = new Desk(
      root,
      { lang: frames.lang, source: frames.source, skeleton: frames.skeleton, states },
      { phone: true, layer: true },
    );
  }

  state(name: string) {
    const s = this.frames.states[name];
    if (!s) throw new Error(`missing:${name}`);
    return s;
  }

  // A screen at once: nothing plays.
  show(name: string) {
    const s = this.state(name);
    if (isPage(s)) {
      this.desk.dispose();
      this.root.innerHTML = s.root;
    } else this.desk.mount(name);
    this.current = name;
  }

  // From the screen on to another: the pairing page changes in place; the app opens as a page loads; inside the app
  // the list and the task move as the app moves them.
  async go(name: string): Promise<void> {
    const to = this.state(name);
    const from = this.current ? this.state(this.current) : null;
    if (isPage(to) && isPage(from)) {
      morphSoft('.pair-route, .pair-route .shape', () =>
        morphChildren(this.root, fragmentOf(to.root)),
      );
    } else if (isPage(to) || isPage(from) || !from) {
      this.show(name);
    } else {
      await this.desk.go(name);
    }
    this.current = name;
  }

  // The first element of the screen that matches, for the scene to point at and wait a click on.
  query(selector: string): HTMLElement | null {
    return this.root.querySelector<HTMLElement>(selector);
  }

  live(on: boolean) {
    this.desk.orbs.setLive(on);
  }
}
