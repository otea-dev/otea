// @vitest-environment happy-dom
// «Enviar comentario» as the person uses it: the button, the window and what leaves. happy-dom draws
// nothing, so the canvas is a stand-in that notes what was painted and encodes a mark of its own.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage, t } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, typeInto } from '../test-dom.tsx';
import { refreshReports, resetReports } from './flow.ts';
import { ReportEntry } from './ReportEntry.tsx';
import { ReportHost } from './ReportHost.tsx';

type Server = {
  invited: boolean;
  // What the next sends answer, in turn.
  answers: unknown[];
  draft: unknown;
  saved: unknown[];
  sends: string[];
  // «Mis reportes» as the server answers it.
  mine: unknown;
};

let server: Server;
let page: Mounted | undefined;
// What was on the page when the desktop app was asked for its picture.
let dialogsAtCapture: number[];
let fills: [string, number, number, number, number][];
let keys: number;
// Each encoding: what its canvas was drawn from, and whether it had black painted on it.
let made: { from: unknown; black: boolean }[];
let madeBy: WeakMap<Blob, number>;
// Who the server says this computer is invited as.
let invitedAs: string;
// Where it says this page is open.
let sentFrom: string;
let platform: string | undefined;

const DATA = {
  version: '1.2.3',
  system: 'Windows 11',
  window: 'app 1440x900',
  page: 'board',
  errors: ['server TypeError at a.js'],
};

const later = async () => {
  await new Promise((done) => setTimeout(done, 40));
  await settle();
};

function stub() {
  const json = (value: unknown) =>
    new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(input), 'http://127.0.0.1').pathname;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    if (path === '/api/reports')
      return json(
        server.invited
          ? { available: true, invited: true, name: invitedAs, from: sentFrom, platform }
          : { available: true, invited: false },
      );
    if (path === '/api/report-data') return json(DATA);
    if (path === '/api/reports/mine') return json(server.mine);
    if (path === '/api/reports/draft/discard') {
      if ((server.draft as { key?: string } | null)?.key === body.key) server.draft = null;
      return json({ draft: null });
    }
    if (path === '/api/reports/draft') {
      if ((init.method ?? 'GET') === 'GET') return json({ draft: server.draft });
      server.saved.push(body);
      server.draft = { ...body, key: `key-${++keys}` };
      return json({ draft: server.draft });
    }
    if (path === '/api/reports/send') {
      server.sends.push(body.key);
      const answer = (await server.answers.shift()) as { outcome: string };
      if (answer.outcome === 'sent') server.draft = null;
      return json(answer);
    }
    return json({});
  });
}

beforeEach(() => {
  setLanguage('es');
  resetReports();
  server = {
    invited: true,
    answers: [],
    draft: null,
    saved: [],
    sends: [],
    mine: { outcome: 'off' },
  };
  dialogsAtCapture = [];
  fills = [];
  keys = 0;
  made = [];
  madeBy = new WeakMap();
  invitedAs = 'Ana';
  sentFrom = 'app';
  platform = 'windows';
  stub();
  vi.stubGlobal('oteaDesktopCapture', {
    window: async () => {
      dialogsAtCapture.push(document.querySelectorAll('[role="dialog"]').length);
      return new Uint8Array([1, 2, 3]);
    },
  });
  vi.stubGlobal('createImageBitmap', async (from: Blob) => ({
    width: 800,
    height: 600,
    from,
    close() {},
  }));
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 800;
      naturalHeight = 600;
      onload: (() => void) | null = null;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 800, 600),
  );
  const inks = new WeakMap<HTMLCanvasElement, { from: unknown; black: boolean }>();
  const inkOf = (canvas: HTMLCanvasElement) => {
    const ink = inks.get(canvas) ?? { from: undefined, black: false };
    inks.set(canvas, ink);
    return ink;
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    const ink = inkOf(this);
    const context: Record<string, unknown> = {
      drawImage: (bitmap: { from?: unknown }) => {
        ink.from = bitmap.from;
      },
      fillRect(x: number, y: number, w: number, h: number) {
        ink.black ||= context.fillStyle === '#000' || context.fillStyle === '#000000';
        fills.push([String(context.fillStyle), x, y, w, h]);
      },
    };
    for (const name of ['strokeRect', 'beginPath', 'arc', 'fill', 'stroke', 'fillText'])
      context[name] = () => {};
    return context as never;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done,
    type = 'image/png',
  ) {
    const blob = new Blob([`drawn ${made.length}`], { type });
    madeBy.set(blob, made.length);
    made.push({ ...inkOf(this) });
    done(blob);
  });
});

afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const app = (version = 1) => (
  <AppTestProvider value={testApp({ version, route: { view: 'board', board: 'bugs' } })}>
    <ReportEntry />
    <ReportHost />
  </AppTestProvider>
);

const open = async () => {
  page = mount(app());
  await later();
};
const entry = () => document.querySelector<HTMLButtonElement>('.rep-btn');
const dialog = () => document.querySelector<HTMLElement>('.rep-dialog:not([data-leaving])');
const button = async (name: string) => {
  await press(buttonNamed(document.body, name));
  await later();
};
const pressEntry = async () => {
  await press(entry());
  await later();
};
const writeStep = async (text: string) => {
  await pressEntry();
  await button(t('report.next'));
  await typeInto(dialog()?.querySelector('textarea'), text);
  await later();
};
const chooseKind = async (kind: string) => {
  const select = dialog()?.querySelector('select') as HTMLSelectElement;
  await act(async () => {
    select.value = kind;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await later();
};

describe('sending a comment', () => {
  it('has a button only while the computer is invited, and loses it without a reload', async () => {
    server.invited = false;
    await open();
    expect(entry()).toBeNull();

    server.invited = true;
    await act(async () => page?.render(app(2)));
    await later();
    expect(entry()?.textContent).toBe(t('report.send'));

    server.invited = false;
    await act(async () => page?.render(app(3)));
    await later();
    expect(entry()).toBeNull();
  });

  it('takes the picture of the page before anything of its own is in it', async () => {
    await open();
    await pressEntry();

    expect(dialogsAtCapture).toEqual([0]);
    expect(dialog()?.querySelector('img')?.getAttribute('src')).toMatch(/^data:image/);
  });

  it('attaches the internal data to an error alone, exactly as it lists it', async () => {
    server.answers = [
      { outcome: 'sent', number: 12 },
      { outcome: 'sent', number: 13 },
    ];
    await open();
    await writeStep('No abre');
    // The same facts, in words for the person; what is sent keeps its form (below).
    const listed = dialog()?.querySelector('.rep-data')?.textContent ?? '';
    for (const line of [
      DATA.version,
      DATA.system,
      'app de escritorio, 1440 × 900',
      '«Tablero»',
      DATA.errors[0] as string,
    ])
      expect(listed).toContain(line);
    await button(t('report.submit'));
    expect(server.saved.at(-1)).toMatchObject({ kind: 'bug', text: 'No abre', data: DATA });
    expect(dialog()?.textContent).toContain(t('report.sent', { n: 12 }));

    await button(t('common.close'));
    await writeStep('Una idea');
    await chooseKind('suggestion');
    expect(dialog()?.querySelector('.rep-data')).toBeNull();
    await button(t('report.submit'));
    expect(server.saved.at(-1)).not.toHaveProperty('data');
  });

  it('says where any kind is sent from, shows it, and a kept one keeps its own', async () => {
    sentFrom = 'phone';
    server.answers = [
      { outcome: 'sent', number: 12 },
      { outcome: 'sent', number: 13 },
    ];
    await open();
    await writeStep('Una idea');
    await chooseKind('comment');
    expect(dialog()?.textContent).toContain(t('report.from', { from: 'teléfono, Windows' }));
    await button(t('report.submit'));
    expect(server.saved.at(-1)).toEqual(
      expect.objectContaining({ kind: 'comment', from: 'phone' }),
    );
    await button(t('common.close'));

    // Written on the computer and sent from the phone: the same bytes, under the same key.
    server.draft = { kind: 'comment', text: 'Del equipo', from: 'app', key: 'key-kept' };
    await pressEntry();
    await button(t('report.kept.resume'));
    expect(dialog()?.textContent).toContain(t('report.from', { from: 'app de escritorio' }));
    await button(t('report.submit'));
    expect(server.sends.at(-1)).toBe('key-kept');
  });

  it('asks for the system only where Otea cannot tell it, and sends what was chosen', async () => {
    server.answers = [{ outcome: 'sent', number: 12 }];
    sentFrom = 'phone';
    platform = undefined;
    await open();
    await writeStep('Una idea');
    const select = dialog()?.querySelectorAll('select')[1] as HTMLSelectElement;
    await act(async () => {
      select.value = 'ios';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(dialog()?.textContent).toContain('teléfono, iPhone o iPad');
    await button(t('report.submit'));
    expect(server.saved.at(-1)).toMatchObject({ from: 'phone', platform: 'ios' });

    await button(t('common.close'));
    platform = 'android';
    await refreshReports();
    await writeStep('Otra');
    await chooseKind('question');
    expect(dialog()?.querySelector('textarea')?.placeholder).toBe(t('report.text.question'));
    expect(dialog()?.querySelectorAll('select')).toHaveLength(1);
  });

  it('keeps everything when it is not sent, and tries again under the same key', async () => {
    server.answers = [{ outcome: 'offline' }, { outcome: 'sent', number: 12 }];
    await open();
    await writeStep('No abre');
    await button(t('report.submit'));

    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain(
      t('report.fail.offline'),
    );
    expect(dialog()?.querySelector('textarea')?.value).toBe('No abre');
    expect(dialog()?.querySelector('.rep-sending img')).not.toBeNull();

    await button(t('report.submit'));
    expect(server.sends).toEqual(['key-1', 'key-1']);
    expect(server.saved).toHaveLength(1);
    expect(dialog()?.textContent).toContain(t('report.sent', { n: 12 }));
  });

  it('keeps what was written when the window closes, and offers it back', async () => {
    await open();
    await writeStep('A medias');
    await press(dialog()?.querySelector('.rep-x'));
    await later();
    expect(server.saved.at(-1)).toMatchObject({ text: 'A medias' });
    expect(dialog()).toBeNull();

    await pressEntry();
    expect(dialog()?.textContent).toContain(t('report.kept.title'));
    await button(t('report.kept.resume'));
    expect(dialog()?.querySelector('textarea')?.value).toBe('A medias');

    await press(dialog()?.querySelector('.rep-x'));
    await later();
    await pressEntry();
    await button(t('report.kept.discard'));
    expect(server.draft).toBeNull();
    await button(t('report.next'));
    expect(dialog()?.querySelector('textarea')?.value).toBe('');
  });

  it('paints a covered part into what leaves, never the captured bytes', async () => {
    server.answers = [{ outcome: 'sent', number: 12 }];
    await open();
    await pressEntry();
    await button(t('report.markCover'));
    await press(document.querySelector('.zm-cover'));
    fills = [];
    await press(document.querySelector('.zm-tools .btn:not(.zm-mark)'));
    await later();
    await press(document.querySelector('.zm-done'));
    await later();
    await button(t('report.next'));
    await typeInto(dialog()?.querySelector('textarea'), 'Con algo tapado');
    await button(t('report.submit'));

    // Black, over part of the picture, before it was encoded.
    expect(fills.some(([ink, , , w, h]) => ink === '#000' && w > 0 && w < 800 && h < 600)).toBe(
      true,
    );
    const sent = server.saved.at(-1) as { pictures: { data: string }[] };
    // What left was drawn from an encoding that had the cover on it, not from the capture.
    expect(sent.pictures).toHaveLength(1);
    const left = made[Number(atob(sent.pictures[0]?.data ?? '').split(' ')[1])];
    expect(made[madeBy.get(left?.from as Blob) ?? -1]?.black).toBe(true);
    expect(JSON.stringify(sent)).not.toContain(btoa(String.fromCharCode(1, 2, 3)));
    expect(sent).not.toHaveProperty('covers');
  });

  it('locks what is being sent until there is an answer', async () => {
    let answer: (value: unknown) => void = () => {};
    server.answers = [new Promise((done) => (answer = done))];
    await open();
    await writeStep('No abre');
    await button(t('report.submit'));

    const field = <T extends Element>(selector: string) => dialog()?.querySelector<T>(selector);
    expect(field<HTMLTextAreaElement>('textarea')?.readOnly).toBe(true);
    expect(field<HTMLSelectElement>('select')?.disabled).toBe(true);
    expect(field<HTMLInputElement>('.rep-check input')?.disabled).toBe(true);
    expect((buttonNamed(document.body, t('report.back')) as HTMLButtonElement).disabled).toBe(true);

    answer({ outcome: 'offline' });
    await later();
    expect(field<HTMLTextAreaElement>('textarea')?.readOnly).toBe(false);
    expect(field<HTMLSelectElement>('select')?.disabled).toBe(false);
  });

  it('says it may have arrived when a send of unknown end is then told the draft changed', async () => {
    server.answers = [{ outcome: 'service' }, { outcome: 'changed' }];
    await open();
    await writeStep('No abre');
    await button(t('report.submit'));
    await button(t('report.submit'));
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain(
      t('report.fail.unknown'),
    );
  });

  it("forgets what one person wrote and listed when the computer's invitation is another's", async () => {
    server.mine = {
      outcome: 'ok',
      at: 0,
      reports: [{ number: 1, title: 'De Ana', state: 'received' }],
    };
    await open();
    await writeStep('Secreto de Ana');
    await press(dialog()?.querySelector('.rep-x'));
    await later();

    invitedAs = 'Bruno';
    server.draft = null;
    server.mine = { outcome: 'ok', at: 0, reports: [] };
    await act(async () => page?.render(app(2)));
    await later();
    await pressEntry();
    expect(dialog()?.textContent).not.toContain(t('report.kept.title'));
    expect(dialog()?.textContent).not.toContain(t('report.mine'));
    await button(t('report.next'));
    expect(dialog()?.querySelector('textarea')?.value).toBe('');
  });

  it("leaves another device's newer draft when this one is discarded", async () => {
    await open();
    await writeStep('De este');
    await press(dialog()?.querySelector('.rep-x'));
    await later();
    const newer = { kind: 'bug', text: 'Del otro', key: 'key-other' };
    server.draft = newer;

    await pressEntry();
    await button(t('report.kept.discard'));
    expect(server.draft).toEqual(newer);
  });

  it('shows «Mis reportes» only when there are some, with each one as it stands', async () => {
    server.mine = { outcome: 'ok', reports: [], at: 0 };
    await open();
    await pressEntry();
    expect(dialog()?.textContent).not.toContain(t('report.mine'));
    await press(dialog()?.querySelector('.rep-x'));
    await later();

    const report = (number: number, state: string, version?: string) => ({
      number,
      title: `Falla ${number}`,
      state,
      version,
    });
    server.mine = {
      outcome: 'ok',
      at: 0,
      reports: [
        report(5, 'received'),
        report(4, 'in_progress'),
        report(6, 'in_progress', '0.38.0'),
        report(3, 'done', '0.37.0'),
        report(2, 'done'),
        { ...report(1, 'not_planned'), reply: 'Va contra otra parte.' },
      ],
    };
    await pressEntry();
    await button(t('report.mine'));
    expect([...(dialog()?.querySelectorAll('li') ?? [])].map((li) => li.textContent)).toEqual([
      'Falla 5Recibido',
      'Falla 4En curso',
      'Falla 6En curso, para la 0.38.0',
      'Falla 3Listo en 0.37.0',
      'Falla 2Listo',
      'Falla 1No se haráVa contra otra parte.',
    ]);
    expect(dialog()?.querySelector('.rep-stale')).toBeNull();
    await button(t('report.back'));
    expect(dialog()?.textContent).toContain(t('report.without'));
  });

  it('says what could not be read now as what was last known, with when', async () => {
    server.mine = {
      outcome: 'offline',
      at: new Date(2026, 11, 20, 14, 32).getTime(),
      reports: [{ number: 1, title: 'Falla', state: 'received' }],
    };
    await open();
    await pressEntry();
    await button(t('report.mine'));
    const said = dialog()?.querySelector('.rep-stale')?.textContent ?? '';
    expect(said).toContain('Sin conexión');
    expect(said).toContain('20 de diciembre');
  });
});
