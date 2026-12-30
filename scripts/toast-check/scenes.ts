import bugYaml from '../../presets/bug-triage/preset.yaml?raw';
import { compileBoard } from '../../src/core/board/compile.ts';
import type { BoardDefinition } from '../../src/core/board/model.ts';
import { cambios, creatures, step } from '../../src/core/board/testing.ts';
import {
  GUIDE_RESERVE_MS,
  type GuideId,
  type GuideView,
  heldByGap,
  isDeviceMoment,
} from '../../src/core/guide.ts';
import { changeOf, pairRounds } from '../../src/core/pairing.ts';
import { parsePreset } from '../../src/core/preset.ts';
import { typeViews } from '../../src/core/views.ts';
import type { App } from '../../ui/src/app/context.tsx';
import type { Message } from '../../ui/src/conversation.ts';
import { toast } from '../../ui/src/kit/pop/toast.tsx';
import type { Evidence, Item, TypeView } from '../../ui/src/types.ts';

// Fixture data and a fetch stub for the toast check's page: one small world (a board, three items
// to review, three agent questions, a conversation with the assistant) the scenes show from their
// own route. The answers and moves change that world, as the server does, so the page after a tap is
// the page the person would see. Not part of the product.
export const NOW = Date.parse('2026-12-02T10:00:00Z');
const MIN = 60_000;
// How far the scene's clock has run since it was made, for the guide's reservations.
const guideClock = 0;
const ago = (m: number) => new Date(NOW - m * MIN).toISOString();

const railBoards = [
  { name: 'Ideas', prefix: 'IDE', preset: 'bug-triage', icon: 'bug' },
  { name: 'Rutas', prefix: 'RUT', preset: 'bug-triage', icon: 'board' },
  { name: 'Notas', prefix: 'NOT', preset: 'bug-triage', icon: 'flask-conical' },
  { name: 'Cierres', prefix: 'CIE', preset: 'bug-triage', icon: 'pipette' },
].map((c) => ({ ...c, types: [] as unknown[], view: undefined as unknown }));

const bug = parsePreset(bugYaml);
const types = typeViews(bug.types) as unknown as TypeView[];
const collection = {
  name: 'Cambios',
  prefix: 'CAM',
  preset: 'bug-triage',
  types,
  view: bug.view,
  icon: 'bug',
};

// A board of their own with a live definition, as the server serves it (`/api/boards`): the guide's
// scenes that need the real controls of a published board (Dejar una nota, the rounds and their
// compare, the steps) stand on it, and nothing is injected. It is the product's own Cambios board
// (src/core/board/testing.ts), with a part for pictures in its first step so a round has something to
// compare; its collection is compiled from it, as the server does when a board is published.
function liveDefinition(): BoardDefinition {
  const def = cambios();
  def.parts.eshot = {
    id: 'eshot',
    name: 'Captura',
    kind: 'images',
    hint: '',
    options: [],
    show: 'gallery',
  };
  const first = def.steps[0];
  if (first) first.hand = [...first.hand, { ref: 'eshot', req: 'always', fresh: false }];
  def.layout = { ...def.layout, eshot: 'main' };
  def.split = { board: 'same', always: false };
  return def;
}
// How many times the pairing dialog was read (scene lan-paired).
let lanReads = 0;
let liveDef = liveDefinition();
let livePreset = compileBoard('b-cambios', 1, liveDef);
let liveTypes = typeViews(livePreset.types) as unknown as TypeView[];
let liveCollection = {
  name: 'Cambios',
  prefix: 'CAM',
  preset: 'b-cambios',
  types: liveTypes,
  view: livePreset.view,
  icon: 'bug',
};
let liveSummary = {
  id: 'b-cambios',
  name: 'Cambios',
  item: 'Cambio',
  icon: 'bug',
  builtin: false,
  status: 'live',
  liveVersion: 1,
  collection: 'Cambios',
  open: 3,
  requestItem: null,
  definition: liveDef,
};
// The page-redesign scenes (item-v2-*) stand on their own board, shaped like a real one.
function standOnBoard(def: BoardDefinition): void {
  liveDef = def;
  livePreset = compileBoard('b-cambios', 1, def);
  liveTypes = typeViews(livePreset.types) as unknown as TypeView[];
  liveCollection = { ...liveCollection, types: liveTypes, view: livePreset.view };
  liveSummary = { ...liveSummary, definition: def };
}
const liveRecord = (draft: BoardDefinition | null) => ({
  id: 'b-cambios',
  collection: 'Cambios',
  builtin: false,
  live: { version: 1, publishedAt: ago(60 * 24 * 5), publishedBy: 'tú', definition: liveDef },
  draft: draft
    ? { definition: draft, baseVersion: 1, updatedAt: ago(5), requestItem: null, agentNote: null }
    : null,
  versions: [{ version: 1, publishedAt: ago(60 * 24 * 5), publishedBy: 'tú' }],
});

const item = (o: Partial<Item> & { id: string }): Item => ({
  collection: 'Cambios',
  type: 'bug',
  title: o.id,
  fields: {},
  presetVersion: 1,
  state: 'verify',
  turn: 'human',
  createdAt: ago(600),
  updatedAt: ago(30),
  createdBy: { kind: 'agent', name: 'scout' },
  lease: null,
  ...o,
});

const asking = (id: string, title: string, text: string, n = 3): Item =>
  item({
    id,
    title,
    state: 'reported',
    asks: {
      question: 1,
      by: 'kitop-2b899b',
      text,
      at: ago(5),
      options: ['Dejarlo como está', 'Cambiarlo ya', 'Preguntarme después', 'Otra cosa'].slice(
        0,
        n,
      ),
      recommended: 1,
    },
  });

const message = (o: Partial<Message> & { id: number; author: Message['author'] }): Message => ({
  by: o.author === 'person' ? 'tú' : 'quill',
  text: '',
  at: ago(20),
  replyTo: null,
  root: o.id,
  kind: null,
  kindBy: null,
  links: [],
  made: [],
  attachments: [],
  delivery: o.author === 'person' ? 'read' : null,
  readAt: ago(19),
  options: [],
  recommended: null,
  action: null,
  unverified: false,
  optionText: [],
  closed: null,
  choice: null,
  heardAt: ago(19),
  kindNews: false,
  context: null,
  topics: [],
  cites: null,
  citesGone: false,
  ...o,
});

const ev = (id: number, role: string, filename: string) => ({
  id,
  itemId: 'CAM-1',
  role,
  module: 'shots',
  kind: 'image',
  filename,
  contentType: 'image/png',
  size: 1234,
  sha256: `sha-${id}`,
  caption: null,
  // Before the handoff (50 minutes ago): it is the round's evidence.
  createdAt: ago(55),
  actor: { kind: 'agent', name: 'kitop-cambios' },
  channel: 'cli',
});

// The branch's diff the reader opens in the advice scene.
const DIFF = `diff --git a/shop.css b/shop.css
--- a/shop.css
+++ b/shop.css
@@ -2,3 +2,9 @@ body { font-family: system-ui, sans-serif; margin: 2rem; max-width: 32rem; color: #222; }
 h1 { font-size: 1.6rem; }
 .price { font-size: 1.2rem; font-weight: 600; }
+.buy { background: #1d4ed8; color: #fff; border: 0; border-radius: 8px; padding: 12px 20px; }
+.buy:hover { background: #1e40af; }
+.buy:focus-visible { outline: 3px solid #93c5fd; outline-offset: 2px; }
+.price { margin-bottom: 12px; }
+.cart { display: flex; gap: 12px; align-items: center; }
+.cart .buy { margin-left: auto; }
`;

// A page-like picture for any evidence file.
function picture(after: boolean): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800"><rect width="1280" height="800" fill="#faf6ee"/><text x="60" y="80" font-family="serif" font-size="34">Brisa</text><text x="260" y="360" font-family="serif" font-size="56">Velas que huelen a Mediterráneo</text><text x="60" y="760" font-family="serif" font-size="14">${after ? 'después' : 'antes'}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export type Route = App['route'];
type Db = {
  now: number;
  phone: boolean;
  route: Route;
  items: Item[];
  messages: Message[];
  notes: unknown[];
  // What stands before a tap, to put back with Deshacer.
  was: Map<string, Item>;
  // An approval that goes on to a step an agent does (a land step) instead of closing the item: its
  // sheet stays open with the person's note and send-back row.
  lands: boolean;
  // The item in review carries two doubts (the assistant's and the delivering agent's): the notices
  // that ride in the phone's dock beside Aprobar (dock.mjs).
  advice: boolean;
  // An item with a long history and a captioned file: the page scrolls, and the reader has notes.
  long: boolean;
  // A project with no assistant yet (composer.mjs): Hablar says what to ask of an agent.
  none: boolean;
  // The on-screen guide's page (guide-check.mjs): what the server keeps of it, whether the project has
  // a board of its own and what the phone's offer says.
  guide: GuideView;
  ownBoards: boolean;
  phonePaired: boolean;
  // A board of their own with a live definition (liveDef), and what its items carry: their events and
  // pictures, by item id. Null: the plain scenes, over the preset's collection.
  live: {
    events: Record<string, unknown[]>;
    evidence: Record<string, unknown[]>;
    // What the server adds to an item (its board block, advice, relations), by id, and the body of
    // each file the page reads, by evidence id (the item-v2 scenes).
    extra?: Record<string, Record<string, unknown>>;
    files?: Record<number, string>;
  } | null;
  // Another board served beside it (a draft the assistant made), and the editor's draft of the live
  // one, to stand on a board with changes.
  extraBoards: unknown[];
  // Boards of the rail beside Cambios (the rail scene): one repeats its icon, so it carries a letter
  moreBoards: boolean;
  // Agents the desk knows (the agent scene: its sheet is read from them and from /api/agents/<name>)
  agents: unknown[];
  // The assistant is connected by hand, never chosen, and an agent is installed (guide-direct).
  handLink?: boolean;
  draft: BoardDefinition | null;
};

const assistant = { name: 'quill', state: 'listening', since: null, pending: 0 };
// The scene that shows the assistant at work (hablar-sides) puts it in the working state.
let working = false;
// `away=1`: the assistant went away (offline since a day earlier) with messages waiting for it.
let away = false;
export function setAway(on: boolean): void {
  away = on;
}
// `elsewhere=30`: that many things wait in other projects, which is the count the project pill wears
// on its corner (the topbar's badge).
let elsewhere = 0;
export function setElsewhere(n: number): void {
  elsewhere = n;
}
// The chat's cases (chat-check.mjs), laid over a scene already set. `notes`: the project's first
// note is due, beside the phone's. `pill`: one agent connected with no profile. `list`: a question
// whose text holds a list. `many`: a reply that made five items, so its list folds.
let firstNote = false;
export function chatCase(name: string): void {
  if (name === 'notes') {
    firstNote = true;
    set({ guide: { ...state.guide, on: false } });
  }
  if (name === 'pill')
    set({
      agents: [
        {
          name: 'kitop-cambios',
          harness: 'claude-code',
          holding: [],
          lastSeen: ago(1),
          live: true,
          status: 'connected',
          profile: null,
        },
      ],
    });
  if (name === 'list')
    set({
      items: state.items.map((it) =>
        it.id === 'CAM-6' && it.asks
          ? {
              ...it,
              asks: {
                ...it.asks,
                text: 'Antes de seguir necesito saber qué hago con los tests:\n- dejarlos como están\n- cambiarlos ya, con el reloj fijo\n- borrar los que ya no prueban nada\n¿Cuál prefieres?',
              },
            }
          : it,
      ),
    });
  if (name === 'many') {
    const titles = [
      'Conservar los pedidos al recargar la página',
      'Borrar un pedido con confirmación antes',
      'Contador de pedidos en el encabezado',
      'Ordenar la lista por nombre del cliente',
      'Buscar pedidos por dirección de entrega',
    ];
    const ids = titles.map((_, i) => `CAM-${31 + i}`);
    set({
      items: [
        ...state.items,
        ...ids.map((id, i) => item({ id, title: titles[i] ?? id, state: 'fixing', turn: 'agent' })),
      ],
      messages: state.messages.map((each) =>
        each.id === 4 ? { ...each, links: ids, made: ids } : each,
      ),
    });
  }
}
const AWAY_SINCE = '2026-12-01T21:40:00.000Z';
const awayView = { name: 'quill', state: 'offline', since: AWAY_SINCE, pending: 3 };
// The `-room` scenes: the assistant's session is at work (`acting`), as the server says it.
let acting = false;
// The turn a question of the assistant's in a long `-room` thread points at (see pendingOf).
let askedAt: number | undefined;
let state: Db = {
  now: NOW,
  phone: false,
  route: { view: 'toca' },
  items: [],
  messages: [],
  notes: [],
  was: new Map(),
  lands: false,
  advice: false,
  long: false,
  none: false,
  guide: { on: true, seen: [], lastToldAt: null, updated: false, now: new Date(NOW).toISOString() },
  ownBoards: true,
  phonePaired: false,
  live: null,
  extraBoards: [],
  moreBoards: false,
  agents: [],
  draft: null,
};
let seq = 0;
const listeners = new Set<() => void>();
export const db = () => state;
export const version = () => seq;
export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
function set(next: Partial<Db>) {
  state = { ...state, ...next };
  seq++;
  for (const fn of listeners) fn();
}

// Draws the page again after a check changed what it draws from (main.tsx).
export function bump(): void {
  set({});
}

// The thread link-scene.ts shows, in place of the scene's own.
export function setThread(
  lines: (Partial<Message> & { id: number; author: Message['author'] })[],
): void {
  set({ messages: lines.map(message) });
}

// `n`: how many messages the sides scene holds (the sample thread repeated further back in time), to
// look at a long thread and to measure what it costs.
export function scene(name: string, phone: boolean, n = 0): void {
  if (name.startsWith('item-v2')) {
    v2Scene(name, phone);
    return;
  }
  if (name.startsWith('guide-')) {
    // The editor's four boxes (guide-editor-route, -card, -reads) stand on the editor of the one scene.
    guideScene(name.startsWith('guide-editor-') ? 'guide-editor' : name, phone);
    return;
  }
  const viewRoute = {
    'view-projects': { view: 'projects' },
    'view-atasco': { view: 'atasco' },
    'view-modules': { view: 'modules' },
    'view-brief': { view: 'brief', ids: ['CAM-1', 'CAM-2'] },
  }[name] as Route | undefined;
  if (viewRoute) {
    // a view of the desk over the same fixture as Te toca
    scene('toca', phone, n);
    set({ route: viewRoute });
    return;
  }
  if (name === 'agent') {
    // An agent's sheet beside the list: its profile and how it changed, its work, the steps it may take
    scene('toca', phone, n);
    set({
      agents: [
        {
          name: 'kitop-cambios',
          harness: 'claude-code',
          holding: ['CAM-1'],
          lastSeen: ago(1),
          live: true,
          profile: {
            harness: 'claude-code',
            model: 'claude-sonnet-5',
            effort: 'high',
            family: 'sonnet',
          },
          profileConfirmed: true,
          listening: false,
        },
      ],
    });
    return;
  }
  if (name === 'rail') {
    // The rail with every kind of row: Te toca with 25, boards with a count, a letter (a repeated icon)
    // and none, the + and the phone door
    scene('toca', phone, n);
    const more = ['Ideas', 'Rutas', 'Notas', 'Cierres'].flatMap((board, i) =>
      Array.from({ length: [9, 25, 2, 0][i] ?? 0 }, (_, k) =>
        item({ id: `R${i}-${k}`, collection: board, title: `${board} ${k}`, turn: 'human' }),
      ),
    );
    set({ moreBoards: true, items: [...state.items, ...more] });
    return;
  }
  if (name === 'studio-live') {
    // Studio's home over a published board of the person's own (rows, not the empty list)
    scene('studio', phone, n);
    set({ ...liveScene('guide-board'), route: { view: 'studio', page: { kind: 'boards' } } });
    return;
  }
  if (name === 'toca-rows') {
    scene('toca', phone, n);
    set({ ...liveScene('toca-rows') });
    return;
  }
  if (name === 'lan-paired') {
    scene('toca', phone, n);
    set({ route: { view: 'lan' } });
    return;
  }
  if (name === 'toca-asked') {
    // Te toca with a question of the assistant's waiting: the floating button says so
    scene('toca', phone, n);
    askedAt = 1;
    set({});
    return;
  }
  if (name === 'toca-empty') {
    scene('toca', phone, n);
    set({ items: [], ownBoards: false });
    return;
  }
  const reviews = [
    item({
      id: 'CAM-1',
      title: 'Alinear el dibujo, el nombre y los enlaces de arriba',
      updatedAt: ago(50),
    }),
    item({ id: 'CAM-2', title: 'Precio de la ficha con separador de miles', updatedAt: ago(40) }),
    item({
      id: 'CAM-3',
      title: 'El botón de comprar sale cortado en pantallas chicas',
      updatedAt: ago(35),
    }),
  ];
  const asks = [
    asking('CAM-6', 'Documentar en el README', '¿Qué hago con los tests?'),
    asking('CAM-8', 'Revisar los timeouts', '¿Fijo los cuatro timeouts?'),
    asking('CAM-9', 'Limpiar los logs', '¿Quito los logs de depuración?'),
  ];
  const long = name.endsWith('-long');
  const thread: Message[] = [
    message({
      id: 1,
      author: 'person',
      text: 'Revisa los tests, los timeouts y los logs.',
      at: ago(30),
    }),
    message({
      id: 2,
      author: 'assistant',
      text: 'Lo miré: hay tres cosas que necesitan que decidas, te las dejo abajo.',
      replyTo: 1,
      root: 1,
      links: ['CAM-6', 'CAM-8', 'CAM-9'],
      at: ago(25),
    }),
    ...(long
      ? Array.from({ length: 8 }, (_, i) => [
          message({
            id: 10 + 2 * i,
            author: 'person',
            text: `Otra cosa que se me ocurre, la número ${i + 1}.`,
            at: ago(24 - i),
          }),
          message({
            id: 11 + 2 * i,
            author: 'assistant',
            text: `Anotado el pedido ${i + 1}; lo dejo en la lista y sigo con lo anterior.`,
            replyTo: 10 + 2 * i,
            root: 10 + 2 * i,
            at: ago(23 - i),
          }),
        ]).flat()
      : []),
  ];
  // A conversation that fills a wide view: longer words, a request that produced items, several turns.
  if (name.endsWith('-full'))
    thread.splice(
      0,
      thread.length,
      message({
        id: 1,
        author: 'person',
        text: 'Revisa los tests, los timeouts y los logs del servicio de pedidos, y dime qué conviene cambiar antes de la entrega del viernes.',
        at: ago(70),
      }),
      message({
        id: 2,
        author: 'assistant',
        text: 'Lo miré: hay tres cosas que necesitan que decidas, te las dejo abajo.\n\nLos tests de pagos fallan por un reloj fijo, los timeouts están repartidos en cuatro archivos y los logs de depuración siguen encendidos en producción.',
        replyTo: 1,
        root: 1,
        links: ['CAM-6', 'CAM-8', 'CAM-9'],
        at: ago(65),
      }),
      message({
        id: 3,
        author: 'person',
        text: 'Sobre los tests: ¿cuáles fallan hoy y cuáles son frágiles? Prefiero arreglar primero los que rompen la compilación.',
        at: ago(50),
      }),
      message({
        id: 4,
        author: 'assistant',
        text: 'Fallan dos, los dos de pagos. Los otros cuatro pasan, pero dependen del orden en que corren.\n\nEmpiezo por los dos que rompen la compilación y dejo los frágiles para después, anotados en la lista.',
        replyTo: 3,
        root: 3,
        at: ago(45),
      }),
      message({ id: 5, author: 'person', text: 'Bien. Empieza ya.', at: ago(40) }),
      message({
        id: 6,
        author: 'assistant',
        text: 'Hecho: los dos tests de pagos pasan, con el reloj puesto en la prueba y no en el código.\n\nTe dejo las tres revisiones que salieron de esto.',
        replyTo: 5,
        root: 5,
        links: ['CAM-1', 'CAM-2', 'CAM-3'],
        at: ago(30),
      }),
      message({
        id: 7,
        author: 'person',
        text: 'Perfecto. Y los timeouts, ¿los dejamos en un solo lugar?',
        at: ago(12),
      }),
      message({
        id: 8,
        author: 'assistant',
        text: 'Sí: los cuatro pasan a un archivo de configuración y cada servicio lo lee al arrancar.\n\nTe pregunto abajo por los valores, porque no quiero cambiar ninguno sin que lo veas.',
        replyTo: 7,
        root: 7,
        at: ago(10),
      }),
    );
  // The assistant pastes a text for another agent as a fenced block: long lines, indentation, blanks.
  if (name.endsWith('-code'))
    thread.splice(
      0,
      thread.length,
      message({
        id: 1,
        author: 'person',
        text: 'Dame el texto para pegarle a otro agente que arregle el botón de comprar.',
        at: ago(30),
      }),
      message({
        id: 2,
        author: 'assistant',
        text: [
          'Aquí lo tienes, listo para pegar.',
          '',
          '```',
          'Eres el trabajador del tablero Cambios del proyecto Reparto. Tu trabajo es arreglar el botón de comprar, que sale cortado en pantallas chicas y no deja ver el precio.',
          '  1. Lee el item CAM-3 con `otea show CAM-3` y mira las notas de la ronda anterior, que explican por qué el primer intento no bastó.',
          '  2. Cambia solo shop.css y no toques el HTML: el botón vive en .cart .buy y usa un ancho fijo de 220px que no cabe en 390px.',
          '  3. Si algo no está claro, pregunta con `otea ask` en vez de adivinar; el dueño responde desde su escritorio.',
          '',
          'Cuando termines, entrega con `otea handoff CAM-3` y cuenta qué cambiaste y cómo lo comprobaste, con una captura en 390px y otra en 1280px.',
          '```',
        ].join('\n'),
        replyTo: 1,
        root: 1,
        at: ago(28),
      }),
    );
  // The visual exploration of the conversation's sides (talk-sides): short and long messages of both,
  // days apart, an answer that made two items, a question with options, the assistant at work and
  // one message it has not heard yet.
  if (name.startsWith('hablar-sides')) {
    const DAY = 24 * 60;
    thread.splice(
      0,
      thread.length,
      message({
        id: 1,
        author: 'person',
        text: '¿Cómo van los pagos?',
        at: ago(3 * DAY + 40),
        topics: ['t1'],
      }),
      message({
        id: 2,
        author: 'assistant',
        text: 'Dos tests fallan por un reloj fijo; el resto pasa.',
        replyTo: 1,
        root: 1,
        at: ago(3 * DAY + 36),
      }),
      message({
        id: 3,
        author: 'person',
        text: 'Revisa los tests, los timeouts y los logs del servicio de pedidos, y dime qué conviene cambiar antes de la entrega del viernes. Prefiero arreglar primero lo que rompe la compilación y dejar para después lo frágil.',
        at: ago(DAY + 90),
        kind: 'request',
        topics: ['t1'],
      }),
      message({
        id: 4,
        author: 'assistant',
        text: 'Lo miré: hay dos cosas que necesitan que las revises, las dejé abajo.\n\nLos tests de pagos fallan por un reloj fijo en la prueba. Los timeouts están repartidos en cuatro archivos y los logs de depuración siguen encendidos en producción.\n\nEmpecé por lo que rompe la compilación y dejé lo frágil anotado en la lista, sin tocarlo, para que decidas después con calma.',
        replyTo: 3,
        root: 3,
        links: ['CAM-1', 'CAM-2'],
        made: ['CAM-1', 'CAM-2'],
        at: ago(DAY + 70),
      }),
      message({ id: 5, author: 'person', text: 'Bien. Empieza ya.', at: ago(DAY + 20) }),
      message({
        id: 6,
        author: 'assistant',
        text: 'Hecho: los dos tests pasan.',
        replyTo: 5,
        root: 5,
        at: ago(DAY + 15),
      }),
      message({
        id: 7,
        author: 'person',
        text: 'Y los timeouts, ¿los dejamos en un solo lugar?',
        at: ago(55),
        topics: ['t2'],
      }),
      message({
        id: 8,
        author: 'assistant',
        text: '¿Empiezo por los tests o por los timeouts?',
        replyTo: 7,
        root: 7,
        options: ['Por los tests', 'Por los timeouts', 'Como te parezca'],
        recommended: 1,
        at: ago(50),
      }),
      message({
        id: 9,
        author: 'person',
        text: 'Mientras tanto, dime si conviene subir la versión al terminar o dejarla como está hasta que pase la entrega del viernes; no quiero sorpresas con el despliegue.',
        at: ago(2),
        delivery: 'read',
        heardAt: ago(1.5),
        readAt: ago(1.5),
      }),
      message({
        id: 10,
        author: 'person',
        text: 'Y avísame cuando termines.',
        at: ago(0.5),
        delivery: 'pending',
        heardAt: null,
        readAt: null,
      }),
    );
  }
  // A long thread: the sample repeated further back, a week apart, with ids of its own.
  if (name.startsWith('hablar-sides') && n > thread.length) {
    const base = thread.slice();
    const older: typeof thread = [];
    for (let k = 1; older.length + base.length < n; k++)
      for (const each of base) {
        if (older.length + base.length >= n) break;
        older.push({
          ...each,
          id: each.id + 1000 * k,
          replyTo: each.replyTo === null ? null : each.replyTo + 1000 * k,
          root: each.root + 1000 * k,
          topics: [],
          at: new Date(Date.parse(each.at) - 7 * 24 * 3600_000 * k).toISOString(),
        });
      }
    older.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    thread.unshift(...older);
  }
  const assistantAsk = name.startsWith('hablar-assist');
  working = name.startsWith('hablar-sides');
  // Its checks scroll, drag and measure the thread: the guide's box would stand over it.
  if (working) set({ guide: { ...state.guide, on: false } });
  // `-room`: the project a real phone showed (L7): two questions, six reviews and three steps of the
  // person's wait, and the assistant at work (its line says so).
  const room = name.endsWith('-room');
  acting = room;
  askedAt = room && n > 11 ? 1003 : undefined;
  // A reply long enough that its tail folds behind «Ver más» (the room check opens it): the tail's
  // own class is the one a phone's box must never take.
  if (room)
    for (const [i, each] of thread.entries())
      if (each.id === 4)
        thread[i] = {
          ...each,
          text: `${each.text}\n\nLo que sigue, por si quieres el detalle:\n- Los tests de pagos usaban la fecha de hoy y fallaban cada fin de mes.\n- Los timeouts viven en cuatro archivos: api.ts, cola.ts, correo.ts y pagos.ts.\n- Los logs de depuración se encienden con una variable que quedó puesta en producción.\n- Nada de esto cambia lo que ve quien compra; son arreglos de adentro.`,
        };
  const roomItems = (): Item[] => [
    asking('CAM-6', 'Documentar en el README', '¿Qué hago con los tests?'),
    asking('CAM-8', 'Revisar los timeouts', '¿Fijo los cuatro timeouts?'),
    ...[1, 2, 3, 11, 12, 13].map((n) =>
      item({
        id: `CAM-${n}`,
        title: reviews[n - 1]?.title ?? `Revisión ${n}: ajustar el espaciado de la ficha`,
        updatedAt: ago(30 + n),
      }),
    ),
    ...[21, 22, 23].map((n) =>
      item({
        id: `CAM-${n}`,
        title: `Paso tuyo ${n - 20}: decidir el texto del botón`,
        state: 'reported',
        turn: 'human',
        updatedAt: ago(20 + n),
      }),
    ),
  ];
  if (assistantAsk)
    thread.push(
      message({
        id: 40,
        author: 'assistant',
        text: '¿Empiezo por los tests o por los timeouts?',
        replyTo: 1,
        root: 1,
        options: ['Por los tests', 'Por los timeouts', 'Como te parezca'],
        recommended: 1,
        at: ago(4),
      }),
      message({
        id: 41,
        author: 'assistant',
        text: '¿Y subo la versión al terminar?',
        replyTo: 1,
        root: 1,
        options: ['Sí, sube la versión', 'No, déjala'],
        recommended: 1,
        at: ago(3),
      }),
    );
  const route: Route = name.startsWith('hablar')
    ? name.replace(/-room$/, '') === 'hablar-sides-topic'
      ? { view: 'hablar', topic: 't1' }
      : name === 'hablar-sides-panel'
        ? { view: 'toca' }
        : { view: 'hablar' }
    : name.startsWith('triage')
      ? { view: 'triage' }
      : name === 'perf'
        ? { view: 'performance' }
        : name.startsWith('settings')
          ? { view: 'settings' }
          : name.startsWith('prefs')
            ? { view: 'preferences' }
            : name.startsWith('studio')
              ? { view: 'studio', page: { kind: 'boards' } }
              : name.startsWith('item')
                ? {
                    view: 'board',
                    board: 'Cambios',
                    item: name.includes('ask') ? 'CAM-6' : 'CAM-1',
                  }
                : name.startsWith('board')
                  ? { view: 'board', board: 'Cambios' }
                  : { view: 'toca' };
  // A refiner's question on a note (Bandeja), standing last in the thread.
  const notes = name === 'hablar-note' ? [noteAsk] : [];
  set({
    phone,
    route,
    items: room
      ? roomItems()
      : working
        ? [
            item({
              id: 'CAM-1',
              title: 'Alinear el dibujo, el nombre y los enlaces de arriba',
              state: 'fixing',
              turn: 'agent',
              lease: {
                holder: 'kitop-cambios',
                expiresAt: new Date(NOW + 30 * MIN).toISOString(),
                claimedAt: ago(20),
              } as unknown as Item['lease'],
            }),
            item({
              id: 'CAM-2',
              title: 'Precio de la ficha con separador de miles',
              state: 'fixed',
              turn: 'none',
            }),
          ]
        : assistantAsk
          ? reviews
          : [...reviews, ...asks],
    messages:
      name === 'hablar-none'
        ? []
        : name.startsWith('hablar') ||
            name === 'panel' ||
            name === 'panel-full' ||
            name === 'panel-code'
          ? thread
          : [],
    none: name === 'hablar-none',
    notes,
    was: new Map(),
    lands: name === 'item-land',
    advice: name === 'item-advice' || name === 'item-long',
    long: name === 'item-long',
  });
}

const CAM1 = 'Alinear el dibujo, el nombre y los enlaces de arriba';

// The on-screen guide's cases (guide-check.mjs): each is a place where one moment is due, over the
// scenes that already draw the real views. `seen` and `on` say what the server keeps of the guide.
const GUIDE_BASE: Record<string, string> = {
  'guide-start': 'hablar-none',
  'guide-talk': 'hablar',
  'guide-language': 'toca',
  'guide-ask': 'toca',
  'guide-agents': 'toca',
  'guide-paperwork': 'toca',
  'guide-lanes': 'hablar',
  'guide-rules': 'hablar',
  'guide-direct': 'toca',
  'guide-page': 'toca',
  'guide-prefs': 'prefs',
};

// The scenes that stand on the live board (liveDef): its items, with the history and the pictures the
// page reads them from. Nothing is injected: the controls are the product's own.
const KIOSK = { kind: 'agent', name: 'kitop-cambios' } as const;
const PERSON = { kind: 'human', name: 'tú' } as const;
const live = (id: string, title: string, o: Partial<Item>): Item =>
  item({ id, title, type: liveTypes[0]?.name ?? 'Cambio', collection: 'Cambios', ...o });
const held = (m: number) =>
  ({
    holder: KIOSK.name,
    expiresAt: new Date(NOW + 30 * MIN).toISOString(),
    claimedAt: ago(m),
  }) as unknown as Item['lease'];
const levent = (id: number, type: string, actor: object, m: number, data: object) => ({
  id,
  type,
  actor,
  at: ago(m),
  data,
});
const shot = (id: number, itemId: string, name: string, m: number) => ({
  ...ev(id, 'single', name),
  itemId,
  module: 'eshot',
  createdAt: ago(m),
});

function liveScene(name: string): Partial<Db> {
  const task = live('CAM-1', CAM1, {
    state: 'sanalyse',
    turn: 'agent',
    updatedAt: ago(4),
    round: 1,
    lease: held(4),
  });
  const review = live('CAM-2', 'Precio de la ficha con separador de miles', {
    state: 'sanalyse__review',
    turn: 'human',
    updatedAt: ago(40),
    round: 1,
  });
  const other = live('CAM-3', 'El botón de comprar sale cortado en pantallas chicas', {
    state: 'sexec',
    turn: 'agent',
    updatedAt: ago(35),
    lease: held(30),
  });
  const handed = (at: number) => [
    levent(1, 'created', PERSON, at + 60, { state: 'sanalyse' }),
    levent(2, 'claimed', KIOSK, at + 50, { holder: KIOSK.name }),
    levent(3, 'transitioned', KIOSK, at, {
      from: 'sanalyse',
      to: 'sanalyse__review',
      note: 'Qué cambié: tres líneas de css.',
    }),
  ];
  const events: Record<string, unknown[]> = {
    'CAM-1': [
      levent(1, 'created', PERSON, 30, { state: 'sanalyse' }),
      levent(2, 'claimed', KIOSK, 4, { holder: KIOSK.name }),
    ],
    'CAM-2': handed(40),
    'CAM-3': [levent(1, 'created', PERSON, 90, { state: 'sexec' })],
  };
  const evidence: Record<string, unknown[]> = {
    'CAM-2': [shot(1, 'CAM-2', 'ficha-1.png', 42)],
  };
  let route: Route = { view: 'board', board: 'Cambios' };
  let items = [task, review, other];
  if (name === 'guide-task') route = { view: 'board', board: 'Cambios', item: 'CAM-1' };
  if (name === 'guide-toca') route = { view: 'toca' };
  // Otea's offer stands in Your turn (pendingOf), with nothing else to do there.
  if (name === 'guide-paperwork') {
    route = { view: 'toca' };
    offered = true;
  }
  if (name === 'guide-review') route = { view: 'board', board: 'Cambios', item: 'CAM-2' };
  if (name === 'guide-round2') {
    // Sent back with notes once and handed in again: the second round, with a picture of each.
    items = [{ ...review, round: 2, updatedAt: ago(20) }, other];
    events['CAM-2'] = [
      levent(1, 'created', PERSON, 300, { state: 'sanalyse' }),
      levent(2, 'claimed', KIOSK, 290, { holder: KIOSK.name }),
      levent(3, 'transitioned', KIOSK, 200, {
        from: 'sanalyse',
        to: 'sanalyse__review',
        note: 'Primera pasada.',
      }),
      levent(4, 'transitioned', PERSON, 150, {
        from: 'sanalyse__review',
        to: 'sanalyse',
        reason: 'Más contraste en el precio.',
      }),
      levent(5, 'claimed', KIOSK, 100, { holder: KIOSK.name }),
      levent(6, 'transitioned', KIOSK, 20, {
        from: 'sanalyse',
        to: 'sanalyse__review',
        note: 'Subí el contraste y el tamaño del precio.',
      }),
    ];
    evidence['CAM-2'] = [shot(1, 'CAM-2', 'ficha.png', 210), shot(2, 'CAM-2', 'ficha.png', 25)];
    route = { view: 'board', board: 'Cambios', item: 'CAM-2' };
  }
  if (name === 'toca-rows') {
    // Te toca with an item open beside it: reviews in a later round with an answered note, and an
    // item its agent left.
    const note = { count: 1, unanswered: 0, replied: { note: 1, by: KIOSK.name, at: ago(20) } };
    items = [
      { ...review, round: 3, updatedAt: ago(20), notes: note },
      { ...other, id: 'CAM-4', turn: 'human', state: 'sanalyse__review', round: 3, notes: note },
      {
        ...task,
        lease: null,
        updatedAt: ago(130),
        expiredLease: { holder: KIOSK.name, expiresAt: ago(100), gone: true },
      } as unknown as Item,
    ];
    events['CAM-2'] = handed(40);
    events['CAM-4'] = handed(40);
    route = { view: 'toca', item: 'CAM-2' };
  }
  if (name === 'guide-quiet') {
    items = [
      {
        ...task,
        lease: null,
        updatedAt: ago(130),
        expiredLease: { holder: KIOSK.name, expiresAt: ago(100), gone: true },
      } as unknown as Item,
      review,
      other,
    ];
    route = { view: 'board', board: 'Cambios', item: 'CAM-1' };
  }
  if (name === 'guide-waiting') {
    // Handed to them four days ago, still theirs.
    items = [task, { ...review, updatedAt: ago(4 * 24 * 60) }, other];
    events['CAM-2'] = handed(4 * 24 * 60);
    route = { view: 'board', board: 'Cambios', item: 'CAM-2' };
  }
  if (name === 'guide-nofit') {
    // The assistant drafted another board next to the one they have: its Pedido is the assistant's.
    items = [
      task,
      review,
      other,
      item({
        id: 'PED-1',
        title: 'El borrador de Ideas',
        collection: 'Pedidos',
        state: 'open',
        turn: 'none',
        createdBy: { kind: 'agent', name: 'quill' },
      }),
    ];
    // Where its row is: Studio's list of boards, with the draft waiting to be read.
    route = { view: 'studio', page: { kind: 'boards' } };
  }
  if (name === 'guide-editor')
    route = { view: 'studio', page: { kind: 'board', board: 'b-cambios' } };
  return { items, route, live: { events, evidence } };
}

// ---- the item page redesign (item-v2-*): a board shaped like a real one and an item with a history ----
// `item-v2-review` (round 3, everything the page can say), `-small` (a first, small hand-in),
// `-ask` (a question of the agent's), `-stuck` (the holder left), `-done` (landed), `-merge` (a round
// that only merges main in), `-working` (an agent at it, with notes). `files` is the body of each
// file the page reads, by evidence id.
const V2_AGENT = { kind: 'agent', name: 'claude-asis-cambios' } as const;
const V2_ASSIST = { kind: 'agent', name: 'quill' } as const;

function v2Definition(): BoardDefinition {
  const def = creatures();
  def.name = 'Cambios';
  def.item = 'Cambio';
  def.icon = 'bug';
  def.title = 'Título';
  def.parts = {
    fwhat: { id: 'fwhat', name: 'Qué quiero', kind: 'long', hint: '', options: [] },
    fvalid: { id: 'fvalid', name: 'Cómo lo valido', kind: 'long', hint: '', options: [] },
    fkind: {
      id: 'fkind',
      name: 'Clase de cambio',
      kind: 'choice',
      hint: '',
      options: [
        { id: 'ctext', name: 'Cambio de texto' },
        { id: 'cerror', name: 'Error' },
      ],
    },
    fimpact: { id: 'fimpact', name: 'Impacto', kind: 'long', hint: '', options: [] },
    frepo: { id: 'frepo', name: 'Repo', kind: 'text', hint: '', options: [] },
    fbranch: {
      id: 'fbranch',
      name: 'Rama',
      kind: 'branch',
      hint: '',
      options: [],
      guard: { push: ['sdo'], repo: 'frepo' },
    },
    eshots: {
      id: 'eshots',
      name: 'Capturas',
      kind: 'images',
      hint: '',
      options: [],
      show: 'ba',
    },
    eout: { id: 'eout', name: 'Salida en la terminal', kind: 'log', hint: '', options: [] },
    etest: { id: 'etest', name: 'Pruebas', kind: 'log', hint: '', options: [] },
    etext: { id: 'etext', name: 'Texto antes y después', kind: 'file', hint: '', options: [] },
    ecode: { id: 'ecode', name: 'Cambios de código', kind: 'code', hint: '', options: [] },
  };
  def.form = [
    { ref: 'fwhat', required: true },
    { ref: 'fvalid', required: true },
    { ref: 'fkind', required: true },
    { ref: 'fimpact', required: false },
  ];
  def.layout = {};
  def.row = ['fkind'];
  def.steps = [
    step('saclarar', 'Aclarar', {
      reviewer: 'none',
      hand: [{ ref: 'fwhat', req: 'always', fresh: false }],
    }),
    step('sdo', 'Hacerlo', {
      hand: [
        { ref: 'ecode', req: 'always', fresh: false },
        { ref: 'eshots', req: 'always', fresh: false },
        { ref: 'eout', req: 'always', fresh: false },
        { ref: 'etest', req: 'no', fresh: false },
        { ref: 'etext', req: 'no', fresh: false },
      ],
      ways: ['saclarar'],
      waits: ['blockers'],
    }),
    step('sint', 'Integrar', { reviewer: 'none', hand: [] }),
  ];
  def.anytime = ['fbranch', 'frepo'];
  def.split = { board: 'same', always: false };
  return def;
}

const V2_TITLE = 'Cap. 01: explicar las palabras difíciles dentro de la narración';
const V2_BRANCH = 'cambio/CAM-3-cap01-palabras';
const MD_ANTES = `# Capítulo 01 · Técnicas

El retraso madurativo y la PSE condicionan el ritmo de las primeras sesiones.

## Palabras clave

- **PSE**: pausa sin explicación.
- **Retraso madurativo**: ver nota 3.
`;
const MD_DESPUES = `# Capítulo 01 · Técnicas

Cada sesión empieza despacio: lo importante es que la persona entienda las palabras antes de usarlas.

## Palabras difíciles

- **Arcano**: una carta con un significado grande, que se lee con calma.
- **Palo**: cada uno de los cuatro grupos de la baraja.
- **Consultante**: quien pregunta a las cartas.
`;
const LOG_OUT = `$ npm run build
> otea-guia@1.4.0 build
> astro build

12:04:31 [build] 38 page(s) built in 6.41s
12:04:31 [build] Complete!
`;
const LOG_TEST = `$ npx vitest run
 ✓ tests/capitulo-01.test.ts (6 tests) 412ms
 ✓ tests/glosario.test.ts (9 tests) 188ms

 Test Files  2 passed (2)
      Tests  15 passed (15)
`;
const V2_DIFF = `diff --git a/src/content/cap-01.md b/src/content/cap-01.md
--- a/src/content/cap-01.md
+++ b/src/content/cap-01.md
@@ -12,7 +12,9 @@ Cada sesión empieza despacio.
 ## Palabras difíciles

-El retraso madurativo y la PSE condicionan el ritmo.
+- **Arcano**: una carta con un significado grande.
+- **Palo**: cada uno de los cuatro grupos de la baraja.
+- **Consultante**: quien pregunta a las cartas.
diff --git a/src/content/glosario.md b/src/content/glosario.md
--- a/src/content/glosario.md
+++ b/src/content/glosario.md
@@ -1,3 +1,6 @@
 # Glosario
+
+Las palabras difíciles se explican dentro de la narración, no aparte.
`;

type V2Kit = {
  items: Item[];
  events: Record<string, unknown[]>;
  evidence: Record<string, unknown[]>;
  extra: Record<string, Record<string, unknown>>;
  files: Record<number, string>;
};

let fileSeq = 100;
const v2File = (
  files: Record<number, string>,
  o: {
    item: string;
    part: string;
    role?: string;
    name: string;
    kind: 'image' | 'diff' | 'markdown' | 'log';
    min: number;
    sha: string;
    body?: string;
  },
) => {
  const id = fileSeq++;
  if (o.body !== undefined) files[id] = o.body;
  const ct = {
    image: 'image/png',
    diff: 'text/x-diff',
    markdown: 'text/markdown',
    log: 'text/plain',
  };
  return {
    ...ev(id, o.role ?? 'single', o.name),
    itemId: o.item,
    module: o.part,
    kind: o.kind,
    contentType: ct[o.kind],
    size: o.body?.length ?? 48_000,
    sha256: o.sha,
    createdAt: ago(o.min),
    actor: V2_AGENT,
  };
};

function v2Kit(name: string): V2Kit {
  const files: Record<number, string> = {};
  // `ready`: the review of the first scene with nothing that holds it back (the decision bar's calm look).
  const asked = name.replace(/^item-v2-?/, '') || 'review';
  const ready = asked === 'ready';
  // `waiting`: an agent at work with a note of the person's still unanswered.
  // `wide`, `mixed`, `pics`: reviews for the one-width check (item-column-check.mjs).
  const variant =
    ready || ['sizes', 'text', 'wide', 'mixed', 'pics'].includes(asked)
      ? 'review'
      : asked === 'waiting'
        ? 'working'
        : asked;
  const base = (o: Partial<Item>) =>
    live('CAM-3', V2_TITLE, {
      round: 3,
      createdBy: PERSON,
      fields: {
        fwhat:
          'Que las palabras difíciles del capítulo 01 se expliquen dentro de la narración, con una frase corta cada una, y que no quede ningún término técnico sin explicar.\n\nQue el tono siga siendo cálido, como el resto de la guía.',
        fvalid:
          'Abrir el capítulo 01 en el navegador y comprobar que «arcano», «palo» y «consultante» se explican en el mismo párrafo, y que ya no aparecen «PSE» ni «retraso madurativo».',
        fkind: 'ctext',
        fimpact: 'Solo el capítulo 01 y el glosario; el resto de la guía no cambia.',
        frepo: 'D:/proyectos/guia',
        fbranch: V2_BRANCH,
      },
      ...o,
    });
  const handoff = (id: number, who: object, m: number, note: string) =>
    levent(id, 'transitioned', who, m, {
      from: 'sdo',
      to: 'sdo__review',
      note,
    });
  const back = (id: number, m: number, reason: string) =>
    levent(id, 'transitioned', PERSON, m, { from: 'sdo__review', to: 'sdo', reason });
  // `handsIn`: the second round was handed in. Where the item is still being done in it (a question,
  // the holder gone, at work) its files are attached and not handed in yet.
  const history = (rounds: 1 | 2 | 3, lastNote: string, handsIn = true): unknown[] => {
    const out: unknown[] = [
      levent(1, 'created', PERSON, 3000, { state: 'saclarar' }),
      levent(2, 'claimed', V2_AGENT, 2990, { holder: V2_AGENT.name }),
      levent(3, 'transitioned', V2_AGENT, 2900, { from: 'saclarar', to: 'sdo' }),
      levent(4, 'claimed', V2_AGENT, 2880, { holder: V2_AGENT.name }),
      handoff(5, V2_AGENT, 1500, 'Primera pasada: expliqué tres palabras en el capítulo.'),
    ];
    if (rounds >= 2)
      out.push(
        back(6, 1400, 'Que los títulos sean más largos, así se entiende sin leer el párrafo.'),
        levent(7, 'claimed', V2_AGENT, 1380, { holder: V2_AGENT.name }),
        ...(handsIn
          ? [
              handoff(
                8,
                V2_AGENT,
                600,
                'Títulos más largos y cada palabra explicada en una frase. Quité «PSE» del capítulo.',
              ),
            ]
          : []),
      );
    if (rounds >= 3)
      out.push(
        back(
          9,
          500,
          'Falta explicar «consultante» y quitar «retraso madurativo» también del glosario.',
        ),
        levent(10, 'claimed', V2_AGENT, 480, { holder: V2_AGENT.name }),
        handoff(11, V2_AGENT, 20, lastNote),
      );
    return out;
  };
  const note = (n: number, m: number, text: string, round: number, review = false) => ({
    note: n,
    text,
    at: ago(m),
    by: 'tú',
    step: 'sdo',
    stepName: 'Hacerlo',
    round,
    delivered: { done: 3, of: 4 },
    ...(review ? { review: { for: { step: 'sdo', round } } } : {}),
  });
  // The step is said by its name, as the server does (never by its id: «Cambios, sdo»).
  const blockers = [{ id: 'CAM-9', board: 'Cambios', step: 'Hacerlo', closed: false }];
  // The agent of these scenes holds the item (one name on the whole page).
  const heldHere = (m: number) =>
    ({ ...(held(m) as object), holder: V2_AGENT.name }) as unknown as Item['lease'];
  const rel = [
    {
      kind: 'blocked_by',
      id: 'CAM-9',
      collection: 'Cambios',
      type: liveTypes[0]?.name ?? 'Cambio',
      title: 'Renombrar el glosario antes de tocar el capítulo',
      state: 'sdo',
      turn: 'agent',
      lease: null,
    },
  ];
  const block = (o: Record<string, unknown> = {}) => ({
    parts: [],
    partsBoard: null,
    blockers: [],
    blocking: [],
    notes: [],
    gates: null,
    branch: { value: V2_BRANCH, repo: 'D:/proyectos/guia' },
    thread: [],
    questions: [],
    ...o,
  });
  const other = live('CAM-9', 'Renombrar el glosario antes de tocar el capítulo', {
    state: 'sdo',
    turn: 'agent',
    lease: held(12),
    updatedAt: ago(12),
  });
  const items: Item[] = [];
  const events: Record<string, unknown[]> = {};
  const evidence: Record<string, unknown[]> = {};
  const extra: Record<string, Record<string, unknown>> = {};
  const add = (it: Item, ev_: unknown[], evi: unknown[], ex: Record<string, unknown> = {}) => {
    items.push(it);
    events[it.id] = ev_;
    evidence[it.id] = evi;
    extra[it.id] = ex;
  };
  add(other, [levent(1, 'created', PERSON, 200, { state: 'sdo' })], []);
  const shots = (round: 1 | 2 | 3) => {
    const at = round === 3 ? 25 : round === 2 ? 610 : 1510;
    const tag = `r${round}`;
    return [
      v2File(files, {
        item: 'CAM-3',
        part: 'eshots',
        role: 'before',
        name: 'antes.png',
        kind: 'image',
        min: at,
        sha: 'sha-antes',
      }),
      v2File(files, {
        item: 'CAM-3',
        part: 'eshots',
        role: 'after',
        name: round === 3 ? 'despues-3.png' : `despues-${round}.png`,
        kind: 'image',
        min: at,
        sha: `sha-despues-${tag}`,
      }),
    ];
  };
  const stdBlock = block({ thread: [] });
  if (variant === 'small') {
    const it = base({
      id: 'CAM-5',
      title: 'Corregir la errata «tarotitas» en el pie de la portada',
      state: 'sdo__review',
      turn: 'human',
      round: 1,
      updatedAt: ago(8),
      fields: {
        fwhat: 'Dice «tarotitas» y es «tarotistas».',
        fvalid: 'Mirar el pie de la portada.',
        fkind: 'cerror',
        frepo: 'D:/proyectos/guia',
        fbranch: 'cambio/CAM-5-errata',
      },
    });
    add(
      it,
      [
        levent(1, 'created', PERSON, 120, { state: 'saclarar' }),
        levent(2, 'claimed', V2_AGENT, 100, { holder: V2_AGENT.name }),
        levent(3, 'transitioned', V2_AGENT, 90, { from: 'saclarar', to: 'sdo' }),
        levent(4, 'claimed', V2_AGENT, 85, { holder: V2_AGENT.name }),
        handoff(5, V2_AGENT, 8, 'Corregí la errata en una línea de portada.md.'),
      ],
      [
        v2File(files, {
          item: 'CAM-5',
          part: 'ecode',
          name: 'cambio.diff',
          kind: 'diff',
          min: 10,
          sha: 'sha-d5',
          body: `diff --git a/portada.md b/portada.md\n--- a/portada.md\n+++ b/portada.md\n@@ -3,1 +3,1 @@\n-Hecho por tarotitas\n+Hecho por tarotistas\n`,
        }),
      ],
      {
        board: block({ branch: { value: 'cambio/CAM-5-errata', repo: 'D:/proyectos/guia' } }),
        transitions: true,
      },
    );
    return { items, events, evidence, extra, files };
  }
  if (variant === 'done') {
    const it = base({
      id: 'CAM-3',
      state: 'done',
      turn: 'none',
      closes: 'done',
      round: 0,
      updatedAt: ago(90),
    } as Partial<Item>);
    add(
      it,
      [
        ...history(
          3,
          'Ahora «consultante» está explicado y el glosario ya no usa términos técnicos.',
        ),
        levent(12, 'transitioned', PERSON, 100, { from: 'sdo__review', to: 'sint' }),
        levent(13, 'transitioned', V2_AGENT, 90, {
          from: 'sint',
          to: 'done',
          note: 'Integrado en main.',
        }),
      ],
      [
        ...shots(3),
        v2File(files, {
          item: 'CAM-3',
          part: 'ecode',
          name: 'cambio.diff',
          kind: 'diff',
          min: 25,
          sha: 'sha-d3',
          body: V2_DIFF,
        }),
      ],
      {
        board: block({
          merged: { at: ago(90), by: V2_AGENT.name, branch: V2_BRANCH, commit: '4f1c2ab' },
          closedBy: { doer: V2_AGENT.name, reviewer: { kind: 'human', name: 'tú' } },
        }),
      },
    );
    return { items, events, evidence, extra, files };
  }
  const last =
    'Ahora «consultante» está explicado y el glosario ya no usa «retraso madurativo». Revisé el capítulo completo en el navegador.';
  const rounds: 1 | 2 | 3 =
    variant === 'ask' || variant === 'stuck' || variant === 'working' ? 2 : 3;
  const it = base({
    id: 'CAM-3',
    state: variant === 'review' || variant === 'merge' ? 'sdo__review' : 'sdo',
    turn:
      variant === 'review' || variant === 'merge' ? 'human' : variant === 'ask' ? 'human' : 'agent',
    round: rounds,
    updatedAt: ago(variant === 'stuck' ? 130 : variant === 'ask' ? 6 : 20),
    ...(variant === 'working' ? { lease: heldHere(10) } : {}),
    ...(variant === 'stuck'
      ? {
          expiredLease: {
            holder: V2_AGENT.name,
            expiresAt: ago(100),
            gone: true,
          } as unknown as Item['expiredLease'],
        }
      : {}),
    ...(variant === 'ask'
      ? {
          lease: heldHere(9),
          asks: {
            question: 1,
            by: V2_AGENT.name,
            text: '«Consultante» aparece 14 veces en el capítulo. ¿La explico solo la primera vez o cada vez que aparece?',
            at: ago(6),
            options: [
              'Solo la primera vez',
              'Cada vez que aparece',
              'Primera vez y en el glosario',
            ],
            recommended: 3,
          },
        }
      : {}),
  } as Partial<Item>);
  const reviewing = variant === 'review' || variant === 'merge';
  const evi: unknown[] = [];
  if (rounds >= 1) {
    // The earlier rounds' files, then this one's.
    evi.push(
      v2File(files, {
        item: 'CAM-3',
        part: 'eshots',
        role: 'before',
        name: 'antes.png',
        kind: 'image',
        min: 1510,
        sha: 'sha-antes',
      }),
      v2File(files, {
        item: 'CAM-3',
        part: 'eshots',
        role: 'after',
        name: 'despues-1.png',
        kind: 'image',
        min: 1510,
        sha: 'sha-despues-r1',
      }),
      v2File(files, {
        item: 'CAM-3',
        part: 'ecode',
        name: 'cambio-r1.diff',
        kind: 'diff',
        min: 1510,
        sha: 'sha-d1',
        body: V2_DIFF.slice(0, 600),
      }),
    );
  }
  if (rounds >= 2)
    evi.push(
      ...shots(2).slice(1),
      v2File(files, {
        item: 'CAM-3',
        part: 'etext',
        name: 'antes.md',
        kind: 'markdown',
        min: 610,
        sha: 'sha-md-antes',
        body: MD_ANTES,
      }),
      v2File(files, {
        item: 'CAM-3',
        part: 'etext',
        name: 'despues.md',
        kind: 'markdown',
        min: 610,
        sha: 'sha-md-despues-r2',
        body: MD_DESPUES.slice(0, 300),
      }),
    );
  if (rounds >= 3)
    evi.push(
      ...shots(3).slice(1),
      v2File(files, {
        item: 'CAM-3',
        part: 'etext',
        name: 'despues-2.md',
        kind: 'markdown',
        min: 25,
        sha: 'sha-md-despues-r3',
        body: MD_DESPUES,
      }),
      v2File(files, {
        item: 'CAM-3',
        part: 'ecode',
        name: 'cambio.diff',
        kind: 'diff',
        min: 25,
        sha: 'sha-d3',
        body: V2_DIFF,
      }),
      v2File(files, {
        item: 'CAM-3',
        part: 'eout',
        name: 'build.log',
        kind: 'log',
        min: 25,
        sha: 'sha-out',
        body: LOG_OUT,
      }),
      v2File(files, {
        item: 'CAM-3',
        part: 'etest',
        name: 'pruebas.log',
        kind: 'log',
        min: 25,
        sha: 'sha-test',
        body: LOG_TEST,
      }),
    );
  // `sizes`: a page shot at two sizes in the round before and in this one (the reader's «not seen»).
  if (asked === 'sizes')
    for (const [round, min] of [
      [2, 610],
      [3, 25],
    ] as const)
      for (const width of [1280, 390])
        evi.push(
          v2File(files, {
            item: 'CAM-3',
            part: 'eshots',
            name: `portada-${width}.png`,
            kind: 'image',
            min,
            sha: `sha-portada-${width}-r${round}`,
          }),
        );
  const thread = [
    // What the person sent back with at round 1: the agent answered it in round 2, so no page says it
    // is a comment still waiting to go with a send-back.
    {
      ...note(1, 1400, 'El ejemplo del segundo apartado también se queda corto.', 1),
      answer: {
        by: V2_AGENT.name,
        text: 'Hecho: lo alargué.',
        at: ago(1380),
      },
    },
    note(2, 500, 'Mira también la tabla del final del glosario.', 3, true),
  ];
  const ex: Record<string, unknown> = {
    board: block({
      blockers: variant === 'working' || ready ? [] : blockers,
      thread:
        asked === 'waiting'
          ? [thread[0], note(3, 5, 'El degradado tapa demasiado; poner la foto de la feria.', 2)]
          : rounds >= 3
            ? thread
            : thread.slice(0, 1),
      ...(variant === 'ask'
        ? {
            asking: {
              question: 1,
              text: '«Consultante» aparece 14 veces en el capítulo. ¿La explico solo la primera vez o cada vez que aparece?',
              at: ago(6),
              by: V2_AGENT.name,
              step: 'sdo',
              stepName: 'Hacerlo',
              round: 2,
              options: [
                'Solo la primera vez',
                'Cada vez que aparece',
                'Primera vez y en el glosario',
              ],
              recommended: 3,
            },
          }
        : {}),
      worker: {
        name: V2_AGENT.name,
        lastSeen: ago(variant === 'stuck' ? 100 : 2),
        holds: variant !== 'stuck',
      },
    }),
    relations: variant === 'working' || ready ? [] : rel,
    transitions: reviewing,
  };
  if (reviewing) {
    ex.advice = [
      {
        kind: 'doubt',
        note: 'El glosario sigue diciendo «PSE» en la tabla del final: no lo vi en las capturas.',
        by: V2_ASSIST.name,
        assistant: true,
        verified: true,
        at: ago(10),
      },
    ];
    ex.carried = [
      {
        branch: 'cambio/CAM-4-glosario',
        count: 2,
        authors: ['claude-asis-cambios'],
        item: { id: 'CAM-4', title: 'Ordenar el glosario' },
      },
    ];
  }
  if (variant === 'merge') ex.mergeRound = { files: 2 };
  if (asked === 'text') {
    evi.length = 0;
    it.fields = { ...it.fields, fdraft: '## Borrador 5\n\nCada carta se explica al nombrarla.' };
  }
  const said = history(rounds, last, reviewing);
  if (asked === 'wide' || asked === 'mixed' || asked === 'pics')
    oneWidth(asked, it, evi, said, files);
  add(it, said, evi, ex);
  void stdBlock;
  return { items, events, evidence, extra, files };
}

const LONG =
  'Que las palabras difíciles del capítulo 01 se expliquen dentro de la narración, con una frase corta cada una, sin que quien lee tenga que ir al glosario ni detenerse, y que no quede ningún término técnico sin explicar en ninguna parte del capítulo, tampoco en las leyendas de las imágenes ni en los títulos de los apartados.';
const TABLE = `palabra,explicación,apartado,veces,queda en el glosario
arcano,una carta con un significado grande que se lee con calma,Palabras difíciles,3,sí
palo,cada uno de los cuatro grupos de la baraja,Palabras difíciles,5,sí
consultante,quien pregunta a las cartas,Palabras difíciles,14,sí
`;
const PLAIN_LOG = Array.from(
  { length: 30 },
  (_, i) =>
    `12:04:${String(i).padStart(2, '0')} [build] page ${i} built from src/content/capitulos/capitulo-${i}.md in 41ms`,
).join('\n');

// The evidence of the one-width scenes: every kind, some under their part and some loose.
function oneWidth(
  asked: string,
  it: Item,
  evi: unknown[],
  events: unknown[],
  files: Record<number, string>,
) {
  const file = (
    part: string,
    name: string,
    kind: 'image' | 'diff' | 'markdown' | 'log',
    body?: string,
  ) =>
    v2File(files, {
      item: it.id,
      part,
      name,
      kind,
      min: 22,
      sha: `sha-w-${name}`,
      ...(body === undefined ? {} : { body }),
    });
  // A file of a kind v2File has no name for.
  const other = (name: string, kind: string, contentType: string, body: string) => ({
    ...file('', name, 'log', body),
    kind,
    contentType,
  });
  evi.length = 0;
  if (asked === 'mixed') {
    evi.push(
      file('ecode', 'cambio.diff', 'diff', V2_DIFF),
      file('eshots', 'portada.png', 'image'),
      file('etext', 'despues.md', 'markdown', MD_DESPUES),
    );
    return;
  }
  if (asked === 'pics') {
    evi.push(
      file('eshots', 'portada.png', 'image'),
      file('eshots', 'glosario.png', 'image'),
      file('eshots', 'indice.png', 'image'),
    );
    return;
  }
  const loose = (e: object) => ({ ...e, module: undefined });
  const byPerson = (e: object) => ({ ...loose(e), actor: PERSON });
  it.fields = {
    ...it.fields,
    fwhat: `${LONG}\n\n${LONG}`,
    fvalid: LONG,
    fimpact: LONG,
  };
  evi.push(
    file('ecode', 'cambio.diff', 'diff', V2_DIFF),
    file('eshots', 'portada.png', 'image'),
    file('eshots', 'glosario.png', 'image'),
    file('eshots', 'indice.png', 'image'),
    file('etext', 'despues.md', 'markdown', MD_DESPUES),
    file('eout', 'build.log', 'log', PLAIN_LOG),
    file('etest', 'pruebas.log', 'log', LOG_TEST),
    loose(file('', 'otro.diff', 'diff', V2_DIFF)),
    loose(file('', 'notas.md', 'markdown', MD_ANTES)),
    loose(file('', 'salida.log', 'log', PLAIN_LOG)),
    loose(file('', 'foto-1.png', 'image')),
    loose(file('', 'foto-2.png', 'image')),
    loose(file('', 'foto-3.png', 'image')),
    loose(other('palabras.csv', 'file', 'text/csv', TABLE)),
    loose(
      other(
        'flujo.mmd',
        'diagram',
        'text/plain',
        'flowchart LR\n a[Leer] --> b[Explicar] --> c[Revisar]\n',
      ),
    ),
    loose(other('recorrido.mp4', 'video', 'video/mp4', 'x')),
    byPerson(file('', 'referencia.png', 'image')),
    byPerson(file('', 'mis-notas.md', 'markdown', MD_ANTES)),
  );
  const asks = {
    question: 7,
    text: `¿La palabra «consultante» se explica solo la primera vez? ${LONG}`,
    step: 'sdo',
    stepName: 'Hacerlo',
    round: 2,
  };
  events.splice(
    events.length - 1,
    0,
    levent(20, 'question_asked', V2_AGENT, 450, asks),
    levent(21, 'question_answered', PERSON, 440, { question: 7, mode: 'text', text: LONG }),
  );
}

function v2Scene(name: string, phone: boolean) {
  scene('toca', phone);
  const def = v2Definition();
  // `item-v2-text`: the step hands in a text, and no file.
  if (name === 'item-v2-text') {
    def.parts.fdraft = { id: 'fdraft', name: 'Borrador', kind: 'long', hint: '', options: [] };
    const doing = def.steps.find((s) => s.id === 'sdo');
    if (doing) doing.hand = [{ ref: 'fdraft', req: 'always', fresh: false }];
  }
  standOnBoard(def);
  fileSeq = 100;
  const kit = v2Kit(name);
  const id = kit.items.find((x) => x.id !== 'CAM-9')?.id ?? 'CAM-3';
  set({
    items: kit.items,
    route: { view: 'board', board: 'Cambios', item: id } as Route,
    messages: [],
    live: { events: kit.events, evidence: kit.evidence, extra: kit.extra, files: kit.files },
  });
}

function guideScene(name: string, phone: boolean) {
  scene(GUIDE_BASE[name] ?? 'toca', phone);
  const over: Partial<Db> = {};
  if (name === 'guide-start') Object.assign(over, { ownBoards: false, items: [] });
  if (name === 'guide-talk') Object.assign(over, { messages: [] });
  // The card that tells the person of their rules (guide-rules): a clash, the longest of them, whose
  // question the box must leave in sight with its options.
  if (name === 'guide-rules')
    Object.assign(over, {
      messages: [
        // Some talk above it, so the thread has somewhere to scroll, as a real one does.
        ...[1, 3].flatMap((id) => [
          message({
            id,
            author: 'person',
            text: 'Revisa la página de envíos y dime qué le falta antes de publicarla.',
            at: ago(10 - id),
          }),
          message({
            id: id + 1,
            author: 'assistant',
            replyTo: id,
            root: id,
            text: 'Le falta el plazo de entrega y el aviso de los días hábiles. Ya hice las tareas.',
            at: ago(10 - id),
          }),
        ]),
        message({ id: 5, author: 'person', text: 'Usa siempre pnpm, no npm.', at: ago(3) }),
        message({
          id: 6,
          author: 'assistant',
          replyTo: 5,
          root: 5,
          text: 'Estos dos textos piden cosas opuestas.\nTu regla de este proyecto: «Usa pnpm, no npm.»\nAGENTS.md: «Instala las dependencias con npm.»\n¿Cuál vale?',
          options: ['Quedarme con mi regla', 'Quedarme con lo del archivo', 'Las dos: lo explico'],
          optionText: [3],
          asks: 'rule_clash',
          at: ago(2),
        }),
      ],
    });
  if (name === 'guide-direct') Object.assign(over, { handLink: true });
  if (
    [
      'guide-board',
      'guide-task',
      'guide-toca',
      'guide-paperwork',
      'guide-review',
      'guide-round2',
      'guide-quiet',
      'guide-waiting',
      'guide-nofit',
      'guide-editor',
      'guide-tray',
    ].includes(name)
  )
    Object.assign(over, liveScene(name));
  if (name === 'guide-nofit')
    Object.assign(over, {
      extraBoards: [
        {
          id: 'b-ideas',
          name: 'Ideas',
          item: 'Idea',
          icon: 'bulb',
          builtin: false,
          status: 'draft',
          liveVersion: null,
          collection: null,
          open: 0,
          requestItem: 'PED-1',
          definition: liveDef,
        },
      ],
    });
  if (name === 'guide-editor') {
    // A change in the editor that is not published: a step renamed.
    const changed: BoardDefinition = JSON.parse(JSON.stringify(liveDef));
    const first = changed.steps[0];
    if (first) first.name = 'Analizar y comparar';
    Object.assign(over, { draft: changed });
  }
  if (name === 'guide-page' || name === 'guide-prefs')
    Object.assign(over, { route: { view: name === 'guide-page' ? 'guide' : 'preferences' } });
  set(over);
}

// What the server keeps of the guide, as the page sets it (`seen=start,talk`, `off=1`, `updated=1`).
export function guideState(
  seen: string[],
  on: boolean,
  updated: boolean,
  paired: boolean,
  // The project's own data is past a gigabyte (the `space` moment).
  big = false,
  // The person is still to be asked whether to keep the guides.
  ask = false,
  // The person has a rule, or one proposed to them (the `rules` moment).
  ruled = false,
): void {
  set({
    guide: {
      on,
      ask,
      seen: seen.map((id) => ({ id, at: ago(60 * 24 * 3), how: 'told' })) as GuideView['seen'],
      lastToldAt: null,
      updated,
      now: new Date(NOW).toISOString(),
      big,
      ruled,
      ruleListed: ruled,
    },
    phonePaired: paired,
  });
}

// Rendimiento: three digits of handoffs, a full meter (100 %) and one digit, in one table.
const figures = (handoffs: number, sentBack: number) => ({
  handoffs,
  sentBack,
  finishedSteps: Math.max(1, handoffs - sentBack),
  rounds: Math.round(handoffs * 1.3),
  itemsFinished: Math.round(handoffs / 6),
  discards: 0,
  medianClaimToHandoffMs: 3 * 60_000,
});
const perfRow = (family: string, effort: string, handoffs: number, sentBack: number) => ({
  family,
  effort,
  ...figures(handoffs, sentBack),
  models: [{ model: `claude-${family}-5`, ...figures(handoffs, sentBack) }],
  steps: [{ board: 'Cambios', step: 'sfix', stepName: 'Arreglar', ...figures(handoffs, sentBack) }],
});
const performanceView = {
  rows: [
    perfRow('sonnet', 'high', 163, 39),
    perfRow('sonnet', 'medium', 26, 6),
    perfRow('opus', 'low', 15, 4),
    perfRow('haiku', 'low', 8, 8),
    perfRow('opus', 'high', 7, 0),
  ],
  total: figures(219, 57),
  boards: ['Cambios'],
  since: null,
};

const noteAsk = {
  id: 3,
  ref: 'B-3',
  text: 'Que el botón de comprar sea más grande',
  at: ago(6),
  by: 'tú',
  attachments: [],
  state: 'asking',
  waitsFor: null,
  claimedBy: 'refiner-1',
  claimUntil: null,
  questions: [],
  asking: {
    question: 1,
    text: '¿Más grande en todas las pantallas o solo en el móvil?',
    at: ago(4),
    by: 'refiner-1',
    options: ['En todas', 'Solo en el móvil', 'Pregúntame luego'],
    recommended: 1,
  },
  item: null,
  filedBy: null,
  filedAt: null,
  closedBy: null,
  closedAt: null,
  closeReason: null,
};

// The `guide-paperwork` scene: Otea's offer to do the routine of each change waits for an answer.
let offered = false;

function pendingOf(items: Item[]) {
  const entries = items.flatMap((it) =>
    it.asks
      ? [
          {
            kind: 'question',
            ref: it.id,
            title: it.title,
            since: it.asks.at,
            by: it.asks.by,
            text: it.asks.text,
            options: it.asks.options,
            recommended: it.asks.recommended,
          },
        ]
      : (it.state === 'verify' || it.state.endsWith('__review')) &&
          it.turn === 'human' &&
          !it.waitingOn
        ? [
            {
              kind: 'review',
              ref: it.id,
              title: it.title,
              since: it.updatedAt,
              by: 'kitop-cambios',
            },
          ]
        : it.turn === 'human' && it.state === 'reported'
          ? [{ kind: 'step', ref: it.id, title: it.title, since: it.updatedAt, by: 'tú' }]
          : [],
  );
  if (offered)
    entries.push({
      kind: 'proposal',
      ref: 'paperwork',
      title: 'Let Otea take care of the routine?',
      since: null,
    } as unknown as (typeof entries)[number]);
  // A question of the assistant's in an older turn of a long thread (a `-room` scene with `n`): the
  // row that jumps to a turn, for the room check.
  if (askedAt !== undefined)
    entries.unshift({
      kind: 'assistant',
      ref: String(askedAt),
      title: '¿Sigo con los timeouts?',
      since: ago(40),
      by: 'quill',
      turn: askedAt,
    } as (typeof entries)[number]);
  return { count: entries.length, entries, blocks: [], queues: [], assistant: null };
}

// What the page's actions do: the server's part (the item changes) and the toast the real action
// raises after it, with the Deshacer that puts it back.
export function appOf(): Partial<App> {
  const s = state;
  const reopen = (id: string) => {
    const was = s.was.get(id);
    if (was) set({ items: state.items.map((it) => (it.id === id ? was : it)) });
  };
  return {
    now: s.now,
    phone: s.phone,
    guide: s.guide,
    ownBoards: s.ownBoards,
    ...(s.handLink ? { assistantLink: { mode: 'manual', chosen: false } as const } : {}),
    phoneOffer: s.phonePaired ? { paired: true } : { paired: false, taken: true, notices: false },
    collections: [
      s.live ? liveCollection : collection,
      ...(s.moreBoards ? railBoards : []),
    ] as unknown as App['collections'],
    collectionsReady: true,
    agents: s.agents as unknown as App['agents'],
    project: { id: 'hm', name: 'Reparto', icon: null },
    ...(elsewhere > 0
      ? {
          projects: [
            { id: 'hm', name: 'Reparto', current: true, waiting: [], open: 0, withAgents: 0 },
            {
              id: 'lw',
              name: 'lartweib-web',
              current: false,
              waiting: Array.from({ length: elsewhere }, (_, i) => ({ id: `LW-${i + 1}` })),
              open: elsewhere,
              withAgents: 0,
              paths: [],
            },
          ] as unknown as NonNullable<App['projects']>,
        }
      : {}),
    // No agent works, the assistant listens: the longest words the agents pill says (D-d223f8).
    assistant: s.none
      ? null
      : ({
          ...(away
            ? {
                ...awayView,
                waiting: { count: 3, messages: 2, notes: 1, reports: 0, since: AWAY_SINCE },
              }
            : {
                name: 'quill',
                state: working ? 'connected' : 'listening',
                since: null,
                pending: 0,
              }),
          ...(acting ? { acting: true } : {}),
        } as App['assistant']),
    all: s.items,
    items: { status: 'ready', value: s.items },
    // The project's feed, from the live board's items' own events (the guide reads who sent back what).
    feed: Object.entries(s.live?.events ?? {})
      .flatMap(([itemId, list]) => list.map((e) => ({ ...(e as { at: string }), itemId })))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .map((e, i) => ({ ...e, id: i + 1 })) as unknown as App['feed'],
    pending: pendingOf(s.items) as unknown as App['pending'],
    version: seq + 1,
    route: s.route,
    go: (view) => set({ route: view as Route }),
    openItem: (id) => set({ route: { ...s.route, item: id } as Route }),
    closeItem: () => {
      const { item: _item, ...view } = s.route as Route & { item?: string };
      set({ route: view as Route });
    },
    answer: async (id, _given, text) => {
      const before = state.items.find((it) => it.id === id);
      if (before) state.was.set(id, before);
      // The feed takes the question away a moment after the tap.
      setTimeout(
        () =>
          set({
            items: state.items.map((it) => {
              if (it.id !== id) return it;
              const { asks: _asks, ...rest } = it;
              return { ...rest, turn: 'agent', state: 'fixing' } as Item;
            }),
          }),
        250,
      );
      if (text === undefined) return;
      await new Promise((r) => setTimeout(r, 200));
      toast({ msg: text, id, undo: () => reopen(id) });
    },
    move: async (id, to, _reason, text) => {
      const before = state.items.find((it) => it.id === id);
      if (before) state.was.set(id, before);
      set({
        items: state.items.map((it) =>
          it.id === id
            ? ((state.lands
                ? { ...it, state: 'fixing', turn: 'agent' }
                : { ...it, state: to, turn: 'none' }) as Item)
            : it,
        ),
      });
      if (text === undefined) return;
      await new Promise((r) => setTimeout(r, 150));
      toast({ msg: text, id, undo: () => reopen(id) });
    },
  };
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });

// The hand-in as the server reads it (core/pairing.ts over the files of this round and of the one
// before): the item-v2 scenes' rounds are cut by when the person sent the item back.
const handInOf = (id: string) => {
  const files = (state.live?.evidence[id] ?? []) as Evidence[];
  const events = (state.live?.events[id] ?? []) as { at: string; data: { from?: string } }[];
  const backs = events.filter((e) => e.data.from === 'sdo__review').map((e) => e.at);
  const last = backs.at(-1);
  if (!last) return null;
  const now = files.filter((f) => f.createdAt > last);
  const before = files.filter((f) => f.createdAt <= last && f.createdAt > (backs.at(-2) ?? ''));
  if (now.length === 0) return null;
  const items = pairRounds(before, now).flatMap(({ after, before: was, how }) =>
    after
      ? [
          {
            evidence: after.id,
            filename: after.filename,
            kind: after.kind,
            module: after.module,
            role: after.role,
            sha256: after.sha256,
            size: after.size,
            change: changeOf({ after, ...(was ? { before: was } : {}), how }),
            changed: changeOf({ after, ...(was ? { before: was } : {}), how }) !== 'same',
            how,
            ...(was
              ? {
                  counterpart: {
                    evidence: was.id,
                    filename: was.filename,
                    round: backs.length,
                    sha256: was.sha256,
                    size: was.size,
                  },
                }
              : {}),
            delta: { bytes: 0 },
            mark: {},
            facts: {},
          },
        ]
      : [],
  );
  const total = items.length;
  return {
    item: id,
    handoff: `sdo:${backs.length + 1}`,
    round: backs.length + 1,
    earlier: backs.length,
    rounds: [backs.length, backs.length + 1],
    items,
    progress: { total, seen: 0, unseen: total, same: 0, ok: 0, fix: 0 },
  };
};

const view = (id: string) => {
  const it = state.items.find((x) => x.id === id);
  // On the live board an item's history and pictures are its own (liveScene), and what it can do is
  // the board's: the page works its moves out from the definition.
  if (it && state.live) {
    const more = state.live.extra?.[id] ?? {};
    const { transitions: asked, ...extra } = more;
    return {
      ...it,
      events: state.live.events[id] ?? [],
      // Approving takes it to the next step; sending it back, with notes, to its own.
      transitions:
        asked === true
          ? [
              { to: 'sint', by: 'human', reasonRequired: false, turn: 'agent' },
              { to: 'sdo', by: 'human', reasonRequired: true, turn: 'agent' },
            ]
          : it.turn === 'human' && it.state === 'sanalyse__review'
            ? [
                { to: 'sexec', by: 'human', reasonRequired: false, turn: 'agent' },
                { to: 'sanalyse', by: 'human', reasonRequired: true, turn: 'agent' },
              ]
            : [],
      relayable: [],
      missing: [],
      evidence: state.live.evidence[id] ?? [],
      relations: [],
      ...extra,
    };
  }
  return (
    it && {
      ...it,
      ...(state.advice
        ? {
            advice: [
              {
                kind: 'doubt',
                note: 'Nadie vio el botón azul en pantalla: va sin capturas, solo con el cambio escrito.',
                by: 'quill',
                assistant: true,
                verified: true,
                at: ago(1),
              },
              {
                kind: 'doubt',
                note: 'Nadie vio el botón en pantalla: solo revisé el CSS escrito.',
                by: 'kitop-cambios',
                assistant: false,
                verified: true,
                at: ago(1),
              },
            ],
          }
        : {}),
      events: [
        {
          id: 1,
          type: 'transitioned',
          actor: { kind: 'agent', name: 'kitop-cambios' },
          at: ago(50),
          data: { from: 'fixing', to: 'verify', reason: 'Qué cambié: solo 3 líneas de css.' },
        },
        ...(state.long
          ? Array.from({ length: 28 }, (_, i) => ({
              id: 10 + i,
              type: 'noted',
              actor: { kind: 'agent', name: 'kitop-cambios' },
              at: ago(49 - i),
              data: { text: `Ronda ${i + 1}: ajusté el espaciado y volví a mirar la ficha.` },
            }))
          : []),
      ],
      transitions: [
        { to: 'fixed', by: 'human', reasonRequired: false, turn: 'none', closes: 'done' },
        { to: 'fixing', by: 'human', reasonRequired: true, turn: 'agent' },
      ],
      relayable: [],
      missing: [],
      evidence: [
        ev(1, 'before', 'antes-index.png'),
        ev(2, 'after', 'despues-index.png'),
        // The branch's diff, as the reader draws it (dock.mjs opens it).
        ...(state.advice
          ? [
              {
                ...ev(3, 'single', 'otea-branch-3b9823b.diff'),
                module: null,
                kind: 'diff',
                contentType: 'text/x-diff',
                size: DIFF.length,
              },
            ]
          : []),
        ...(state.long
          ? [
              {
                ...ev(4, 'single', 'walk.gif'),
                module: null,
                contentType: 'image/gif',
                caption:
                  'Tortuga y pulpo caminando por la ficha de la tienda, antes y después del ajuste',
              },
            ]
          : []),
      ],
      relations: [],
    }
  );
};

// The guide's own writes, answered as the server does (src/app/guide-state.ts): a claim is told once,
// never while it is off, never two close together.
let reserved: { id: string; at: number } | null = null;
function guideAnswer(path: string, init?: RequestInit): Response {
  const body = JSON.parse(String(init?.body ?? '{}')) as {
    id?: string;
    after?: string;
    on?: boolean;
    asked?: boolean;
    known?: boolean;
  };
  const g = state.guide;
  const now = NOW + guideClock + (performance.now() | 0);
  // As the server does (src/app/guide-state.ts): a claim only holds the moment, for one page at a
  // time; it is seen when the box was really up, and a box that went away unseen gives it back.
  if (path.endsWith('/api/guide/claim')) {
    if (body.asked === true) return json({ claimed: true, view: g });
    const known = g.seen.some((s) => s.id === body.id);
    const soon = heldByGap(
      { at: g.lastToldAt, id: g.lastToldId },
      body.id as GuideId,
      Date.now(),
      body.after as GuideId | undefined,
    );
    const busy = reserved !== null && now - reserved.at < GUIDE_RESERVE_MS;
    const why = !g.on ? 'off' : known ? 'seen' : busy ? 'busy' : soon ? 'soon' : undefined;
    if (why) return json({ claimed: false, why, view: g });
    reserved = { id: String(body.id), at: now };
    return json({ claimed: true, view: g });
  }
  if (path.endsWith('/api/guide/seen')) {
    const how = body.known === true ? 'known' : 'told';
    const at = new Date(NOW + guideClock).toISOString();
    if (reserved?.id === body.id) reserved = null;
    // The gap is judged by the page's own clock, which these scenes do not stop.
    const told =
      how === 'told' && body.asked !== true
        ? { lastToldAt: new Date().toISOString(), lastToldId: body.id }
        : {};
    // A device's own moment holds its gap and is seen by no computer.
    if (!g.seen.some((s) => s.id === body.id)) {
      const seen = isDeviceMoment(body.id as GuideId)
        ? g.seen
        : [...g.seen, { id: body.id, at, how }];
      set({ guide: { ...g, seen, ...told } as GuideView });
    }
    return json(state.guide);
  }
  if (path.endsWith('/api/guide/release')) {
    if (reserved?.id === body.id) reserved = null;
    return json(state.guide);
  }
  if (path.endsWith('/api/guide/ask/claim')) return json({ claimed: g.ask === true, view: g });
  // The question counts as a box told: nothing follows it at once.
  if (path.endsWith('/api/guide/ask/answer'))
    set({
      guide: {
        ...g,
        ask: false,
        on: body.on ?? g.on,
        lastToldAt: new Date().toISOString(),
        lastToldId: 'ask',
      },
    });
  if (path.endsWith('/api/guide/on')) set({ guide: { ...g, on: body.on === true } });
  if (path.endsWith('/api/guide/rearm'))
    set({ guide: { ...g, seen: [], lastToldAt: null, lastToldId: null } });
  return json(state.guide);
}

export function installFetch(): void {
  const native = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  const rewrite = (v: string) =>
    /\/api\/evidence\/\d+\/file/.test(v) ? picture(v.includes('/2/')) : v;
  if (native?.set)
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...native,
      set(v: string) {
        native.set?.call(this, rewrite(String(v)));
      },
    });
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input instanceof Request ? input.url : input), location.href)
      .pathname;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const answered = /\/conversation\/messages\/(\d+)\/answer$/.exec(path);
    if (method === 'POST' && answered) {
      const id = Number(answered[1]);
      const asked = state.messages.find((m) => m.id === id);
      const body = JSON.parse(String(init?.body ?? '{}')) as { option?: number };
      const chose = asked?.options[(body.option ?? 1) - 1] ?? '';
      state.was.set(`m${id}`, null as unknown as Item);
      set({
        messages: [
          ...state.messages,
          message({
            id: 100 + id,
            author: 'person',
            text: chose,
            replyTo: id,
            root: asked?.root ?? id,
            choice: { question: id, option: body.option ?? 1, text: chose } as never,
            at: new Date(NOW).toISOString(),
          }),
        ],
      });
      return json(asked ?? {});
    }
    // The person writes a message (the sides scene): it joins the thread, as the server's answer does.
    if (method === 'POST' && path.endsWith('/conversation/messages') && working) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
      const id = 500 + state.messages.length;
      const sent = message({
        id,
        author: 'person',
        text: body.text ?? '',
        at: new Date(NOW).toISOString(),
        delivery: 'pending',
        heardAt: null,
        readAt: null,
      });
      set({ messages: [...state.messages, sent] });
      return json(sent);
    }
    if (method === 'POST' && /\/bandeja\/\d+\/answer$/.test(path)) {
      // The refiner takes the answer: the note is no longer asking.
      set({
        notes: state.notes.map((n) => ({ ...(n as object), state: 'refining', asking: null })),
      });
      return json({});
    }
    if (method === 'POST' && /\/unanswer$/.test(path)) return json({});
    if (method === 'POST' && path.includes('/api/guide/')) return guideAnswer(path, init);
    // The pairing dialog (scene lan-paired): a phone pairs after it opened.
    if (path.includes('/api/lan'))
      return json({
        enabled: true,
        transport: 'lan',
        urls: ['http://192.168.1.4:4400'],
        devices:
          ++lanReads > 1
            ? [{ id: 'd1', name: 'Pixel de Ana', pairedAt: ago(0), lastSeenAt: null, hint: 'a1' }]
            : [],
      });
    // the project's first note, answered (chat-check.mjs)
    if (method === 'POST' && path.endsWith('/project/paperwork')) firstNote = false;
    if (method !== 'GET') return json({});
    if (/\/api\/evidence\/3\/file$/.test(path))
      return new Response(DIFF, { headers: { 'content-type': 'text/plain' } });
    const fileAt = path.match(/\/api\/evidence\/(\d+)\/file$/);
    const body = fileAt ? state.live?.files?.[Number(fileAt[1])] : undefined;
    if (body !== undefined)
      return new Response(body, { headers: { 'content-type': 'text/plain' } });
    // What the server works out beside an item in review (the item-v2 scenes).
    const aside = path.match(
      /\/items\/([^/]+)\/(merge-only|overlaps|diff-tip|diff-files|round-same|drift)$/,
    );
    if (aside && state.live?.extra?.[aside[1] ?? '']) {
      const more = state.live.extra[aside[1] ?? ''] ?? {};
      if (aside[2] === 'overlaps')
        return json({
          overlaps: [
            {
              id: 'CAM-4',
              title: 'Ordenar el glosario',
              files: ['src/content/glosario.md'],
              landing: false,
            },
            {
              id: 'CAM-6',
              title: 'Pie de página',
              files: ['src/content/cap-01.md', 'src/layout.astro'],
              landing: false,
            },
          ],
        });
      if (aside[2] === 'merge-only' && more.mergeRound)
        return json({
          merge: {
            files: ['src/content/glosario.md', 'src/content/cap-01.md'],
            since: '3b9823b0',
            tip: '9a41f2c7',
            branch: V2_BRANCH,
            diff: '',
          },
        });
      return json({});
    }
    if (path.endsWith('/conversation'))
      return json({
        messages: state.messages,
        more: false,
        takeovers: [],
        noteOrders: [],
        assistant: state.none
          ? null
          : away
            ? awayView
            : {
                ...assistant,
                state: working ? 'connected' : 'listening',
                ...(acting ? { acting: true } : {}),
              },
        waiting: away ? { count: 3, since: AWAY_SINCE } : { count: 0, since: null },
      });
    if (/\/conversation\/topics(\/t\d+)?$/.test(path) && working) {
      const topic = (o: Record<string, unknown> & { id: string }) => ({
        nameBy: 'assistant',
        nameAt: ago(900),
        days: [],
        group: 'other',
        ...o,
      });
      const topics = [
        topic({
          id: 't1',
          name: 'Pagos y tests de la entrega',
          turns: 3,
          messages: 6,
          firstAt: ago(4400),
          lastAt: ago(60),
          items: [
            { id: 'CAM-1', title: 'Alinear el dibujo, el nombre y los enlaces', state: 'waits' },
            { id: 'CAM-2', title: 'Precio de la ficha con separador de miles', state: 'waits' },
          ],
          standing: { key: 'waits', item: 'CAM-1', at: ago(70), count: 2 },
          group: 'waits',
        }),
        topic({
          id: 't2',
          name: 'Timeouts en un solo lugar',
          turns: 1,
          messages: 2,
          firstAt: ago(55),
          lastAt: ago(50),
          items: [],
          standing: {
            key: 'said',
            at: ago(50),
            by: 'assistant',
            said: '¿Empiezo por los tests o por los timeouts?',
          },
        }),
        topic({
          id: 't3',
          name: 'Logs de depuración en producción',
          turns: 2,
          messages: 4,
          firstAt: ago(9000),
          lastAt: ago(8800),
          items: [],
          standing: {
            key: 'said',
            at: ago(8800),
            by: 'person',
            said: 'Déjalo para la semana que viene.',
          },
        }),
      ];
      // One topic open (hablar-sides-topic): its turns, from the sample thread.
      const page = path.match(/\/conversation\/topics\/(t\d+)$/);
      if (page)
        return json({
          topic: topics.find((each) => each.id === page[1]),
          messages: state.messages.filter((each) => each.id <= 6),
          more: false,
          gaps: [],
        });
      return json({
        topics,
        totals: { topics: 3, turns: 6, messages: 12, noTopic: 1 },
        hits: [],
        loose: [],
        looseTotal: 0,
        sorting: null,
      });
    }
    if (path.endsWith('/api/guide')) return json(state.guide);
    if (/\/api\/items\/[^/]+\/rules$/.test(path)) return json({ received: [] });
    if (path.endsWith('/api/rules')) return json({ general: [], project: [], said: [], made: [] });
    // What a clash card reads of the review (guide-rules): nothing that changes its choices.
    if (path.endsWith('/api/rules/review')) return json({ open: [] });
    if (path.endsWith('/api/agents/kitop-cambios'))
      return json({
        profiles: [
          {
            profile: { harness: 'claude-code', model: 'claude-sonnet-5', effort: 'medium' },
            at: ago(60 * 24 * 3),
          },
          {
            profile: { harness: 'claude-code', model: 'claude-sonnet-5', effort: 'high' },
            at: ago(60 * 5),
          },
        ],
        steps: [
          {
            board: 'Cambios',
            step: 'sfix',
            name: 'Arreglar',
            doer: { kind: 'any' },
            reviewer: { kind: 'you' },
          },
          {
            board: 'Cambios',
            step: 'sdoc',
            name: 'Documentar',
            doer: { kind: 'any' },
            reviewer: { kind: 'none' },
          },
        ],
      });
    if (path.endsWith('/api/performance')) return json(performanceView);
    if (path.endsWith('/project/checks'))
      return json({ runs: false, repos: ['reparto'], inForce: [], proposals: [], firstRuns: {} });
    if (path.endsWith('/project/paperwork'))
      return json({
        mode: 'otea',
        dismissed: false,
        proposal: false,
        firstNote,
        remoteAdded: [],
      });
    if (path.endsWith('/project/settings'))
      return json({
        id: 'reparto',
        name: 'Reparto',
        storage: 'common',
        root: 'D:\\Proyectos\\reparto',
        dataDir: 'C:\\Users\\ana\\.otea\\data\\reparto',
        registered: true,
        database: { path: 'C:\\Users\\ana\\.otea\\data\\reparto\\otea.db', bytes: 2457600 },
        evidence: {
          path: 'C:\\Users\\ana\\.otea\\data\\reparto\\evidence',
          bytes: 18874368,
          files: 42,
        },
        items: 6,
        collections: [{ name: 'Cambios', preset: 'bug-triage' }],
        paths: [
          {
            path: 'D:\\Proyectos\\reparto',
            kind: 'repo',
            missing: false,
            repos: [
              {
                name: 'reparto',
                folder: 'D:\\Proyectos\\reparto',
                gate: 'hard',
                items: 6,
                remote: true,
              },
            ],
          },
          { path: 'D:\\Proyectos\\reparto-docs', kind: 'folder', missing: false, repos: [] },
        ],
        assistantAgents: 'ask',
        paperwork: {
          mode: 'agent',
          dismissed: true,
          proposal: false,
          firstNote: false,
          remoteAdded: [],
        },
      });
    if (path.endsWith('/project-language')) return json({ lang: 'es' });
    if (path.endsWith('/agent-prompt'))
      return json({ kind: 'assistant', prompt: 'Eres el asistente de este proyecto.' });
    if (path.endsWith('/assistant/harnesses'))
      return json({
        harnesses: [{ id: 'claude', name: 'Claude Code', installed: true, version: '2.1.230' }],
      });
    if (path.endsWith('/assistant'))
      return json({ assistant: state.none ? null : away ? awayView : assistant });
    // A board of their own with a live definition, as the server serves the list and a record.
    if (state.live && path.endsWith('/boards'))
      return json({ boards: [liveSummary, ...state.extraBoards] });
    if (state.live && path.endsWith('/boards/b-cambios'))
      return json({ record: liveRecord(state.draft), problems: [] });
    if (path.endsWith('/boards') || path.endsWith('/boards/archived')) return json({ boards: [] });
    if (path.endsWith('/templates')) return json({ templates: [] });
    if (path.endsWith('/opened')) return json({ evidence: [] });
    // Nothing left to see, as the server says it: unread, Aprobar would ask before it went.
    if (path.endsWith('/hand-in'))
      return json(
        handInOf(path.split('/').at(-2) ?? '') ?? {
          progress: { total: 0, seen: 0, unseen: 0, same: 0, ok: 0, fix: 0 },
        },
      );
    if (path.endsWith('/bandeja')) return json({ entries: state.notes });
    const m = path.match(/\/items\/([^/]+)$/);
    if (m) return json(view(m[1] ?? '') ?? {}, view(m[1] ?? '') ? 200 : 404);
    return json([]);
  };
}
