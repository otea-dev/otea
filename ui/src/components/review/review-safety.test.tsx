// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type HandInItem,
  NO_MARK,
  progressOf,
  type Verdict,
} from '../../../../src/core/hand-in.ts';
import { expectHandIn, type HandInView, moveItem } from '../../api.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { DeskReader } from '../evidence/DeskReader.tsx';
import type { ReaderDecide, ReaderNote } from '../evidence/EvidenceViewer.tsx';

// What the review must never do: approve without a deliberate second press, forget a refusal, call
// a file seen that was not drawn, or show its own marks over the server's.

const file = (id: number, filename: string): Evidence => ({
  id,
  itemId: 'CAM-4',
  role: 'single',
  module: null,
  kind: 'log',
  filename,
  contentType: 'text/plain',
  size: 10,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: '2026-12-01T00:00:00Z',
  actor: { kind: 'agent', name: 'kit' },
  channel: 'cli',
});
// Each test has its own files: what a viewer read is kept by its address for the page.
let base = 100;
let files: Evidence[] = [];

let round = 2;
// Which hand-off the server reads: its step and event.
let handoff = 'sconcept:5';
// Whether the server can be asked about the hand-in.
let reachable = true;
// Whether any round was handed in yet.
let handed = true;
let verdicts = new Map<number, Verdict>();
// Files that came back as they were.
let kept = new Set<number>();
const hand = (): HandInView => {
  const items = files.map((f): HandInItem => {
    const verdict = verdicts.get(f.id) ?? null;
    return {
      evidence: f.id,
      filename: f.filename,
      kind: f.kind,
      module: null,
      role: 'single',
      sha256: f.sha256,
      size: f.size,
      change: kept.has(f.id) ? ('same' as const) : ('changed' as const),
      changed: !kept.has(f.id),
      how: 'name',
      delta: { bytes: 0 },
      mark: verdict ? { seen: true, seenAt: 'x', verdict } : NO_MARK,
      facts: {} as HandInItem['facts'],
    };
  });
  return {
    item: 'CAM-4',
    handoff,
    round,
    earlier: 1,
    rounds: [1, round],
    items,
    progress: progressOf(items),
    ...(handed ? {} : { round: 1, rounds: [], items: [], progress: progressOf([]) }),
  };
};

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });

type Post = { url: string; body: Record<string, unknown>; key: string | null };
let posts: Post[];
let onMark: (post: Post) => Response | Promise<Response>;
let onSendBack: (post: Post) => Response | Promise<Response>;
// How a file's content comes: at once, unless a test holds it back.
let content: () => Promise<Response>;

let page: Mounted | undefined;
let now: number;

beforeEach(() => {
  setLanguage('es');
  base += 10;
  files = [1, 2, 3].map((n) => file(base + n, `f${base + n}.log`));
  round = 2;
  handed = true;
  handoff = 'sconcept:5';
  reachable = true;
  verdicts = new Map();
  posts = [];
  // The server keeps what it is told and answers with it.
  onMark = (post) => {
    const { evidence, verdict } = post.body as { evidence: number; verdict?: Verdict | null };
    if (verdict) verdicts.set(evidence, verdict);
    else if (verdict === null) verdicts.delete(evidence);
    return json(hand());
  };
  onSendBack = () => json({ item: { state: 'x' } });
  content = async () => new Response('una línea\n');
  now = Date.UTC(2026, 11, 21, 12);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if ((init.method ?? 'GET').toUpperCase() === 'POST') {
      const post = {
        url,
        body: JSON.parse(String(init.body)) as Record<string, unknown>,
        key: new Headers(init.headers).get('idempotency-key'),
      };
      posts.push(post);
      if (url.endsWith('/review-marks')) return onMark(post);
      if (url.endsWith('/send-back')) return onSendBack(post);
      return json({});
    }
    if (url.includes('/hand-in')) {
      if (!reachable) throw new TypeError('network');
      return json(hand());
    }
    if (url.includes('/diagram-layout')) return json({ positions: {} });
    if (url.includes('/diagram?')) return json({ changes: [] });
    return content();
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
  setLanguage('en');
});

const later = (ms: number) => {
  now += ms;
  vi.setSystemTime(now);
};
const rest = async (ms = 700) => {
  await act(async () => {
    await new Promise((done) => setTimeout(done, ms));
  });
  await settle();
};

let confirms = 0;
let closed = 0;
beforeEach(() => {
  confirms = 0;
  closed = 0;
});

const decide = (approve: Partial<NonNullable<ReaderDecide['approve']>> = {}): ReaderDecide => ({
  approve: { label: 'Aprobar', confirm: () => confirms++, ...approve },
  back: { label: 'Devolver', direct: true, onClick: () => undefined },
});

async function open(
  decision: ReaderDecide = decide(),
  note?: ReaderNote,
  seen: (id: number) => void = () => undefined,
) {
  page = mount(
    <DeskReader
      open
      onClose={() => closed++}
      evidence={files}
      at={0}
      onAt={() => undefined}
      decide={decision}
      note={note}
      onSeen={seen}
    />,
  );
  await settle();
  await settle();
}

const review = () => document.querySelector('.rv') as HTMLElement;
const approve = () => review().querySelector('.rv-approve') as HTMLButtonElement;
const alerts = () =>
  [...review().querySelectorAll('[role="alert"]')].map((e) => e.textContent ?? '').join(' ');
const key = async (k: string) => {
  await act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  });
  await settle();
};
const click = async () => {
  later(1000);
  await press(approve());
};
const sends = () => posts.filter((p) => p.url.endsWith('/send-back'));
const marks = () => posts.filter((p) => p.url.endsWith('/review-marks'));
const note: ReaderNote = { left: [], onSend: async () => true, pending: () => true };

// The keyboard repeating a key held down.
const hold = async (k: string) => {
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, repeat: true, bubbles: true }),
    );
  });
  await settle();
};
const comeBack = async () => {
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  await settle();
  await settle();
};
const glyph = (label: string) => review().querySelector(`.rv-row [aria-label="${label}"]`);
const verdictSent = () => marks().filter((p) => p.body.verdict !== undefined);

describe('one hand-off told from another', () => {
  it('takes another step’s for newer even with a lower number, and does not approve it', async () => {
    await open();
    handoff = 'spolish:9';
    round = 1;
    await click();
    await click();
    expect(confirms).toBe(0);
    expect(alerts()).toContain('Hay una entrega nueva');
    expect(document.activeElement?.textContent).toBe('Ver la entrega nueva');
  });

  it('does not approve when it could not ask, and says so', async () => {
    await open();
    await click();
    reachable = false;
    await click();
    await rest(100);
    expect(confirms).toBe(0);
    expect(alerts()).toContain('Otea no pudo comprobar');
  });

  it('gives the approval and the send-back the hand-off that was looked at', async () => {
    const got: (string | undefined)[] = [];
    await open(decide({ confirm: (at) => got.push(at) }), note);
    await click();
    await click();
    expect(got).toEqual(['sconcept:5']);
    await key('x');
    await press(buttonNamed(review(), 'Cancelar'));
    await rest(2000);
    await press(review().querySelector('.rv-sendback'));
    await press(review().querySelector('.rv-send'));
    expect(sends()[0]?.body).toMatchObject({ handoff: 'sconcept:5' });
  });

  it('sends it with the page’s own approval move, once and only for that move', async () => {
    expectHandIn('CAM-4', 'done', 'sconcept:5');
    await moveItem('CAM-4', 'other', '');
    await moveItem('CAM-4', 'done', '');
    await moveItem('CAM-4', 'done', '');
    expect(posts.map((p) => p.body.handoff)).toEqual([undefined, 'sconcept:5', undefined]);
  });
});

// The page comes to hold a warning of its own after the review asked its question.
function Warned() {
  const [warn, setWarn] = useState<string | undefined>(undefined);
  return (
    <>
      <button type="button" className="warns" onClick={() => setWarn('Falta una prueba.')}>
        warn
      </button>
      <DeskReader
        open
        onClose={() => undefined}
        evidence={files}
        at={0}
        onAt={() => undefined}
        decide={{ ...decide(), warn }}
      />
    </>
  );
}

describe('a question beside Aprobar', () => {
  it('is withdrawn by a warning of the page’s', async () => {
    page = mount(<Warned />);
    await settle();
    await settle();
    await click();
    await press(page.root.querySelector('.warns'));
    await click();
    expect(confirms).toBe(0);
  });

  it('is withdrawn by a new hand-off, and asked afresh of it', async () => {
    await open();
    await click();
    round = 3;
    handoff = 'sconcept:8';
    await comeBack();
    await press(buttonNamed(review(), 'Ver la ronda 3'));
    await click();
    expect(confirms).toBe(0);
    await click();
    expect(confirms).toBe(1);
  });

  it('is withdrawn when the page does not take the move', async () => {
    await open();
    await click();
    await click();
    expect(confirms).toBe(1);
    await rest(2100);
    await click();
    expect(confirms).toBe(1);
    await click();
    expect(confirms).toBe(2);
  });
});

describe('«está bien» and «hay que cambiarlo»', () => {
  it('take no «está bien» for a file not drawn, say why, and still take a flag', async () => {
    content = () => new Promise<Response>(() => undefined);
    await open();
    await key('o');
    expect(verdictSent()).toEqual([]);
    expect(alerts()).toContain('no se puede dar por bueno');
    await key('x');
    expect(verdictSent().map((p) => p.body.verdict)).toEqual(['fix']);
  });

  it('never fold out of sight a file that was to change and did not', async () => {
    const [first, second] = files;
    kept = new Set([first?.id ?? 0, second?.id ?? 0]);
    verdicts = new Map([[first?.id ?? 0, 'fix']]);
    await open();
    const rows = [...review().querySelectorAll('.rv-row b')].map((b) => b.textContent);
    expect(rows).toContain(first?.filename);
    expect(rows).not.toContain(second?.filename);
    kept = new Set();
  });

  it('say a freed file was freed, ask the server for none of it, and take no «está bien»', async () => {
    let asked = 0;
    content = async () => {
      asked += 1;
      return new Response('', { status: 404 });
    };
    files = files.map((f) => ({ ...f, freedAt: '2026-12-10T09:00:00Z' }));
    await open();
    await rest(100);
    expect(review().querySelector('.rv-cant[data-kind="freed"]')?.textContent).toContain(
      files[0]?.filename,
    );
    expect(asked).toBe(0);
    await key('o');
    expect(verdictSent()).toEqual([]);
  });

  it('claim no round and nothing seen while nothing was handed in (a question with files)', async () => {
    handed = false;
    await open();
    const text = review().querySelector('header')?.textContent ?? '';
    expect(text).not.toMatch(/ronda/i);
    expect(text).not.toContain('todo visto');
    // Its files are still there to read.
    expect(review().querySelector('.rv-rail, .rv-body')?.textContent).toContain(files[0]?.filename);
  });

  it('are never given by a held key', async () => {
    await open();
    await hold('o');
    await hold('x');
    expect(verdictSent()).toEqual([]);
  });

  it('mark only the sizes of a capture that were shown', async () => {
    const shot = (id: number, filename: string): Evidence => ({
      ...file(id, filename),
      kind: 'image',
      contentType: 'image/png',
    });
    files = [shot(base + 1, 'carrito-1280.png'), shot(base + 2, 'carrito-390.png')];
    await open();
    await rest(100);
    await key('o');
    expect(verdictSent().map((p) => p.body.evidence)).toEqual([base + 1]);
  });
});

describe('a mark’s answer', () => {
  it('that arrives after a newer reading does not keep the old mark on the screen', async () => {
    let answer: () => void = () => undefined;
    onMark = (post) => {
      verdicts.set((post.body as { evidence: number }).evidence, 'ok');
      const then = json(hand());
      // Another device took it back before this answer arrived.
      verdicts.clear();
      return new Promise<Response>((done) => {
        answer = () => done(then);
      });
    };
    await open();
    await key('o');
    await comeBack();
    await act(async () => answer());
    await rest(100);
    expect(glyph('Bien')).toBeNull();
  });

  it('not saved is said until that same file is saved', async () => {
    let failing = true;
    onMark = (post) =>
      failing && post.body.evidence === files[0]?.id
        ? json({ error: { code: 'x', message: 'no' } }, 500)
        : json(hand());
    await open();
    // How long a file takes to be drawn, and the review to move on, is the machine's: each step
    // waits for what it needs, and a key pressed before its file is on the screen does nothing.
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 200 && !done(); i++) await rest(50);
      expect(done()).toBe(true);
    };
    const on = (n: number) => {
      const current = review().querySelector('[aria-current="true"]');
      return current?.textContent?.includes(`f${base + n}.log`) === true;
    };
    const markOk = async (n: number) => {
      const oks = () =>
        marks().filter((p) => p.body.evidence === files[n - 1]?.id && p.body.verdict === 'ok')
          .length;
      const before = oks();
      for (let i = 0; i < 200 && oks() === before; i++) {
        await key('o');
        await rest(50);
      }
      expect(oks()).toBe(before + 1);
    };
    await markOk(1);
    await until(() => alerts().includes('Otea no guardó lo que marcaste'));
    // Another file saved: the words stay.
    await until(() => on(2));
    await markOk(2);
    await rest(100);
    expect(alerts()).toContain('Otea no guardó lo que marcaste');
    failing = false;
    for (let i = 0; i < 10 && !on(1); i++) await key('p');
    await markOk(1);
    await until(() => !alerts().includes('Otea no guardó lo que marcaste'));
  });
});

describe('Aprobar', () => {
  it('never asks by calling the page’s approval: press, Escape, press approves nothing', async () => {
    await open(decide({ ask: 'Falta una prueba.' }));
    await click();
    expect(alerts()).toContain('Falta una prueba.');
    await key('Escape');
    await click();
    expect(confirms).toBe(0);
    await click();
    expect(confirms).toBe(1);
  });

  it('forgets what was asked once something is flagged', async () => {
    await open();
    await click();
    await key('x');
    await click();
    expect(confirms).toBe(0);
    await click();
    expect(confirms).toBe(1);
  });

  it('never approves a newer round unseen, known or not', async () => {
    await open();
    round = 3;
    handoff = 'sconcept:8';
    await click();
    await click();
    expect(confirms).toBe(0);
    expect(alerts()).toContain('La ronda 3 está lista');
    expect(document.activeElement?.textContent).toBe('Ver la ronda 3');
  });

  it('sends the approval once, however many times it is pressed', async () => {
    await open();
    await click();
    await click();
    await click();
    await click();
    expect(confirms).toBe(1);
  });

  it('says the merge round beside itself, as the page does', async () => {
    await open({ ...decide(), extra: 'Esta ronda solo suma main.' });
    expect(review().querySelector('.rv-say')?.textContent).toContain('Esta ronda solo suma main.');
  });
});

describe('sending back', () => {
  async function ready() {
    await open(decide(), note);
    await key('x');
    await press(buttonNamed(review(), 'Cancelar'));
    await press(review().querySelector('.rv-sendback'));
    return review().querySelector('.rv-send') as HTMLButtonElement;
  }

  it('says a send that never arrived and sends the same one again under its key', async () => {
    onSendBack = () => {
      throw new TypeError('network');
    };
    const send = await ready();
    await press(send);
    await rest(100);
    expect(alerts()).not.toBe('');
    expect(closed).toBe(0);
    onSendBack = () => json({ item: { state: 'x' } });
    await press(review().querySelector('.rv-send'));
    expect(sends()).toHaveLength(2);
    expect(sends()[1]?.key).toBe(sends()[0]?.key);
  });

  it('keeps Escape waiting while it sends, sends one at a time and always says the refusal', async () => {
    let answer: (r: Response) => void = () => undefined;
    onSendBack = () =>
      new Promise<Response>((done) => {
        answer = done;
      });
    const send = await ready();
    await press(send);
    await press(send);
    await key('Escape');
    await rest(100);
    expect(closed).toBe(0);
    expect(sends()).toHaveLength(1);
    await act(async () => {
      answer(json({ error: { code: 'invalid_transition', message: 'El ítem cambió.' } }, 409));
    });
    await rest(100);
    // The product's words for a move it did not make (refusalOf).
    expect(alerts()).toContain('Otea no lo movió');
  });

  it('goes back to the step picked, in the one request', async () => {
    const decision = decide();
    await open(
      {
        ...decision,
        back: {
          label: 'Devolver',
          onClick: () => undefined,
          targets: [
            { to: 'sconcept', label: 'Devolver a Concepto' },
            { to: 'sdraw', label: 'Devolver a Dibujo' },
          ],
        },
      },
      note,
    );
    await key('x');
    await press(buttonNamed(review(), 'Cancelar'));
    await press(review().querySelector('.rv-sendback'));
    await press(review().querySelector<HTMLInputElement>('input[value="sdraw"]'));
    await press(review().querySelector('.rv-send'));
    expect(sends()[0]?.body).toMatchObject({
      to: 'sdraw',
      notes: [{ text: 'Hay que cambiarlo.' }],
    });
  });
});

describe('words typed in a note’s box', () => {
  it('are kept for their place through Escape and another file, and go with the send-back', async () => {
    await open(decide(), note);
    await press(buttonNamed(review(), 'Anotar el archivo'));
    await typeInto(review().querySelector('textarea'), 'Falta el final');
    await key('Escape');
    await key('n');
    await press(buttonNamed(review(), 'Anotar el archivo'));
    expect(review().querySelector('textarea')?.value).toBe('');
    await key('Escape');
    await key('p');
    await press(buttonNamed(review(), 'Anotar el archivo'));
    expect(review().querySelector('textarea')?.value).toBe('Falta el final');
    await key('Escape');
    expect(review().querySelector('.rv-sendback')?.textContent).toBe('Devolver (1)');
    await press(review().querySelector('.rv-sendback'));
    await press(review().querySelector('.rv-send'));
    expect(sends()[0]?.body).toMatchObject({ notes: [{ text: 'Falta el final' }] });
  });

  it('say they were written on an earlier hand-in before they go with this one', async () => {
    await open(decide(), note);
    await press(buttonNamed(review(), 'Anotar el archivo'));
    await typeInto(review().querySelector('textarea'), 'Falta el final');
    await key('Escape');
    expect(review().textContent).not.toContain('entrega anterior');

    // The review closed, and the agent handed in again.
    page?.unmount();
    handoff = 'sconcept:9';
    round = 3;
    await open(decide(), note);

    expect(review().querySelector('.rv-say')?.textContent).toContain(
      '1 nota sin enviar es de una entrega anterior.',
    );
    await press(review().querySelector('.rv-sendback'));
    expect(review().querySelector('li[data-draft]')?.textContent).toContain(
      'sin enviar, de una entrega anterior',
    );
    await press(review().querySelector('li[data-draft] button'));
    expect(review().querySelector('.rv-writing')?.textContent).toContain(
      'La escribiste sobre una entrega anterior.',
    );
  });
});

describe('a question typed and not sent', () => {
  const doc = {
    format: 1,
    nodes: [
      { id: 'api', label: 'API', kind: 'service' },
      { id: 'db', label: 'Postgres', kind: 'store' },
    ],
    edges: [{ id: 'e1', from: 'api', to: 'db' }],
  };
  const box = () => review().querySelector<HTMLElement>('.dl-box[data-id="db"]');
  const openBox = async () => {
    await act(async () => {
      box()?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    });
    await settle();
  };

  it('is no note of the send-back, is named before it and Aprobar, and stays in its card', async () => {
    files = [{ ...file(base + 1, 'orders.diagram.json'), kind: 'diagram' }];
    content = async () => new Response(JSON.stringify(doc));
    await open(decide(), note);
    for (let i = 0; i < 80 && !box(); i++) await settle();
    await openBox();
    await press(buttonNamed(review(), 'Preguntar sobre esto'));
    await typeInto(review().querySelector('.dl-card textarea'), '¿Por qué no una cola?');
    await key('Escape');

    expect(review().querySelector('.rv-sendback')?.textContent).toBe('Devolver…');
    expect(review().querySelector('.rv-say')?.textContent).toContain('1 pregunta sin enviar.');

    await click();
    expect(confirms).toBe(0);
    expect(alerts()).toContain('1 pregunta sin enviar.');

    // Found again in the card it was typed on.
    await press(review().querySelector('.dl-x'));
    await openBox();
    expect(review().querySelector<HTMLTextAreaElement>('.dl-card textarea')?.value).toBe(
      '¿Por qué no una cola?',
    );
    await click();
    await rest(100);
    expect(confirms).toBe(1);
    expect(JSON.stringify(posts.map((p) => p.body))).not.toContain('cola');
  });
});

describe('what counts as seen', () => {
  it('is only what was drawn and stood: not while loading, not running past', async () => {
    let arrive: () => void = () => undefined;
    const arrived = new Promise<void>((done) => {
      arrive = done;
    });
    content = async () => {
      await arrived;
      return new Response('una línea\n');
    };
    const opened: number[] = [];
    await open(decide(), undefined, (id) => opened.push(id));
    await rest();
    expect(marks()).toEqual([]);
    expect(opened).toEqual([]);
    await act(async () => arrive());
    await rest();
    expect(opened).toEqual([files[0]?.id]);
    expect(marks().map((p) => p.body)).toEqual([{ evidence: files[0]?.id, round: 2, seen: true }]);
    await key('n');
    await key('n');
    await rest(100);
    await key('n');
    expect(marks()).toHaveLength(1);
  });
});

describe('the marks', () => {
  it('go back to the server’s when a save fails, and say so', async () => {
    onMark = () => json({ error: { code: 'x', message: 'no' } }, 500);
    await open();
    await key('o');
    await rest(100);
    expect(review().querySelector('.rv-row [aria-label="Bien"]')).toBeNull();
    expect(alerts()).toContain('Otea no guardó lo que marcaste');
  });

  it('show what the server answers, another device’s mark included, and never send it back over', async () => {
    onMark = () => {
      verdicts.set(files[0]?.id ?? 0, 'fix');
      return json(hand());
    };
    await open(decide(), note);
    await key('o');
    await rest(500);
    expect(review().querySelector('.rv-row [aria-label="A cambiar"]')).not.toBeNull();
    await press(review().querySelector('.rv-sendback'));
    await press(review().querySelector('.rv-send'));
    expect(sends()[0]?.body).toMatchObject({ verdicts: [] });
  });
});
