// Draws a ```mermaid block as an SVG in the app's own colours. The library is read only when a
// diagram appears. Its source is the model's: nothing in it may load anything or run.

// What would make the drawing fetch something: an image shape, HTML tags in a label, CSS that loads.
const LOADS =
  /<\s*(img|image|picture|video|audio|iframe|object|embed|svg|link|style|source|input|use)\b|\bimg\s*:|url\s*\(|image-set\s*\(|@import|\bimage\s*:/i;

// CSS reads `u\rl(` and `\75 rl(` as `url(`.
const unescaped = (css: string) =>
  css.replace(/\\(?:([0-9a-f]{1,6})\s?|(.))/gi, (_, code?: string, as?: string) =>
    code === undefined ? (as ?? '') : String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff)),
  );

export const mayLoad = (code: string): boolean => LOADS.test(code) || LOADS.test(unescaped(code));

// The same asked of what was drawn, whose only addresses are its own marks («url(#…)»).
export const loadsOutside = (svg: string): boolean =>
  /<\s*(image|img|iframe|object|embed|link|video|audio)\b|url\s*\((?!\s*(["']|&quot;)?\s*#)|image-set\s*\(|@import/i.test(
    unescaped(svg),
  );

// Mermaid reads hex colours, the tokens are oklch: the canvas says each one in pixels.
function hex(color: string): string {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!paint) return color;
  paint.fillStyle = color;
  paint.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = paint.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

const TOKENS = ['--ground', '--sheet', '--well', '--ink', '--rule-2', '--lane'] as const;

// The look the page has now, as one string: a change of theme draws the diagrams again.
export function look(): string {
  const style = getComputedStyle(document.documentElement);
  return TOKENS.map((token) => style.getPropertyValue(token).trim()).join('|');
}

export function watchLook(tell: () => void): () => void {
  const watch = new MutationObserver(tell);
  watch.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  const system = window.matchMedia?.('(prefers-color-scheme: dark)');
  system?.addEventListener('change', tell);
  return () => {
    watch.disconnect();
    system?.removeEventListener('change', tell);
  };
}

const inTurn = <T>(many: number, each: (i: number) => [string, T]): Record<string, T> =>
  Object.fromEntries(Array.from({ length: many }, (_, i) => each(i)));

const drawn = new Map<string, string>();
let made = 0;

export const drawnAlready = (code: string, theme: string): string | undefined =>
  drawn.get(`${theme}\n${code}`);

// Mermaid keeps one configuration: two diagrams are never drawn at once.
let last: Promise<unknown> = Promise.resolve();

export function drawDiagram(code: string, theme: string): Promise<string> {
  const key = `${theme}\n${code}`;
  const known = drawn.get(key);
  if (known !== undefined) return Promise.resolve(known);
  const next = last.then(async () => {
    if (mayLoad(code)) throw new Error('refused');
    const { default: mermaid } = await import('mermaid');
    const [ground, sheet, well, ink, rule, lane] = theme.split('|').map(hex);
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      htmlLabels: false,
      // Nothing a diagram's own directives may change.
      secure: [
        'secure',
        'securityLevel',
        'startOnLoad',
        'maxTextSize',
        'maxEdges',
        'suppressErrorRendering',
        'htmlLabels',
        'flowchart',
        'themeCSS',
        'themeVariables',
        'fontFamily',
        'altFontFamily',
      ],
      theme: 'base',
      // the default look casts shadows, and the app has none of its own
      look: 'classic',
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--sans').trim(),
      themeVariables: {
        fontSize: '14px',
        background: ground,
        primaryColor: sheet,
        primaryTextColor: ink,
        primaryBorderColor: rule,
        secondaryColor: well,
        tertiaryColor: well,
        lineColor: lane,
        textColor: ink,
        // The library's own yellow notes, black pies and violet branches are nobody's colours here.
        noteBkgColor: well,
        noteTextColor: ink,
        noteBorderColor: rule,
        signalColor: lane,
        pieStrokeColor: rule,
        pieOuterStrokeColor: rule,
        doneTaskBkgColor: rule,
        doneTaskBorderColor: rule,
        ...inTurn(12, (i) => [`cScale${i}`, rule]),
        ...inTurn(12, (i) => [`cScaleLabel${i}`, ink]),
        ...inTurn(8, (i) => [`git${i}`, rule]),
        ...inTurn(8, (i) => [`gitBranchLabel${i}`, ink]),
        ...inTurn(12, (i) => [`pie${i + 1}`, [rule, well, lane, sheet][i % 4]]),
      },
    });
    made += 1;
    const { svg } = await mermaid.render(`otea-diagram-${made}`, code);
    if (loadsOutside(svg)) throw new Error('refused');
    drawn.set(key, svg);
    return svg;
  });
  last = next.catch(() => undefined);
  return next;
}
