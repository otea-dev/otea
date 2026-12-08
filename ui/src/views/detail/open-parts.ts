import { leaveTogether, mirrorDelays, type Part, part } from '../../motion/choreo.ts';
import { T, Tt } from '../../motion/time.ts';

// Closing beside the list, the sheet, its divider and the pen leave together within one fade; only
// then does the list widen (sweep #6), so no row slides under a sheet that still shows.
export const LEAVE = T.fade;

// What the open gesture needs of the page around the sheet: whether the item is a pushed page (the
// phone) and the view that slides away under it; or the room beside the list the divider is drawn
// over (its height, undefined while the page is not there).
export type OpenAround =
  | { phone: true; view: Element | null | undefined }
  | { phone: false; mainHeight?: number | undefined };

// The open gesture's parts (mock:2936-2947): the divider draws down, the sheet fades and slides,
// its content resolves. On the phone the close is the same parts mirrored; beside the list they
// leave together (LEAVE). The frame and the content are two Choreos sharing one mirror, so the
// content can be swapped without touching the frame. The detail host plays it, and so does the
// site's scene, which captures the app's screens and must open the sheet the way the app does.
export function openParts(
  sheet: HTMLElement,
  divider: HTMLElement | null,
  around: OpenAround,
): { frame: Part[]; inner: Part[] } {
  const content = [...sheet.querySelectorAll(':scope > .sheet-in:not(.sheet-old) [data-c]')];
  if (around.phone) {
    const frame: Part[] = [
      part(
        sheet,
        { transform: 'translateX(100%)' },
        { transform: 'translateX(0%)' },
        560,
        'settle',
        0,
      ),
      part(
        around.view,
        { transform: 'translateX(0%)' },
        { transform: 'translateX(-24%)' },
        560,
        'settle',
        0,
      ),
      part(sheet, { opacity: 0 }, { opacity: 1 }, 1, 'drift', 0, { ronly: true }),
    ];
    const inner = content
      .slice(0, 6)
      .map((c, i) => part(c, { opacity: 0 }, { opacity: 1 }, 420, 'drift', 120 + 30 * i));
    mirrorDelays([...frame, ...inner]);
    return { frame, inner };
  }
  const dl = divider?.querySelector<HTMLElement>('.dl') ?? null;
  if (dl) dl.style.transformOrigin = '0 0';
  const h = Math.min(400, around.mainHeight ?? 400);
  const frame: Part[] = [
    part(dl, { transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }, Tt.line(h) + 80, 'ink', 40),
    part(sheet, { opacity: 0 }, { opacity: 1 }, 360, 'drift', 60),
    part(
      sheet,
      { transform: 'translateX(28px)' },
      { transform: 'translateX(0px)' },
      600,
      'settle',
      60,
    ),
  ];
  const inner = content.flatMap((c, i) => [
    part(c, { opacity: 0 }, { opacity: 1 }, 420, 'drift', 100 + 30 * i),
    part(
      c,
      { transform: 'translateY(8px)' },
      { transform: 'translateY(0px)' },
      480,
      'glide',
      100 + 30 * i,
    ),
  ]);
  leaveTogether([...frame, ...inner], LEAVE);
  mirrorDelays([...frame, ...inner]);
  return { frame, inner };
}
