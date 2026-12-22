// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type HandInItem,
  NO_MARK,
  progressOf,
  type Verdict,
} from '../../../../src/core/hand-in.ts';
import type { HandInView } from '../../api.ts';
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
let verdicts = new Map<number, Verdict>();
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
      change: 'changed',
      changed: true,
      how: 'name',
      delta: { bytes: 0 },
      mark: verdict ? { seen: true, seenAt: 'x', verdict } : NO_MARK,
      facts: {} as HandInItem['facts'],
    };
  });
  return {
    item: 'CAM-4',
    round,
    earlier: 1,
    rounds: [1, round],
    items,
    progress: progressOf(items),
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
    if (url.includes('/hand-in')) return json(hand());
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

let asks = 0;
let confirms = 0;
let closed = 0;
beforeEach(() => {
  asks = 0;
  confirms = 0;
  closed = 0;
});

const decide = (approve: Partial<NonNullable<ReaderDecide['approve']>> = {}): ReaderDecide => ({
  seen: 0,
  approve: { label: 'Aprobar', onClick: () => asks++, confirm: () => confirms++, ...approve },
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
      seen={new Set()}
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

describe('Aprobar', () => {
  it('never asks by calling the page’s approval: press, Escape, press approves nothing', async () => {
    await open(decide({ ask: 'Falta una prueba.' }));
    await click();
    expect(alerts()).toContain('Falta una prueba.');
    await key('Escape');
    await click();
    expect([asks, confirms]).toEqual([0, 0]);
    await click();
    expect([asks, confirms]).toEqual([0, 1]);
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
