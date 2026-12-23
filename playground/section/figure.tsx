// The diagram of «how it works», live on the canvas: the agent's file as first drawn, a box the
// person moves, and the change they ask for. The beats and the file beside it are the page's HTML.

import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { type CanvasHandle, DiagramCanvas } from '../../ui/src/diagram-live/DiagramCanvas.tsx';
import '../../ui/src/diagram-live/live.css';
import '../../ui/src/diagram-live/looks.css';
import { addRoute, addStep } from '../app/commands.ts';
import { Playback } from '../app/Playback.tsx';
import { playerOf } from '../app/player.ts';
import { pictureOf } from '../app/view.ts';
import type { Diagram } from '../format/diagram.ts';
import { openText } from '../format/open.ts';
import { onRoute, planOf } from '../play/on-route.ts';
import { onReduced, reduced } from '../seams/reduced.ts';
import { exampleOf, PLACES, ROUTES } from './example.ts';

const lang = document.documentElement.lang === 'en' ? 'en' : 'es';
const how = document.getElementById('como') as HTMLElement;
const BEATS = PLACES.length;
// How long a beat stays once its way has been walked.
const REST = 2200;

// One beat as a diagram of the playground: its file read as any file is, then placed and walked.
function sheetOf(beat: number): Diagram {
  const { before, after } = exampleOf(lang);
  const read = openText(JSON.stringify(beat === BEATS - 1 ? after : before));
  if (!read.ok) throw new Error(read.why);
  const made = addRoute(
    { ...read.diagram, positions: PLACES[beat] as Diagram['positions'] },
    'Ejemplo',
    'package',
  );
  let doc = made.doc;
  for (const box of ROUTES[beat] as string[]) doc = addStep(doc, made.id, box).doc;
  return doc;
}

const themeNow = (): 'light' | 'dark' =>
  document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

const useTheme = (): 'light' | 'dark' => {
  const [theme, setTheme] = useState(themeNow);
  useEffect(() => {
    const seen = new MutationObserver(() => setTheme(themeNow()));
    seen.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    return () => seen.disconnect();
  }, []);
  return theme;
};

// What the person asks for stands marked, as the review marks what a round changed.
const MARKS: Record<string, 'added' | 'changed'> = { retry: 'added', e5: 'added', e4: 'changed' };

function Figure() {
  const theme = useTheme();
  const [beat, setBeat] = useState(0);
  // The move of the second beat happens in front of the person, a moment after it is told.
  const [shown, setShown] = useState(0);
  const [still, setStill] = useState(reduced);
  const [running, setRunning] = useState(!reduced());
  const [seen, setSeen] = useState(false);
  const [walking, setWalking] = useState(false);
  const canvas = useRef<CanvasHandle>(null);

  useEffect(() => onReduced(() => setStill(reduced())), []);

  useEffect(() => {
    const at = new IntersectionObserver(([e]) => setSeen(!!e?.isIntersecting), { threshold: 0.35 });
    at.observe(document.getElementById('fig') as HTMLElement);
    return () => at.disconnect();
  }, []);

  useEffect(() => {
    if (still || beat !== 1) {
      setShown(beat);
      return;
    }
    setShown(0);
    const move = setTimeout(() => setShown(1), 600);
    return () => clearTimeout(move);
  }, [beat, still]);

  const doc = useMemo(() => sheetOf(shown), [shown]);
  const picture = useMemo(() => pictureOf(doc), [doc]);
  const on = useMemo(
    () => onRoute(picture, doc.routes[0] as Diagram['routes'][number]),
    [picture, doc],
  );
  const drawn = useMemo(
    () =>
      shown < BEATS - 1
        ? picture.drawn
        : {
            ...picture.drawn,
            nodes: picture.drawn.nodes.map((n) => ({
              ...n,
              ...(MARKS[n.id] ? { mark: MARKS[n.id] } : {}),
            })),
            edges: picture.drawn.edges.map((e) => ({
              ...e,
              ...(MARKS[e.id] ? { mark: MARKS[e.id] } : {}),
            })),
          },
    [picture, shown],
  );
  const player = useMemo(() => playerOf(planOf(on, 1.4, still), () => false), [on, still]);

  // The way is walked while the figure is in sight, then the next beat comes.
  useEffect(() => {
    if (!seen || still || !running) {
      setWalking(false);
      return;
    }
    let next = 0;
    let wait = 0;
    const heard = player.subscribe(() => {
      if (player.read().playing || wait) return;
      wait = window.setTimeout(() => {
        setWalking(false);
        next = window.setTimeout(() => setBeat((b) => (b + 1) % BEATS), 500);
      }, REST);
    });
    const start = window.setTimeout(
      () => {
        if (beat === 1) {
          // Only the box moves here: nothing is walked over it.
          next = window.setTimeout(() => setBeat(2), REST + 900);
          return;
        }
        setWalking(true);
        player.play();
      },
      beat === 1 ? 0 : 900,
    );
    return () => {
      heard();
      clearTimeout(start);
      clearTimeout(wait);
      clearTimeout(next);
      player.stop();
    };
  }, [player, seen, still, running, beat]);

  // The page's beats, its file and its button follow.
  useEffect(() => {
    how.dataset.beat = `${beat}`;
    for (const b of how.querySelectorAll<HTMLButtonElement>('[data-go]')) {
      if (b.dataset.go === `${beat}`) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
    }
    // Where the beats stand under the drawing, its caption says which one is on.
    const caption = how.querySelector('[data-caption]');
    if (caption)
      caption.textContent = how.querySelector(`[data-go="${beat}"] b`)?.textContent ?? '';
    const note = how.querySelector<HTMLElement>('[data-note]');
    if (note) note.textContent = JSON.parse(note.dataset.notes as string)[beat];
  }, [beat]);

  useEffect(() => {
    const go = (e: Event) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('[data-go]');
      if (!b) return;
      // Chosen by hand, it stays until the person plays it again.
      setRunning(false);
      setBeat(Number(b.dataset.go));
    };
    how.addEventListener('click', go);
    return () => how.removeEventListener('click', go);
  }, []);

  useEffect(() => {
    const button = document.getElementById('fig-play') as HTMLButtonElement;
    button.hidden = still;
    button.textContent = (running ? button.dataset.pause : button.dataset.resume) as string;
    const flip = () => setRunning((r) => !r);
    button.addEventListener('click', flip);
    return () => button.removeEventListener('click', flip);
  }, [running, still]);

  return (
    <div className={walking ? 'dl-root fig-root playing' : 'dl-root fig-root'} inert>
      <DiagramCanvas
        ref={canvas}
        drawn={drawn}
        dressed={picture.dressed}
        arrows={picture.arrows}
        zoneHues={picture.zoneHues}
        positions={doc.positions}
        stage="fig/"
        selection={new Set()}
        pins={new Map()}
        editable={false}
        movable={false}
        dimSame={false}
        renaming={undefined}
        // the button that pauses has the bottom edge to itself
        inset={{ top: 16, right: 12, bottom: 52, left: 12 }}
        map={false}
        onSelect={() => {}}
        onMove={() => {}}
        onDropZone={() => {}}
        onConnect={() => {}}
        onRename={() => {}}
        onRenamed={() => {}}
        onAddBox={() => {}}
        onZoom={() => {}}
        overlay={
          walking ? <Playback picture={picture} on={on} player={player} theme={theme} /> : null
        }
      />
    </div>
  );
}

// The canvas takes the space bar to drag the drawing: here it is the page's, to scroll with.
addEventListener('keydown', (e) => e.code === 'Space' && e.stopImmediatePropagation(), true);
addEventListener('keyup', (e) => e.code === 'Space' && e.stopImmediatePropagation(), true);

createRoot(document.getElementById('fig') as HTMLElement).render(<Figure />);
