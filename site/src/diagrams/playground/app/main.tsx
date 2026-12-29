// The page: the canvas, and around it the three things to do with a diagram: walk a route, read it
// as code, take it away.

import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Pin } from '../../../../../ui/src/diagram-live/Box.tsx';
import type { Inset } from '../../../../../ui/src/diagram-live/camera.ts';
import {
  type CanvasHandle,
  DiagramCanvas,
} from '../../../../../ui/src/diagram-live/DiagramCanvas.tsx';
import { keyOf, type Target, targetOf } from '../../../../../ui/src/diagram-live/model.ts';
import { StyleChoices } from '../../../../../ui/src/diagram-live/StylePanel.tsx';
import '../../../../../ui/src/diagram-live/live.css';
import '../../../../../ui/src/diagram-live/looks.css';
import '../page.css';
import '../../playground.css';
import '../../../styles/theme-switch.css';
import { EXAMPLES, OTHER } from '../examples.ts';
import { fontsReady } from '../export/measure.tsx';
import { type Diagram, LIMITS } from '../format/diagram.ts';
import { looksLikeMermaid } from '../format/mermaid-read.ts';
import { forAgent, fullMermaid } from '../format/mermaid-write.ts';
import type { Opened } from '../format/open.ts';
import { openText } from '../format/open.ts';
import { onRoute, planOf } from '../play/on-route.ts';
import { Button, Icon } from '../seams/controls.tsx';
import { say } from '../seams/lang.ts';
import { onReduced, reduced } from '../seams/reduced.ts';
import { t } from '../seams/words.ts';
import { copy, inSight, storage, useMedia, useTheme } from './browser.ts';
import { CodePanel } from './CodePanel.tsx';
import {
  addBox,
  addRoute,
  addStep,
  connect,
  intoZone,
  move,
  reconnect,
  relabel,
  remove,
  rename,
  setPath,
} from './commands.ts';
import { DownloadPanel } from './DownloadPanel.tsx';
import { OpenDialog, openFile } from './OpenDialog.tsx';
import { Playback } from './Playback.tsx';
import { type Player, playerOf } from './player.ts';
import { PlayBar, RouteChooser, RoutePanel, type Speed } from './RoutePanel.tsx';
import { SelectionCard } from './SelectionCard.tsx';
import {
  changed,
  keep,
  kept,
  opened,
  redo,
  type Session,
  sessionOf,
  typed,
  undo,
  untouched,
  withNotes,
} from './session.ts';
import { Brand, GUIDE, Langs, SECTION, ThemeIcon } from './site.tsx';
import { BOX, dress, pictureOf, placed } from './view.ts';

type Side = 'route' | 'download' | 'style' | undefined;

// Kept once the page has been seen: what it is, is said on the first visit only.
const SEEN = 'otea-diagram-seen';

const NONE: ReadonlyMap<string, Pin[]> = new Map();

// An example as a phone opens it, whole and readable: the auto layout of a tall window (a shape
// under 1: each zone two boxes wide, one zone under another), its columns drawn a little closer
// (232 apart, not 256) so that it also fits a screen 360 wide.
const onPhone = (example: Diagram): Diagram => {
  const laid = placed(example, 0.5);
  const closer = Object.entries(laid.positions).map(
    ([id, p]) => [id, { x: Math.round((p.x * 232) / 256), y: p.y }] as const,
  );
  return { ...laid, positions: Object.fromEntries(closer) };
};

const first = (): Session => {
  const store = storage();
  const back = store && kept(store);
  const phone = matchMedia('(max-width: 720px)').matches;
  // An example left as it came, in either language and as either screen lays it, is not the reader's
  // work: it is shown in this language, laid for this screen.
  const asLeft = (example: Diagram) =>
    back !== undefined && (untouched(back.doc, example) || untouched(back.doc, onPhone(example)));
  const at = back ? Math.max(EXAMPLES.findIndex(asLeft), OTHER.findIndex(asLeft)) : -1;
  if (back && at < 0) return back;
  const example = EXAMPLES[Math.max(0, at)] as Diagram;
  return sessionOf(phone ? onPhone(example) : example);
};

// The diagram's name on a phone, where it is not written: cut to its room, and whole on a tap.
function PhoneTitle({ title }: { title: string }) {
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    if (!whole) return;
    const away = (e: Event) => {
      if (!(e.target as Element).closest('.pg-title')) setWhole(false);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [whole]);
  return (
    <>
      <button
        type="button"
        className="pg-title"
        aria-expanded={whole}
        onClick={() => setWhole(!whole)}
      >
        <span>{title}</span>
      </button>
      {whole ? <p className="pg-whole dl-float">{title}</p> : null}
    </>
  );
}

function App() {
  const phone = useMedia('(max-width: 720px)');
  // Where the bar has no room for the guide's whole name.
  const narrow = useMedia('(max-width: 1180px)');
  const [theme, toggleTheme] = useTheme();
  const [s, setS] = useState(first);
  const { doc } = s;
  const [side, setSide] = useState<Side>();
  const [code, setCode] = useState(false);
  // The panel's lines of positions, looks and routes: out of sight until asked for.
  const [full, setFull] = useState(false);
  const [opening, setOpening] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<Target>();
  const [routeId, setRouteId] = useState<string | undefined>(doc.routes[0]?.id);
  const [watching, setWatching] = useState(false);
  const [speed, setSpeed] = useState<Speed>('1');
  const [loop, setLoop] = useState(true);
  const [still, setStill] = useState(reduced);
  const [said, setSaid] = useState('');
  const [percent, setPercent] = useState(100);
  const canvas = useRef<CanvasHandle>(null);
  const commit = (next: Diagram, kind?: string) => setS((now) => changed(now, next, kind));

  useEffect(() => onReduced(() => setStill(reduced())), []);

  // Saved after a pause; left before the pause ends, saved on the way out. Only what is pending:
  // a tab left idle never writes over what another one did since.
  const pending = useRef<Session | undefined>(undefined);
  useEffect(() => {
    const store = storage();
    if (!store) return;
    pending.current = s;
    const timer = setTimeout(() => {
      pending.current = undefined;
      if (!keep(store, s))
        setSaid(
          say(
            'El navegador no pudo guardar el cambio. Descarga el archivo.',
            'The browser could not save the change. Download the file.',
          ),
        );
    }, 250);
    return () => clearTimeout(timer);
  }, [s]);
  useEffect(() => {
    const leave = () => {
      const store = storage();
      if (store && pending.current) keep(store, pending.current);
    };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, []);

  // The line that says what the page is: on the first visit, until the drawing is touched.
  const [newcomer] = useState(() => !storage()?.getItem(SEEN));
  useEffect(() => {
    try {
      storage()?.setItem(SEEN, '1');
    } catch {
      // A full or closed storage says the line again next time.
    }
  }, []);
  const about = newcomer && !s.past.length && !code && side !== 'route';

  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(''), 4500);
    return () => clearTimeout(timer);
  }, [said]);

  // Widths of words are measured: once the faces are in, everything is measured again.
  const [fonts, setFonts] = useState(false);
  useEffect(() => {
    fontsReady().then(() => setFonts(true));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the faces change what is measured
  const picture = useMemo(() => pictureOf(doc, phone), [doc, fonts, phone]);
  // What is downloaded is the desk's drawing, on a phone too: the same one while nothing changes,
  // or the film's size would be worked out again each time the page is drawn.
  const taken = useMemo(() => (phone ? pictureOf(doc) : picture), [doc, picture, phone]);
  // In a sequence, a timeline and a comparison the order of the file places the boxes and draws
  // the arrows: nothing there is moved or shaped by hand.
  const form = !!picture.scene;
  // every arrow of a flow can be shaped by hand
  const hands = useMemo(() => new Map(form ? [] : Object.entries(doc.paths)), [doc.paths, form]);
  const shapeable = useMemo(
    () => new Set(form ? [] : doc.edges.map((e) => e.id)),
    [doc.edges, form],
  );
  const route = doc.routes.find((r) => r.id === routeId) ?? doc.routes[0];
  const on = useMemo(() => (route ? onRoute(picture, route) : undefined), [picture, route]);
  const playable = !!on && on.route.steps.length > 1;
  const routing = side === 'route';

  const loopRef = useRef(loop);
  loopRef.current = loop;
  const playerRef = useRef<{ player: Player; speed: number } | undefined>(undefined);
  const player = useMemo(() => {
    if (!on || on.route.steps.length < 2) return undefined;
    return playerOf(planOf(on, Number(speed), still), () => loopRef.current);
  }, [on, speed, still]);
  // A new clock carries on where the one before was.
  useEffect(() => {
    if (!player) return;
    const before = playerRef.current;
    playerRef.current = { player, speed: Number(speed) };
    if (before && before.player !== player) {
      const { playing } = before.player.read();
      before.player.stop();
      player.to(before.player.step());
      if (playing) player.play();
    }
    return () => player.stop();
  }, [player, speed]);

  const showing = routing && watching && playable;
  useEffect(() => {
    if (!routing) {
      setWatching(false);
      playerRef.current?.player.pause();
    }
  }, [routing]);

  // The way being walked is kept in sight: the eye moves to a hop while its first box is still lit,
  // before the icon leaves, and only when part of the hop is out of view.
  const room = useRef<Inset>({ top: 0, right: 0, bottom: 0, left: 0 });
  useEffect(() => {
    if (!showing || !player || !on) return;
    let seen = -1;
    const follow = () => {
      const step = player.step();
      if (step === seen) return;
      seen = step;
      const at = Math.min(step, on.legs.length - 1);
      const leg = on.legs[at];
      const ends = on.route.steps.slice(at, at + 2).map((s) => s.box);
      if (leg && !inSight(ends, room.current)) canvas.current?.focus({ edge: leg.edge });
    };
    follow();
    return player.subscribe(follow);
  }, [showing, player, on]);

  // What is chosen and no longer there is let go.
  const picked = useMemo(() => {
    const boxes = new Set<string>();
    const edges = new Set<string>();
    for (const key of selection) {
      const t = targetOf(key);
      if ('node' in t) {
        if (doc.nodes.some((n) => n.id === t.node)) boxes.add(t.node);
      } else if (doc.edges.some((e) => e.id === t.edge)) edges.add(t.edge);
    }
    return { boxes, edges };
  }, [selection, doc]);

  const pins = useMemo(() => {
    if (!routing || watching || !route) return NONE;
    const m = new Map<string, Pin[]>();
    route.steps.forEach((step, i) => {
      const key = keyOf({ node: step.box });
      m.set(key, [
        ...(m.get(key) ?? []),
        { key: `${i}`, text: `${i + 1}`, kind: 'note', look: 'mine' },
      ]);
    });
    return m;
  }, [routing, watching, route]);

  const take = (result: Opened) => {
    if (!result.ok) {
      setSaid(result.why);
      return;
    }
    setS((now) => opened(now, result.diagram, result.source));
    setSelection(new Set());
    setRouteId(result.diagram.routes[0]?.id);
    setWatching(false);
    setOpening(false);
    setSaid(say('Abierto. Deshacer vuelve al anterior.', 'Opened. Undo brings the last one back.'));
  };
  const takeRef = useRef(take);
  takeRef.current = take;

  // Tapping a box while the routes are open is the next step of the route.
  const select = (keys: Set<string>) => {
    if (!routing || phone) {
      setSelection(keys);
      if (keys.size && side !== 'download') setSide(undefined);
      return;
    }
    const [key] = keys;
    const target = key ? targetOf(key) : undefined;
    if (!target || !('node' in target) || keys.size > 1) return;
    setWatching(false);
    playerRef.current?.player.pause();
    let next = doc;
    let id = route?.id;
    if (!id) {
      const made = addRoute(doc, say('Recorrido 1', 'Walkthrough 1'), 'package');
      next = made.doc;
      id = made.id;
    }
    const added = addStep(next, id, target.node);
    if (added.said === 'apart') {
      setSaid(
        say(
          'No hay flechas que lleven a esa caja desde el último paso.',
          'No arrows lead to that box from the last step.',
        ),
      );
      return;
    }
    if (added.said === 'between')
      setSaid(
        added.between === 1
          ? say('Se agregó la caja que queda en medio.', 'The box in between was added.')
          : say(
              `Se agregaron las ${added.between} cajas que quedan en medio.`,
              `The ${added.between} boxes in between were added.`,
            ),
      );
    setRouteId(id);
    commit(added.doc);
  };

  const drop = () => {
    if (!picked.boxes.size && !picked.edges.size) return;
    commit(remove(doc, picked.boxes, picked.edges));
    setSelection(new Set());
  };
  const add = (at?: { x: number; y: number }) => {
    const centre = at ?? canvas.current?.center() ?? { x: 0, y: 0 };
    const place = { x: centre.x - BOX.w / 2, y: centre.y - BOX.h / 2 };
    // Never right on top of another box.
    while (
      Object.values(doc.positions).some(
        (p) => Math.abs(p.x - place.x) < BOX.w + 16 && Math.abs(p.y - place.y) < BOX.h + 16,
      )
    )
      place.y += BOX.h + 24;
    const made = addBox(doc, place, t('live.newBox'));
    if (!made.id) {
      setSaid(
        say(`No caben más de ${LIMITS.nodes} cajas.`, `No more than ${LIMITS.nodes} boxes fit.`),
      );
      return;
    }
    commit(made.doc);
    setSelection(new Set([keyOf({ node: made.id })]));
    setSide(undefined);
    setRenaming({ node: made.id });
  };

  const copyGuide = async () =>
    setSaid(
      (await copy(GUIDE))
        ? say(
            'Guía copiada. Pégala en tu agente y dile qué dibujar.',
            'Guide copied. Paste it into your agent and say what to draw.',
          )
        : say(
            'No se pudo copiar. Léela en la página de Diagramas.',
            'It could not be copied. Read it on the Diagrams page.',
          ),
    );

  const openSide = (next: Side) => {
    setSide(side === next ? undefined : next);
    setSelection(new Set());
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const target = e.target as HTMLElement;
    const writing = !!target.closest('input, textarea, select, [contenteditable]');
    const command = e.ctrlKey || e.metaKey;
    if (opening) return;
    if (command && !writing && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      setS(e.shiftKey ? redo : undo);
    } else if (command && !writing && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      setS(redo);
    } else if (writing) return;
    else if ((e.key === 'Delete' || e.key === 'Backspace') && !phone && !routing) {
      e.preventDefault();
      drop();
    } else if (
      // Only on the drawing: a panel, a menu or a slider keeps its own arrows.
      e.key.startsWith('Arrow') &&
      !command &&
      (target === document.body || target.closest('.dl-view'))
    ) {
      // The chosen boxes go that way, further with Shift; with none chosen the drawing does.
      e.preventDefault();
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (picked.boxes.size && !phone && !form) {
        const step = e.shiftKey ? 40 : 8;
        const moves: Record<string, { x: number; y: number }> = {};
        for (const id of picked.boxes) {
          const p = doc.positions[id];
          if (p) moves[id] = { x: p.x + dx * step, y: p.y + dy * step };
        }
        canvas.current?.settled(moves);
        commit(move(doc, moves));
      } else canvas.current?.pan(-dx * 90, -dy * 90);
    } else if (e.key === 'Escape') {
      if (selection.size) setSelection(new Set());
      else setSide(undefined);
    } else if (e.key === ' ' && routing && player && !target.closest('button, [role="button"]')) {
      e.preventDefault();
      setWatching(true);
      if (player.read().playing) player.pause();
      else player.play();
    } else if (e.key === 'Enter' && picked.boxes.size === 1 && target.closest('.dl-box')) {
      e.preventDefault();
      const [id] = picked.boxes;
      if (id && !phone && !routing) setRenaming({ node: id });
    } else if (e.key === 'Enter' && target.closest('.dl-box, .dl-edge')) {
      // A box reached with the keyboard is chosen with it.
      e.preventDefault();
      const id = target.closest('[data-id]')?.getAttribute('data-id') as string;
      select(new Set([keyOf(target.closest('.dl-box') ? { node: id } : { edge: id })]));
    }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => keys.current(e);
    const paste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea')) return;
      const file = e.clipboardData?.files[0];
      if (file) {
        openFile(file).then((r) => takeRef.current(r));
        return;
      }
      const text = e.clipboardData?.getData('text') ?? '';
      // An agent answers with its code in a fence: taken whole or with it.
      if (
        looksLikeMermaid(text) ||
        /^[ \t]*(```|~~~)[ \t]*mermaid/m.test(text) ||
        text.trimStart().startsWith('{')
      )
        takeRef.current(openText(text));
    };
    // A file let go anywhere on the page is opened; the browser never navigates to it.
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      setDropping(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDropping(false);
    };
    const fall = (e: DragEvent) => {
      e.preventDefault();
      setDropping(false);
      const file = e.dataTransfer?.files[0];
      if (file) openFile(file).then((r) => takeRef.current(r));
    };
    window.addEventListener('keydown', key);
    window.addEventListener('paste', paste);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', fall);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('paste', paste);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', fall);
    };
  }, []);

  const chosen = picked.boxes.size + picked.edges.size > 0;
  const card = !phone && (side || chosen);
  const inset = phone
    ? {
        // A second row on the phone: the ways back to the site, or the route names.
        top: !routing || doc.routes.length > 1 ? 112 : 66,
        right: 12,
        bottom: routing ? 190 : 56,
        left: 12,
      }
    : {
        top: 74,
        right: card ? 384 : 28,
        bottom: routing && playable ? 112 : 56,
        left: code ? 432 : 28,
      };
  room.current = inset;

  return (
    <div
      className={['dl-root', 'pg', showing ? 'playing' : '', routing ? 'routing' : ''].join(' ')}
      data-phone={phone || undefined}
    >
      <DiagramCanvas
        ref={canvas}
        drawn={picture.drawn}
        dressed={picture.dressed}
        arrows={picture.arrows}
        zoneHues={picture.zoneHues}
        positions={picture.scene?.positions ?? doc.positions}
        scene={picture.scene}
        narrow={phone}
        stage={`${s.sheet}/`}
        selection={selection as Set<string>}
        pins={pins}
        editable={!phone && !routing}
        movable={!phone && !form}
        dimSame={false}
        renaming={renaming}
        // Its boxes stand where the file says: the arrows as they were found for them.
        arranged={!form}
        inset={inset}
        map={!phone && !code}
        fitRoom
        hands={hands}
        shapeable={shapeable}
        onHand={(edge, hand) => commit(setPath(doc, edge, hand))}
        onReconnect={(edge, end, box) => {
          const made = reconnect(doc, edge, end, box);
          if (made.why) setSaid(made.why);
          else commit(made.doc);
        }}
        onRefused={setSaid}
        onSelect={select}
        onMove={(moves) => commit(move(doc, moves))}
        onDropZone={(node, zone, at) => commit(intoZone(doc, node, zone, at))}
        onConnect={(from, to) => commit(connect(doc, from, to))}
        onRename={setRenaming}
        onRenamed={(target, label) => {
          if (label !== undefined)
            commit(
              'node' in target ? rename(doc, target.node, label) : relabel(doc, target.edge, label),
            );
          setRenaming(undefined);
        }}
        onAddBox={add}
        onZoom={setPercent}
        overlay={
          showing && on && player ? (
            <Playback picture={picture} on={on} player={player} theme={theme} />
          ) : null
        }
      />

      <header className="pg-top">
        <div className="pg-name dl-float">
          <Brand />
          {phone ? null : (
            <a className="pg-section" href={SECTION}>
              {say('Diagramas', 'Diagrams')}
            </a>
          )}
          {phone ? (
            <PhoneTitle title={doc.title || say('Sin título', 'Untitled')} />
          ) : (
            <input
              value={doc.title}
              placeholder={say('Sin título', 'Untitled')}
              aria-label={say('Título del diagrama', 'Diagram title')}
              maxLength={LIMITS.label}
              size={Math.max(10, doc.title.length)}
              onChange={(e) => commit({ ...doc, title: e.target.value }, 'title')}
            />
          )}
          {phone ? null : (
            <>
              <button
                type="button"
                aria-label={say('Abrir', 'Open')}
                title={say('Abrir', 'Open')}
                onClick={() => setOpening(true)}
              >
                <Icon name="open" />
              </button>
              <button
                type="button"
                aria-label={say('Deshacer', 'Undo')}
                title={say('Deshacer (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                disabled={!s.past.length}
                onClick={() => setS(undo)}
              >
                <Icon name="undo" />
              </button>
              <button
                type="button"
                aria-label={say('Rehacer', 'Redo')}
                title={say('Rehacer (Ctrl+Y)', 'Redo (Ctrl+Y)')}
                disabled={!s.future.length}
                onClick={() => setS(redo)}
              >
                <Icon name="redo" />
              </button>
              <button type="button" className="pg-add" disabled={routing} onClick={() => add()}>
                <Icon name="plus" />
                {say('Caja', 'Box')}
              </button>
              <button
                type="button"
                aria-expanded={side === 'style'}
                onClick={() => openSide('style')}
              >
                {say('Estilo', 'Style')}
              </button>
            </>
          )}
          <button
            type="button"
            aria-label={
              theme === 'dark'
                ? say('Cambiar a tema claro', 'Switch to the light theme')
                : say('Cambiar a tema oscuro', 'Switch to the dark theme')
            }
            title={
              theme === 'dark'
                ? say('Cambiar a tema claro', 'Switch to the light theme')
                : say('Cambiar a tema oscuro', 'Switch to the dark theme')
            }
            onClick={(e) => toggleTheme(e.currentTarget)}
          >
            <ThemeIcon />
          </button>
          {phone ? null : <Langs />}
        </div>
        <nav className="pg-actions" aria-label={say('Acciones', 'Actions')}>
          {phone ? null : (
            <Button
              title={say(
                'Copiar la guía para que tu agente haga diagramas',
                'Copy the guide so your agent can make diagrams',
              )}
              onClick={copyGuide}
            >
              {narrow ? say('Guía', 'Guide') : say('Guía para tu agente', 'Guide for your agent')}
            </Button>
          )}
          <Button
            title={say('Recorrido', 'Walkthrough')}
            aria-pressed={routing}
            onClick={() => openSide('route')}
          >
            <Icon name="route" />
            <span className="pg-word">{say('Recorrido', 'Walkthrough')}</span>
          </Button>
          {phone ? null : (
            <Button
              title={say('Código', 'Code')}
              aria-pressed={code}
              onClick={() => setCode(!code)}
            >
              <Icon name="code" />
              <span className="pg-word">{say('Código', 'Code')}</span>
            </Button>
          )}
          <Button
            variant="primary"
            aria-pressed={side === 'download'}
            onClick={() => openSide('download')}
          >
            <Icon name="download" />
            <span className="pg-word">{say('Descargar', 'Download')}</span>
          </Button>
        </nav>
      </header>
      {phone && !routing ? (
        <nav className="pg-ways" aria-label={say('Diagramas', 'Diagrams')}>
          <a className="dl-float" href={SECTION}>
            {say('Diagramas', 'Diagrams')}
          </a>
          <button type="button" className="dl-float" onClick={copyGuide}>
            {say('Copiar la guía', 'Copy the guide')}
          </button>
          <Langs />
        </nav>
      ) : null}

      {code && !phone ? (
        <CodePanel
          text={full ? withNotes(s) : s.text}
          problems={s.problems}
          full={full}
          onFull={setFull}
          onText={(text) => setS((now) => typed(now, text, full))}
          onCopy={async () =>
            setSaid(
              (await copy(fullMermaid(s.good, doc, dress)))
                ? say('Mermaid copiado.', 'Mermaid copied.')
                : say('No se pudo copiar.', 'It could not be copied.'),
            )
          }
          onCopyForAgent={async () =>
            setSaid(
              (await copy(forAgent(fullMermaid(s.good, doc, dress))))
                ? say(
                    'Copiado. Pégalo en tu agente y escribe el cambio al final.',
                    'Copied. Paste it into your agent and write the change at the end.',
                  )
                : say('No se pudo copiar.', 'It could not be copied.'),
            )
          }
          onClose={() => setCode(false)}
        />
      ) : null}

      {side === 'download' ? (
        <DownloadPanel
          // A file is the drawing as a wide window shows it.
          picture={taken}
          text={s.good}
          theme={theme}
          routeId={route?.id}
          onRoute={setRouteId}
          speed={speed}
          onSaid={setSaid}
          onClose={() => setSide(undefined)}
        />
      ) : null}
      {routing && !phone ? (
        <RoutePanel
          doc={doc}
          route={route}
          onRoute={setRouteId}
          onDoc={commit}
          onClose={() => setSide(undefined)}
        />
      ) : null}
      {routing && phone && doc.routes.length > 1 ? (
        <div className="pg-phone-routes">
          <RouteChooser routes={doc.routes} value={route?.id} onPick={setRouteId} />
        </div>
      ) : null}
      {routing && player ? (
        <PlayBar
          player={player}
          speed={speed}
          loop={loop}
          watching={watching}
          onWatch={setWatching}
          onSpeed={setSpeed}
          onLoop={setLoop}
        />
      ) : null}
      {routing && phone && !player ? (
        <p className="pg-caption">
          {say(
            'Este diagrama no tiene un recorrido para ver.',
            'This diagram has no walkthrough to watch.',
          )}
        </p>
      ) : null}
      {side === 'style' && !phone ? (
        <section
          className="pg-card dl-float"
          aria-label={say('Estilo del diagrama', 'Diagram style')}
        >
          <header>
            <h2>{say('Estilo del diagrama', 'Diagram style')}</h2>
            <button
              type="button"
              className="dl-x"
              aria-label={say('Cerrar', 'Close')}
              onClick={() => setSide(undefined)}
            >
              <Icon name="close" />
            </button>
          </header>
          <div className="pg-body">
            <StyleChoices style={doc.style} onStyle={(style) => commit({ ...doc, style })} />
            <p className="pg-hint">{t('style.hint')}</p>
          </div>
        </section>
      ) : null}
      {!phone && !side && chosen ? (
        <SelectionCard
          doc={doc}
          boxes={picked.boxes}
          edges={picked.edges}
          onDoc={commit}
          onClose={() => setSelection(new Set())}
        />
      ) : null}

      {/* On a phone the download sheet takes the foot of the window: nothing floats over it. */}
      {phone && (routing || side === 'download') ? null : (
        <div className="dl-zoom dl-float">
          <button
            type="button"
            aria-label={say('Alejar', 'Zoom out')}
            onClick={() => canvas.current?.zoom(1 / 1.25)}
          >
            −
          </button>
          <span className="dl-percent">{percent}%</span>
          <button
            type="button"
            aria-label={say('Acercar', 'Zoom in')}
            onClick={() => canvas.current?.zoom(1.25)}
          >
            +
          </button>
          <button type="button" className="dl-fit" onClick={() => canvas.current?.fit()}>
            {say('Encajar', 'Fit')}
          </button>
        </div>
      )}
      {about ? (
        <p className="pg-about">
          <b>{say('Diagramas', 'Diagrams')}</b>{' '}
          {say(
            'de Otea: cajas y flechas que te llevas como imagen, GIF o Mermaid.',
            'by Otea: boxes and arrows you take away as a picture, a GIF or Mermaid.',
          )}
        </p>
      ) : null}
      <p className="pg-private">
        {say('Nada se sube: queda en este navegador.', 'Nothing is uploaded: it stays here.')}
      </p>
      {said ? (
        <p className="pg-toast" role="status">
          {said}
        </p>
      ) : null}
      {dropping ? (
        <div className="pg-dropping">
          {say('Suelta el archivo para abrirlo', 'Drop the file to open it')}
        </div>
      ) : null}
      {opening ? <OpenDialog onOpened={take} onClose={() => setOpening(false)} /> : null}
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
