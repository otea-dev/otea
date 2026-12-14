// The way from the desk's pairing dialog to the phone, in the frame of the «desk to phone» scene. There is no desk behind and no
// camera: the dialog stands alone on the page's dots; when the phone scans it, the dialog folds into a line (260 ms), the
// phone's outline is drawn out of that line in ink (760 ms), and its screen resolves 90 ms after the pen has begun. The word
// «camera» is the scene's step (the phone's camera reads the code).
import { C } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';

export type Look = 'desk' | 'phone';

const FOLD = 260;
const INK = 760;
const RESOLVE_AFTER = 90;

export class Camera {
  at: Look = 'desk';
  private readonly world: HTMLElement;
  private readonly phone: HTMLElement;
  private running: Animation[] = [];

  constructor(world: HTMLElement, phone: HTMLElement) {
    this.world = world;
    this.phone = phone;
  }

  private get dialog(): HTMLElement | null {
    return this.world.querySelector<HTMLElement>('#layer .dialog');
  }
  private get ink(): SVGRectElement | null {
    return this.phone.querySelector<SVGRectElement>('.phone-ink rect');
  }
  private get screen(): HTMLElement | null {
    return this.phone.querySelector<HTMLElement>('.phone-screen');
  }
  private stop() {
    for (const a of this.running.splice(0)) a.cancel();
    for (const el of [this.dialog, this.ink, this.screen]) if (el) el.style.cssText = '';
  }

  // the dialog alone, or the phone alone, at once
  set(at: Look) {
    this.stop();
    this.at = at;
    this.world.dataset.camera = at;
  }

  // the dialog folds into a line, the phone's outline is drawn out of it, the screen resolves
  async to(at: Look, _ms = 0) {
    if (at === this.at) return;
    if (at === 'desk' || reduced()) {
      this.set(at);
      return;
    }
    this.stop();
    const dialog = this.dialog;
    const ink = this.ink;
    const screen = this.screen;
    this.at = at;
    if (!dialog || !ink || !screen) {
      this.world.dataset.camera = at;
      return;
    }
    // the phone is there, drawn by its pen: the outline starts as nothing, the screen as a line
    this.world.dataset.camera = 'drawing';
    ink.style.strokeDashoffset = '1';
    screen.style.opacity = '0';
    const keep = (a: Animation) => {
      this.running.push(a);
      return a;
    };
    // (it fades as it folds: squeezed to a strip, the words that stand at its middle were cut across and stayed on the screen as
    // letters with no tops or feet)
    const fold = keep(
      dialog.animate(
        [
          { clipPath: 'inset(0 0 0 0)', opacity: 1 },
          { clipPath: 'inset(50% 0 50% 0)', opacity: 0 },
        ],
        {
          duration: FOLD,
          easing: C.settle,
          fill: 'forwards',
        },
      ),
    );
    await fold.finished.catch(() => undefined);
    if (this.at !== at) return;
    // the line goes as the pen draws the outline out of it
    keep(
      dialog.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: INK * 0.5,
        easing: C.drift,
        fill: 'forwards',
      }),
    );
    const pen = keep(
      ink.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
        duration: INK,
        easing: C.ink,
        fill: 'forwards',
      }),
    );
    const resolve = keep(
      screen.animate(
        [
          { opacity: 0, clipPath: 'inset(50% 0 50% 0 round 38px)' },
          { opacity: 1, clipPath: 'inset(0 0 0 0 round 38px)' },
        ],
        { duration: 460, delay: RESOLVE_AFTER, easing: C.glide, fill: 'forwards' },
      ),
    );
    await Promise.all([pen.finished, resolve.finished]).catch(() => undefined);
    if (this.at !== at) return;
    this.set(at);
  }
}
