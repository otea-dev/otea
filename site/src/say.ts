// The exchange of the intro as Hablar's own markup. The page writes it once at build time (the final
// state, so a page without scripts shows it and the stage has its height from the first paint), and the
// intro writes it again to play it: «typed» has every turn waiting and its text still to be typed,
// «final» has it all said. One function, so the two never differ.
import { lightMarkup } from '../../ui/src/lanes/light.ts';
import { lookGlyph } from '../../ui/src/lanes/looks.ts';

export type SayData = {
  ui: { you: string; assistant: string; laneAssistant: string; laneYou: string };
  ask: string;
  says: string[];
  demo: string;
};

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
  );

const node = () =>
  `<svg class="nd" width="24" height="24" viewBox="-12 -12 24 24" aria-hidden="true"><circle class="ko" r="6"/>${lookGlyph('yours', 'ground')}</svg>`;
const asNode = () =>
  `<svg class="nd assistant" width="24" height="24" viewBox="-12 -12 24 24" aria-hidden="true"><circle class="ko" r="6"/><g class="lk"><circle class="trk" r="8.2" fill="none" stroke-width="1.25"/><circle r="4.4" fill="var(--ground)" stroke="var(--assistant)" stroke-width="1.5"/><circle class="orb" r="8.2" fill="none" stroke-width="1.25" stroke-linecap="round" stroke-dasharray="13.9 51.5"/></g></svg>`;
const row = (lane: 'you' | 'assistant', inner: string) =>
  `<div class="hb-row ${lane}" style="--x:${lane === 'assistant' ? 16.5 : 40.5}px">${lane === 'assistant' ? asNode() : node()}<div class="hb-body">${inner}</div></div>`;

// Where the person's first node sits in the list (its padding, the row's, the node's offset and
// half its size): the light of their lane is drawn there until the page measures it.
const YOUR_NODE_Y = 23;

export function sayMarkup(d: SayData, mode: 'typed' | 'final'): string {
  const { ui } = d;
  const said = (text: string) =>
    mode === 'final'
      ? `<span class="t-on">${esc(text)}</span><span class="t-off"></span>`
      : `<span class="t-on"></span><span class="t-off">${esc(text)}</span>`;
  const wait = mode === 'typed' ? ' data-new' : '';
  const turns = [
    `<article class="hb-turn"${wait}><h2 class="visually-hidden">${esc(ui.you)}</h2>${row('you', `<div class="hb-who"><span class="mk you">${esc(ui.you)}</span></div><div class="hb-mine" data-type="${esc(d.ask)}">${said(d.ask)}</div>`)}</article>`,
    ...d.says.map(
      (line) =>
        `<article class="hb-turn"${wait}><h2 class="visually-hidden">${esc(ui.assistant)}</h2>${row('assistant', `<div class="hb-who"><span class="mk assistant">${esc(ui.laneAssistant)}</span><span class="hb-name">${esc(ui.assistant)}</span></div><p class="hb-bluf" data-type="${esc(line)}">${said(line)}</p>`)}</article>`,
    ),
  ];
  // Before the page measures the list (and in a page without scripts) the two lanes run past its foot,
  // cut by a drawing as tall as the list (landing.css, .static).
  const run = mode === 'final' ? ' d="M16.5 0V4000"' : '';
  const run2 = mode === 'final' ? ' d="M40.5 0V4000"' : '';
  const light =
    mode === 'final'
      ? lightMarkup({
          H: 1,
          W: 58,
          lastOpen: 1,
          fuseAt: 1,
          closed: false,
          y0: YOUR_NODE_Y,
          y1: YOUR_NODE_Y,
          ys: [YOUR_NODE_Y],
          ws: [],
          as: [],
          atasco: false,
          pinches: [],
        }).halos
      : '';
  return `<div class="say"><div class="say-head"><div class="lane-head" aria-hidden="true"><span class="ag">${esc(ui.laneAssistant)}</span><span class="you">${esc(ui.laneYou)}</span></div><p class="demo">${esc(d.demo)}</p></div><div class="hb-flow"><div class="lanes hb-lanes"><svg class="ink${mode === 'final' ? ' static' : ''}" width="58" height="1" aria-hidden="true"><g class="lines"><path class="ln lag" fill="none" stroke="var(--lane)" stroke-width="1" pathLength="1"${run}/><path class="ln lyou" fill="none" stroke="var(--you)" stroke-width="1" pathLength="1"${run2}/></g><g class="glow"><g class="halos">${light}</g></g></svg>${turns.join('')}</div></div></div>`;
}
