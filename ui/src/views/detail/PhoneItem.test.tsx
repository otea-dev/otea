// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, inMinutes, NOW, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount } from '../../test-dom.tsx';
import type { CollectionView, ItemEvent, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';
import { HandedList } from './PhoneItem.tsx';

afterEach(() => setLanguage('en'));

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;
let seq = 0;
const ev = (
  type: string,
  actor: ItemEvent['actor'],
  data: Record<string, unknown>,
  m: number,
): ItemEvent => ({ id: ++seq, type, actor, at: ago(m), data });
const mender = { kind: 'agent', name: 'Mender' } as const;
const you = { kind: 'human', name: 'fede' } as const;

const shot = (id: number, filename: string, m: number) => ({
  id,
  itemId: 'ERR-214',
  role: 'single' as const,
  module: null,
  kind: filename.endsWith('.png') ? ('image' as const) : ('file' as const),
  filename,
  contentType: filename.endsWith('.png') ? 'image/png' : 'text/plain',
  size: 10,
  sha256: '',
  caption: null,
  createdAt: ago(m),
  actor: mender,
  channel: 'cli',
});

const review: ItemView = {
  id: 'ERR-214',
  collection: 'Errores',
  type: bug.name,
  title: 'Los lobos no cruzan el puente de cuerda',
  fields: { severity: 'high', category: 'gameplay' },
  presetVersion: 3,
  state: 'verify',
  turn: 'human',
  createdAt: ago(900),
  updatedAt: ago(14),
  createdBy: { kind: 'agent', name: 'Scout' },
  lease: null,
  events: [
    ev('created', { kind: 'agent', name: 'Scout' }, { state: 'reported' }, 900),
    ev('transitioned', you, { from: 'reported', to: 'accepted' }, 800),
    ev('transitioned', mender, { from: 'accepted', to: 'fixing' }, 700),
    ev('transitioned', mender, { from: 'fixing', to: 'verify', reason: 'Lo probé.' }, 600),
    ev('transitioned', you, { from: 'verify', to: 'fixing', reason: 'El último se queda.' }, 500),
    ev('transitioned', mender, { from: 'fixing', to: 'verify', reason: 'Ya cruzan.' }, 14),
  ],
  transitions: [
    { to: 'fixed', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
    { to: 'fixing', by: 'human', reasonRequired: true, turn: 'agent' },
    { to: 'wont_fix', by: 'human-ui', reasonRequired: true, turn: 'none', closes: 'discarded' },
  ],
  relayable: [],
  missing: [],
  evidence: [shot(1, 'antes.png', 650), shot(2, 'puente.png', 100), shot(3, 'wolf.ts', 90)],
  relations: [],
};

const app = (
  phone: boolean,
  agents: object[] = [],
  route: App['route'] = { view: 'toca', item: 'ERR-214' },
  short = false,
) =>
  ({
    short,
    connection: 'live',
    version: 1,
    now: NOW,
    session: { canWrite: true, canConfigure: true, canManageDevices: true },
    all: [],
    collections: [errores],
    collectionOf: (n: string) => (n === 'Errores' ? errores : undefined),
    agents,
    feed: [],
    route,
    phone,
  }) as unknown as App;

const render = (
  shown: ItemView = review,
  phone = true,
  agents: object[] = [],
  route?: App['route'],
  short = false,
) =>
  renderToStaticMarkup(
    <AppTestProvider value={app(phone, agents, route, short)}>
      <ItemSheet
        item={shown}
        full={false}
        nav={{ prev: false, next: true }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>,
  );

describe('two files of one name on the phone', () => {
  const text = (id: number, filename: string, m: number) => ({
    ...shot(id, filename, m),
    kind: 'log' as const,
  });
  // `notas.txt` handed in the first round and again in the second.
  const twice: ItemView = {
    ...review,
    evidence: [text(1, 'notas.txt', 650), text(2, 'notas.txt', 20)],
  };

  it('says which round each one is, and calls a text file text', () => {
    setLanguage('es');
    const html = render(twice);
    const rows = html.match(/<button[^>]*class="p-file"[^>]*>.*?<\/button>/g) ?? [];
    expect(rows.length).toBe(2);
    for (const row of rows) expect(row).toMatch(/ronda \d/);
    expect(rows.join()).toContain('ronda 1');
    expect(html).not.toContain('>registro<');
    expect(html).toContain('>texto<');
  });

  it('says it in a picture caption too', () => {
    setLanguage('es');
    const html = render({
      ...review,
      evidence: [shot(1, 'captura.png', 650), shot(2, 'captura.png', 20)],
    });
    const captions = html.match(/<span class="cap">.*?<\/button>/g) ?? [];
    expect(captions.length).toBe(2);
    for (const caption of captions) expect(caption).toMatch(/ronda \d/);
  });
});

describe('a phone on its side', () => {
  let mounted: Mounted | undefined;
  const screen = (width: number, height: number) => {
    Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    (window as unknown as { happyDOM: { setViewport(v: object): void } }).happyDOM.setViewport({
      width,
      height,
    });
  };
  afterEach(() => {
    mounted?.unmount();
    screen(1024, 768);
    Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: 0 });
    vi.unstubAllGlobals();
  });

  // A paragraph of «nobody is listening» in the docked bar took two fifths of a screen 390 px high.
  // On an ordinary phone held upright, short or not, it stays in the bar.
  it.each([
    [375, 667, true],
    [390, 640, true],
    [844, 390, false],
  ])('at %i by %i keeps the word on who listens in the bar: %s', (width, height, docked) => {
    setLanguage('es');
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    screen(width, height);
    const onward: ItemView = {
      ...review,
      transitions: [
        { to: 'fixed', by: 'human-ui', reasonRequired: false, turn: 'agent' },
        ...review.transitions.slice(1),
      ],
    };
    // A short screen for the rest of the page is another judgement, and true on all three.
    mounted = mount(
      <AppTestProvider value={app(true, [], undefined, height <= 700)}>
        <ItemSheet
          item={onward}
          full={false}
          nav={{ prev: false, next: true }}
          onNav={() => undefined}
          onFull={() => undefined}
          onClose={() => undefined}
        />
      </AppTestProvider>,
    );
    const said = [...document.querySelectorAll('[data-unheard]')];
    expect(said).toHaveLength(1);
    expect(!!said[0]?.closest('.p-dock')).toBe(docked);
  });
});

describe('reviewing an item on the phone', () => {
  // P4-R3-5: «Nadie está escuchando» showed under the person's own chore, whose only move closes it.
  // P7-R2-9: and under every review, though Aprobar closed it and only Devolver, in its own sheet,
  // hands it to an agent; and while the agent plainly worked.
  it('says nobody is listening in the dock only when Aprobar lands on an agent', () => {
    setLanguage('es');
    const dock = (html: string) => html.slice(html.indexOf('class="p-dock"'));
    expect(dock(render())).not.toContain('data-unheard');
    const onward: ItemView = {
      ...review,
      transitions: [
        { to: 'fixed', by: 'human-ui', reasonRequired: false, turn: 'agent' },
        ...review.transitions.slice(1),
      ],
    };
    // An agent with no signal: the alarm. One connected but idle in its chat is calm (P5-F12), as
    // is none connected at all.
    const idle = { name: 'Mender', harness: null, holding: [], lastSeen: ago(0.5), live: true };
    const connected = [{ ...idle, waiting: false, listening: true, status: 'connected' }];
    expect(dock(render(onward, true, connected))).toContain('data-unheard="calm"');
    expect(dock(render(onward, true, connected))).toContain(
      'Mender está conectado; lo verá cuando vuelva a esperar.',
    );
    const listening = [{ ...idle, live: false, waiting: false, status: 'silent' }];
    expect(dock(render(onward, true, listening))).toContain('data-unheard=""');
    expect(dock(render(onward, true, listening))).toContain('<b>Nadie está escuchando.</b>');
    expect(dock(render(onward))).toContain('data-unheard="calm"');
    expect(dock(render(onward))).toContain('Ningún agente conectado');
    const closing = review.transitions.filter(({ turn }) => turn !== 'agent');
    expect(render({ ...review, transitions: closing })).not.toContain('data-unheard');
    const busy = { name: 'Mender', harness: null, holding: ['ERR-300'], lastSeen: ago(10) };
    const working = dock(render(onward, true, [{ ...busy, live: true, waiting: false }]));
    expect(working).toContain('Mender está trabajando; lo verá cuando vuelva a esperar.');
    expect(working).not.toContain('Nadie está escuchando');
  });

  // It goes back to where it came from. Opened from Triage, the page went back to the item's board
  // (P7-R3-2): it says Triage, where closing it goes.
  it.each<[App['route'], string]>([
    [{ view: 'toca', item: 'ERR-214' }, 'Te toca'],
    [{ view: 'triage', item: 'ERR-214' }, 'Revisar uno por uno'],
  ])('goes back to %o, saying %s (P7-R3-2)', (route, back) => {
    setLanguage('es');
    const html = render(review, true, [], route);
    expect(html).toMatch(new RegExp(`class="p-back"[^>]*>.*${back}</button>`));
  });

  it('shows the rounds of the step as one segment, newest first, and Comparar', () => {
    setLanguage('es');
    const html = render();
    const seg = html.slice(html.indexOf('class="p-rseg"'));
    const labels = [
      ...seg.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/g),
    ]
      .slice(0, 3)
      .map((m) => [m[1], m[2]?.replace(/<[^>]+>/g, '|')]);
    expect(labels).toEqual([
      ['true', 'Ronda 2|tu veredicto|'],
      ['false', 'Ronda 1|devuelta|'],
      ['false', 'Comparar|1 → 2|'],
    ]);
  });

  it('puts what was delivered first: its note, its evidence, what you asked the round before', () => {
    setLanguage('es');
    const html = render();
    const at = (s: string) => html.indexOf(s);
    expect(html).toContain('Lo que se entregó');
    expect(html).toContain('Ya cruzan.');
    expect(html).not.toContain('Lo probé.');
    // The one count the desk gives: this round's files, then all of them.
    expect(html).toContain('2 archivos en esta ronda · 3 en total');
    expect(html).toContain('puente.png');
    expect(html).toContain('wolf.ts');
    // The round before's picture is no card of this round: it waits in the fold of everything else.
    expect(html.indexOf('antes.png')).toBeGreaterThan(html.indexOf('ev-earlier'));
    expect(html).toContain('Lo que pediste en la ronda 1');
    expect(html).toContain('El último se queda.');
    // What you asked the round before stands first, under what was asked; then the delivery.
    expect(at('El último se queda.')).toBeLessThan(at('Ya cruzan.'));
    expect(at('Ya cruzan.')).toBeLessThan(at('puente.png'));
    // Who, type, board and the rest fold under Datos, after the delivery.
    expect(html.lastIndexOf('>Datos<')).toBeGreaterThan(at('puente.png'));
    expect(html).toMatch(/class="p-more"[^>]*aria-expanded="false"/);
    // H3: the picture comes first, the code file after it, both as cards in the open.
    expect(at('wolf.ts')).toBeGreaterThan(at('puente.png'));
    expect(html).not.toContain('<details class="tech"');
  });

  // Field study 6 (u5): on a code board the diff is what is reviewed, and a phone hid it under a
  // closed «Detalles técnicos». Every part of the round is a card now, the diff, the logs and the
  // files in the open; only the branch and the fields it handed in are folded, as «Rama e integración».
  it('draws every part of the round as a card, the diff and the logs in the open', () => {
    setLanguage('es');
    const withDiff: ItemView = {
      ...review,
      evidence: [
        ...review.evidence,
        { ...shot(4, 'cambio.diff', 50), kind: 'diff' as const },
        { ...shot(5, 'pruebas.log', 40), kind: 'log' as const },
      ],
    };
    const html = render(withDiff);
    const at = (s: string) => html.indexOf(s);
    expect(at('cambio.diff')).toBeGreaterThan(-1);
    expect(at('pruebas.log')).toBeGreaterThan(-1);
    expect(at('wolf.ts')).toBeGreaterThan(-1);
    // Nothing of the delivery is folded away: one card for each part, no fold of technical details.
    expect(html).not.toContain('<details class="tech"');
    expect(html.match(/class="iv2-part p-card"/g)?.length).toBeGreaterThanOrEqual(2);
  });

  // rc16 (D-f4f333): a test run that waited folded made a person who reads «not provided» elsewhere
  // take it for missing. Nothing of the round is folded now, so nothing says it is attached «under»
  // anything: the log is there, with its own card.
  it('shows an attached log in its own card and says nothing of a fold', () => {
    setLanguage('es');
    const withLog: ItemView = {
      ...review,
      evidence: [...review.evidence, { ...shot(5, 'pruebas.log', 40), kind: 'log' as const }],
    };
    const html = render(withLog);
    expect(html).toContain('pruebas.log');
    expect(html).not.toContain('Adjuntado, en Detalles técnicos');
    setLanguage('en');
    expect(render(withLog)).not.toContain('Attached, under Technical details');
  });

  // Field study 3: the handoff note was one long paragraph in the big serif, with the evidence
  // far under it. It leads with its first sentence; the rest waits behind «ver más».
  it('sets a long handoff note as a conclusion with the rest folded', () => {
    setLanguage('es');
    const long = [
      'Ya cruzan: el lobo toma el puente de cuerda.',
      'Cambié el pathfinding para que acepte aristas con peso.',
      'Revisé los cuatro mapas viejos y ninguno se rompe con el cambio de pesos.',
      'Dejé el commit 2fda019 en la rama de trabajo con las pruebas que corrí a mano.',
      'Queda pendiente medir el costo en el mapa grande, que no pude probar en esta máquina.',
    ].join(' ');
    const last = review.events.length - 1;
    const note: ItemView = {
      ...review,
      events: review.events.map((e, i) =>
        i === last ? { ...e, data: { ...e.data, reason: long } } : e,
      ),
    };
    const html = render(note);
    expect(html).toContain('Ya cruzan: el lobo toma el puente de cuerda.');
    expect(html).not.toContain('Queda pendiente medir');
    expect(html).toContain('ver más');
  });

  it('docks Devolver and Aprobar at the bottom, without Descartar', () => {
    setLanguage('es');
    const html = render();
    const dock = html.slice(html.indexOf('class="p-dock"'));
    expect(dock).toContain('>Devolver…</button>');
    // (the redesigned page words it inside a span, which animates its question)
    expect(dock).toMatch(/>(<span[^>]*>)?Aprobar(<\/span>)?<\/button>/);
    // What Aprobar does is said just above the dock, in the page: kept in the sticky bar it took
    // three of its lines (a quarter of the screen).
    expect(html.slice(0, html.indexOf('class="p-dock"'))).toContain('class="p-says">Aprobar <b>→ ');
    expect(dock).not.toContain('Aprobar <b>→ ');
    expect(html).not.toContain('Descartar');
    expect(html).not.toContain('cerrar como');
  });

  // The camera that takes the photos is the phone's: they could only be attached from the computer.
  it('attaches from the camera or from a file', () => {
    setLanguage('es');
    const inputs = render().match(/<input[^>]*type="file"[^>]*>/g) ?? [];
    expect(inputs.filter((input) => input.includes('capture="environment"'))).toHaveLength(1);
    expect(inputs.filter((input) => input.includes('multiple'))).toHaveLength(1);
  });

  // A review you no longer expect yourself to close could only be marked from the computer.
  it('offers, at the page’s end, to mark that it waits on someone else', () => {
    setLanguage('es');
    const html = render();
    const end = html.slice(html.indexOf('class="p-last"'), html.indexOf('class="p-dock"'));
    expect(end).toContain('data-wait-on');
  });

  it('says beside Aprobar how many attachments are still unopened, without holding the move', () => {
    setLanguage('es');
    const dock = render().slice(render().indexOf('class="p-dock"'));
    // Said once, in the bar's words: its short line, and the same count whole for a screen reader.
    expect(dock).toContain('<span class="iv2-b-text">2 de 2 sin ver</span>');
    expect(dock).toContain('2 de 2 archivos sin ver');
    expect(dock).not.toContain('Sin abrir');
    expect(dock).toMatch(/<button[^>]*class="btn primary( [^"]*)?"(?![^>]*disabled)/);
  });

  it('counts the same content once in that line, whatever the number of rows that hold it', () => {
    setLanguage('es');
    const [first, second, third] = review.evidence;
    const twin: ItemView = {
      ...review,
      evidence: [
        first as NonNullable<typeof first>,
        second as NonNullable<typeof second>,
        { ...(third as NonNullable<typeof third>), sha256: 'same' },
        { ...shot(9, 'wolf-copia.ts', 80), sha256: 'same' },
      ],
    };
    const dock = render(twin).slice(render(twin).indexOf('class="p-dock"'));
    expect(dock).toContain('<span class="iv2-b-text">2 de 2 sin ver</span>');
  });

  it('reads an item on an agent turn without a dock or a move', () => {
    setLanguage('es');
    const html = render({
      ...review,
      state: 'fixing',
      turn: 'agent',
      lease: { holder: 'Mender', expiresAt: inMinutes(30) } as ItemView['lease'],
      transitions: [
        { to: 'wont_fix', by: 'human-ui', reasonRequired: true, turn: 'none', closes: 'discarded' },
      ],
    });
    expect(html).not.toContain('p-dock');
    expect(html).not.toContain('cerrar como');
    expect(html).toContain('class="p-ihead"');
    expect(html).toContain('class="receipt"');
  });

  it('offers only Retomar and Reasignar on a stuck item', () => {
    setLanguage('es');
    const html = render({
      ...review,
      state: 'fixing',
      turn: 'agent',
      lease: null,
      expiredLease: { holder: 'Mender', expiresAt: ago(40) } as ItemView['lease'] & object,
      transitions: [
        { to: 'wont_fix', by: 'human-ui', reasonRequired: true, turn: 'none', closes: 'discarded' },
      ],
    });
    expect(html).toContain('>Retomar<');
    expect(html).toContain('>Reasignar…<');
    expect(html).not.toContain('cerrar como');
    expect(html).toContain('class="p-ihead"');
    expect(html).not.toContain('p-dock');
  });

  // P7-R3-1: the phone too said it waited for an agent, while the only one had set it aside.
  it('says which agent set it aside for later, and offers Retomar', () => {
    setLanguage('es');
    const html = render({
      ...review,
      state: 'fixing',
      turn: 'agent',
      lease: null,
      setAside: { by: 'claude-haiku', at: ago(10) },
      transitions: [
        { to: 'wont_fix', by: 'human-ui', reasonRequired: true, turn: 'none', closes: 'discarded' },
      ],
    });
    expect(html).toContain('<b>claude-haiku</b> lo dejó para más adelante.');
    expect(html).not.toContain('Espera a un agente');
    expect(html).not.toContain('data-unheard');
    expect(html).toMatch(/<button[^>]*data-resume=""[^>]*>Retomar<\/button>/);
    expect(html).not.toContain('cerrar como');
  });

  it('folds what was asked under one line of its prose, never its raw Markdown (DR2-22)', () => {
    setLanguage('es');
    // Its first round: what was asked is folded (a second one opens it, for what you asked before).
    const handed = review.events.findIndex(({ data }) => data.to === review.state);
    const html = render({
      ...review,
      events: review.events.slice(0, handed + 1),
      fields: {
        ...review.fields,
        description: '## Problema\nLos **lobos** se quedan.\n\n| A | B |\n|---|---|',
      },
    });
    const fold = html.slice(html.indexOf('Lo que se pidió'));
    const summary = /class="s">([^<]*)</.exec(fold)?.[1];
    expect(summary).toBe('Los lobos se quedan.');
  });

  it('draws a long field a step handed off as Markdown, a short one as it is (IDEA2-2)', () => {
    const html = renderToStaticMarkup(
      <HandedList
        fields={[
          {
            ref: 'fbrief',
            name: 'Brief',
            value: '## Problema\n\n| A | B |\n|---|---|\n| 1 | 2 |',
            long: true,
          },
          { ref: 'fsha', name: 'Commit', value: 'abc123', long: false },
        ]}
      />,
    );
    expect(html).toContain('<h2>Problema</h2>');
    expect(html).toContain('<table');
    expect(html).not.toContain('## Problema');
    expect(html).not.toContain('|---|');
    expect(html).toContain('<dd>abc123</dd>');
  });

  // Pros («+ ») and cons («- ») drew as the same «•» bullets on the phone, where the desk shows a
  // green + and a red − (P7-R2-5).
  it('draws the options a step handed off with their gains and costs apart', () => {
    const html = renderToStaticMarkup(
      <HandedList
        fields={[
          {
            ref: 'options',
            name: 'Opciones',
            value:
              '### A · SQLite local (recomendada)\nTodo queda en el dispositivo.\n+ funciona sin red\n- sin sincronizar\n\n### B · Backend\n+ sincroniza\n- cuesta dinero',
            long: true,
            options: true,
          },
        ]}
      />,
    );
    const gains = html.slice(html.indexOf('class="op-gains"'));
    expect(gains).toMatch(/^class="op-gains"[^>]*><li>funciona sin red<\/li><\/ul>/);
    expect(html).toMatch(/class="op-costs"[^>]*><li>sin sincronizar<\/li><\/ul>/);
    expect(html).toContain('<b>SQLite local</b>');
    expect(html).toContain('<p class="op-summary">Todo queda en el dispositivo.</p>');
    expect(html).not.toContain('<li>+ ');
  });

  // A Decisión at Diseñar offered only Devolver and «Aprobar → Planificar» on the phone; the desk's
  // «Mover a Hecho» was missing, so it could not be closed from the phone (P7-R2-3).
  it('offers the other moves in the dock, as the desk does; discarding stays on the desk', () => {
    setLanguage('es');
    const html = render({
      ...review,
      transitions: [
        ...review.transitions,
        { to: 'reported', by: 'human-ui', reasonRequired: false, turn: 'agent' },
      ],
    });
    const dock = html.slice(html.indexOf('class="p-dock"'));
    expect(dock).toMatch(
      /class="p-ways"><button[^>]*data-move="reported"[^>]*>Mover a [^<]+<\/button>/,
    );
    expect(dock).not.toContain('data-move="wont_fix"');
  });
});

// The files of a Width Lens run are the Responsive card's, so an item that has only the card is never
// told it has no files, nor shows a dash for their count (the card holds them).
describe('an item whose only files are the Responsive card’s', () => {
  const summary = {
    format: 1 as const,
    version: '0.1.1',
    url: 'http://localhost:5173/',
    measuredAt: '2026-12-21T10:00:00.000Z',
    exitCode: 0 as const,
    widths: [{ width: 390, height: 1800, shot: '390.png', truncated: false, overflow: 0 }],
    faults: [],
    omitted: 0,
    faultWidths: [],
    failOn: [],
    truncated: false,
    partial: false,
  };
  const card = (current: boolean) =>
    ({
      ...review,
      evidence: [],
      responsive: {
        reading: { kind: 'ok', summary },
        at: ago(20),
        by: 'Mender',
        mode: null,
        current,
        olderThanRound: false,
        report: shot(9, 'width-lens-report.json', 20),
        shots: [{ width: 390, evidence: shot(10, 'width-lens-390.png', 20) }],
        page: 'https://widthlens.lartweib.com/cli/',
      },
    }) as unknown as ItemView;

  it.each([true, false])(
    'says the files are in the card, on the phone, and not that there are none (phone %s)',
    (phone) => {
      const html = render(card(true), phone);
      expect(html).not.toContain('No files in this round.');
      expect(html).not.toContain('No evidence yet.');
      expect(html).toContain('The files of this round are in the Responsive card.');
    },
  );

  it('says it in Spanish, and has no dash for the count of files', () => {
    setLanguage('es');
    const html = render(card(true), false);
    expect(html).toContain('Los archivos de esta ronda están en la tarjeta Responsive.');
    expect(html).not.toContain('Sin archivos en esta ronda.');
    expect(html).not.toMatch(/<span>—<\/span>/);
  });

  it('still says there are none when the card is of a round before', () => {
    expect(render(card(false), true)).toContain('No files in this round.');
  });
});
