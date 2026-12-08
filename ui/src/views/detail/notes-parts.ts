import { type Part, part } from '../../motion/choreo.ts';

// The notes form's parts, as it opens from «Devolver…» (SPEC §10.3, mock:3108-3141): a line leads
// from the pressed button's centre, the surface unrolls, what is under it makes room (it was
// `belowTop` where the block below sat before the form opened, else the form's own height), and the
// fields resolve one after another. NotesForm plays it; so does the site's scene, whose captured
// screen swaps the form in and must open it as the app does.
export function notesParts(
  node: HTMLElement,
  button: Element | null | undefined,
  belowTop: number | null,
): Part[] {
  const sheet = node.closest('.sheet-in');
  const line = node.querySelector<HTMLElement>('.nline');
  const surf = node.querySelector('.nsurf');
  const er = node.getBoundingClientRect();
  if (line) {
    const br = button?.getBoundingClientRect();
    line.style.transformOrigin = br ? `${br.left + br.width / 2 - er.left}px 0` : '0 0';
  }
  const details = sheet?.querySelector('.d-details');
  const h =
    belowTop != null && details ? details.getBoundingClientRect().top - belowTop : er.height + 22;
  const sibs = ['.d-said', '.d-details', '.d-main', '.d-hist']
    .map((s) => sheet?.querySelector(s))
    .filter(
      (x): x is Element =>
        !!x &&
        getComputedStyle(x).gridColumnStart !== '2' &&
        x.getBoundingClientRect().top > er.top,
    );
  return [
    part(line, { transform: 'scaleX(0.001)' }, { transform: 'scaleX(1)' }, 420, 'ink', 0),
    part(
      surf,
      { clipPath: 'inset(0px 0px 100% 0px)' },
      { clipPath: 'inset(0px 0px 0px 0px)' },
      440,
      'settle',
      60,
    ),
    part(
      surf,
      { transform: 'translateY(-10px)' },
      { transform: 'translateY(0px)' },
      440,
      'settle',
      60,
    ),
    ...sibs.map((s) =>
      part(
        s,
        { transform: `translateY(${-h}px)` },
        { transform: 'translateY(0px)' },
        440,
        'settle',
        60,
      ),
    ),
    ...[...node.querySelectorAll('[data-i]')].flatMap((x, i) => [
      part(x, { opacity: 0 }, { opacity: 1 }, 340, 'drift', 140 + 34 * i),
      part(
        x,
        { transform: 'translateY(-4px)' },
        { transform: 'translateY(0px)' },
        380,
        'glide',
        140 + 34 * i,
      ),
      part(x, { filter: 'blur(1px)' }, { filter: 'blur(0px)' }, 260, 'drift', 140 + 34 * i),
    ]),
    part(node, { opacity: 0 }, { opacity: 1 }, 1, 'drift', 0, { ronly: true }),
  ];
}
