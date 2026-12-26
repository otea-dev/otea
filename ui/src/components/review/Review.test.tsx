// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemNote } from '../../../../src/core/board/notes.ts';
import { pageOfDiff, parsedDiff } from '../../../../src/core/diff-index.ts';
import { type HandInItem, NO_MARK, progressOf } from '../../../../src/core/hand-in.ts';
import type { HandInView } from '../../api.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  press,
  type Sent,
  settle,
  stubServer,
  typeInto,
} from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { installDictation } from '../../voice/controller.ts';
import { fakeDictation, securePage } from '../../voice/testing.ts';
import { DeskReader } from '../evidence/DeskReader.tsx';
import type { ReaderDecide, ReaderNote } from '../evidence/EvidenceViewer.tsx';

// The review of a hand-in on the desk, as the person uses it.

const file = (id: number, filename: string): Evidence => ({
  id,
  itemId: 'CAM-3',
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
const files = [file(1, 'uno.log'), file(2, 'dos.log'), file(3, 'tres.log'), file(4, 'igual.log')];

const item = (f: Evidence, change: HandInItem['change']): HandInItem => ({
  evidence: f.id,
  filename: f.filename,
  kind: f.kind,
  module: null,
  role: 'single',
  sha256: f.sha256,
  size: f.size,
  change,
  changed: change !== 'same',
  how: 'name',
  delta: { bytes: 0 },
  mark: NO_MARK,
  facts: {} as HandInItem['facts'],
});

const hand = (round: number): HandInView => {
  const items = files.map((f) => item(f, f.id === 4 ? 'same' : 'changed'));
  return {
    item: 'CAM-3',
    round,
    handoff: `todo:${round}`,
    earlier: round - 1,
    rounds: [1, round],
    items,
    progress: progressOf(items),
  };
};

let page: Mounted | undefined;
let sent: Sent[];
let latest: number;
let now: number;

beforeEach(() => {
  setLanguage('es');
  latest = 2;
  now = Date.UTC(2026, 11, 21, 12);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  // The files are served too: what was not drawn takes no «está bien».
  sent = stubServer((path) =>
    path.endsWith('/hand-in') ? hand(latest) : path.endsWith('/file') ? 'una línea' : undefined,
  );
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

let approved = 0;
let closed = 0;
beforeEach(() => {
  approved = 0;
  closed = 0;
});

const decide = (): ReaderDecide => ({
  approve: { label: 'Aprobar', confirm: () => approved++ },
  back: { label: 'Devolver', direct: true, onClick: () => undefined },
});

function Open({
  decision,
  note,
  evidence = files,
  onSeen,
}: {
  decision?: ReaderDecide | undefined;
  note?: ReaderNote | undefined;
  evidence?: Evidence[];
  onSeen?: (evidence: number) => void;
}) {
  const [at, setAt] = useState(0);
  return (
    <DeskReader
      open
      onClose={() => closed++}
      evidence={evidence}
      at={at}
      onAt={setAt}
      decide={decision}
      note={note}
      onSeen={onSeen}
    />
  );
}

async function open(props: Parameters<typeof Open>[0] = { decision: decide() }) {
  page = mount(<Open {...props} />);
  await settle();
  await settle();
}

// The way out is an animation: it takes its time.
const wait = async () => {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 600));
  });
};

const flaggable: ReaderNote = { left: [], onSend: async () => true, pending: () => true };

function Grows() {
  const [evidence, setEvidence] = useState(files);
  return (
    <>
      <button
        type="button"
        className="grow"
        onClick={() => {
          latest = 3;
          setEvidence([...files, file(9, 'nuevo.log')]);
        }}
      >
        grow
      </button>
      <Open decision={decide()} evidence={evidence} />
    </>
  );
}

const review = () => document.querySelector('.rv') as HTMLElement;
const current = () => review().querySelector('.rv-row[aria-current="true"] b')?.textContent;
const approve = () => review().querySelector('.rv-approve') as HTMLButtonElement;
const alerts = () =>
  [...review().querySelectorAll('[role="alert"]')].map((e) => e.textContent ?? '');
const key = async (k: string) => {
  await act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  });
  await settle();
};
const click = async (detail: number) => {
  await act(async () => {
    approve().dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
  });
  await settle();
};

// The item page takes the reader off when it can no longer be read (the connection dropped), and puts
// it back when it can: the page keeps whether the person has it open.
function Dropping() {
  const [reading, setReading] = useState(true);
  const [canRead, setCanRead] = useState(true);
  const [at, setAt] = useState(0);
  return (
    <>
      <button type="button" className="net-drop" onClick={() => setCanRead((can) => !can)}>
        line
      </button>
      {canRead ? (
        <DeskReader
          open={reading}
          onClose={() => {
            closed++;
            setReading(false);
          }}
          evidence={files}
          at={at}
          onAt={setAt}
          decide={decide()}
        />
      ) : null}
    </>
  );
}

describe('the review of a hand-in', () => {
  it('stays closed when the connection drops while it is leaving, and comes back', async () => {
    page = mount(<Dropping />);
    await settle();
    await settle();

    const line = () => document.querySelector('.net-drop');
    await press(review().querySelector('.rv-back'));
    expect(closed).toBe(0);
    await press(line());
    // Told as it is taken off the page, not when the move ends.
    expect(closed).toBe(1);
    await wait();
    await press(line());
    await settle();

    expect(review()).toBeNull();
    expect(closed).toBe(1);
  });

  it('shows the person’s notes under a picture they marked', async () => {
    const [first, ...rest] = files as [Evidence, ...Evidence[]];
    const marked: Evidence = {
      ...first,
      kind: 'image',
      filename: 'foto.png',
      contentType: 'image/png',
      marks: { w: 100, h: 100, marks: [{ n: 1, x: 1, y: 1, w: 9, h: 9, text: 'El pie' }] },
    };
    await open({ decision: decide(), evidence: [marked, ...rest] });
    expect(review().querySelector('.rv-content .zm-t')?.textContent).toBe('El pie');
  });

  // The strip above the picture wrapped to a second row for the hint, and the picture moved 52 px
  // under the pointer that was about to mark it.
  it('adds nothing to the strip above the picture when marking starts', async () => {
    const [first, ...rest] = files as [Evidence, ...Evidence[]];
    const shot: Evidence = {
      ...first,
      kind: 'image',
      filename: 'foto.png',
      contentType: 'image/png',
    };
    await open({ decision: decide(), evidence: [shot, ...rest] });
    const tool = review().querySelector<HTMLButtonElement>('.rv-mark-tool');
    const strip = () => review().querySelector('.rv-tools')?.querySelectorAll('*').length;
    const before = strip();
    await press(tool);
    expect(tool?.getAttribute('aria-pressed')).toBe('true');
    expect(review().querySelector('.rv-marking')).not.toBeNull();
    expect(strip()).toBe(before);
  });

  it('names the task on its way back and holds only the decision at the right', async () => {
    await open();
    const back = review().querySelector<HTMLButtonElement>('.rv-back');
    expect(back?.getAttribute('aria-label')).toBe('Volver a CAM-3');
    expect([...review().querySelectorAll('.rv-moves button')].map((b) => b.textContent)).toEqual([
      'Devolver…',
      'Aprobar',
    ]);
    await press(back);
    await wait();
    expect(closed).toBe(1);
  });

  it('walks only the changes with n and p, and folds what came back as it was', async () => {
    await open();
    expect(current()).toBe('uno.log');
    await key('n');
    expect(current()).toBe('dos.log');
    await key('n');
    await key('n');
    expect(current()).toBe('uno.log');
    await key('p');
    expect(current()).toBe('tres.log');
    expect(review().querySelector('.rv-foldbtn')?.textContent).toContain('Sin cambios');
  });

  it('keeps «está bien» and «hay que cambiarlo» on the server, by file and round', async () => {
    await open();
    await key('o');
    expect(sent.at(-1)).toMatchObject({
      url: expect.stringContaining('/items/CAM-3/review-marks'),
      body: { evidence: 1, round: 2, verdict: 'ok', seen: true },
    });
  });

  it('dots only what is not seen yet, and says which size of a group is missing', async () => {
    const shots = [file(21, 'home-movil.png'), file(22, 'home-escritorio.png')].map((f) => ({
      ...f,
      kind: 'image' as const,
    }));
    const all = [...files, ...shots];
    const seen = { ...NO_MARK, seen: true, seenAt: 'x' };
    sent = stubServer((path) => {
      if (path.endsWith('/file')) return 'una línea';
      if (!path.endsWith('/hand-in')) return undefined;
      const items = all.map((f) => ({
        ...item(f, f.id === 4 ? 'same' : 'changed'),
        // «dos» and the desktop shot were already looked at.
        ...(f.id === 2 || f.id === 22 ? { mark: seen } : {}),
      }));
      return { ...hand(2), items, progress: progressOf(items) };
    });
    await open({ decision: decide(), evidence: all });
    const row = (name: string) =>
      [...review().querySelectorAll('.rv-row')].find((r) =>
        r.querySelector('b')?.textContent?.startsWith(name),
      ) as HTMLElement;
    expect(row('tres.log').querySelector('[aria-label="sin ver"]')).not.toBeNull();
    // What was seen carries no mark at all, and neither does what is not to be seen again.
    expect(row('dos.log').querySelector('.rv-g')).toBeNull();
    await press(review().querySelector('.rv-foldbtn'));
    expect(row('igual.log').querySelector('.rv-g')).toBeNull();
    expect(row('home').textContent).toContain('Móvil sin ver');
  });

  it('says no size is missing before any was looked at, when two of them are the same bytes', async () => {
    const shots = [file(21, 'home-movil.png'), file(22, 'home-escritorio.png')].map((f) => ({
      ...f,
      kind: 'image' as const,
      sha256: 'twin',
    }));
    sent = stubServer((path) => {
      if (path.endsWith('/file')) return 'una línea';
      if (!path.endsWith('/hand-in')) return undefined;
      const items = shots.map((f) => item(f, 'changed'));
      return { ...hand(2), items, progress: progressOf(items) };
    });
    await open({ decision: decide(), evidence: shots });
    const row = review().querySelector('.rv-row');
    expect(row?.textContent).toContain('home');
    expect(row?.textContent).not.toContain('falta');
  });

  it('dots the same bytes once, as the count says them, and the other row says which file it is', async () => {
    const all = [
      { ...file(41, 'changes.diff'), sha256: 'twin' },
      file(42, 'tres.log'),
      { ...file(43, 'otea-branch-1a2b.diff'), sha256: 'twin' },
    ];
    sent = stubServer((path) => {
      if (path.endsWith('/file')) return 'una línea';
      if (!path.endsWith('/hand-in')) return undefined;
      const items = all.map((f) => item(f, 'changed'));
      return { ...hand(2), items, progress: progressOf(items) };
    });
    await open({ decision: decide(), evidence: all });
    const rows = () => [...review().querySelectorAll('.rv-row')];
    const dotted = () =>
      rows()
        .filter((r) => r.querySelector('[aria-label="sin ver"]'))
        .map((r) => r.querySelector('b')?.textContent);
    expect(review().querySelector('.rv-pill [role="status"]')?.textContent).toContain(
      '2 de 2 sin ver',
    );
    expect(dotted()).toEqual(['changes.diff', 'tres.log']);
    expect(rows()[2]?.textContent).toContain('igual que changes.diff');
    // «Siguiente» goes over what is left to see, never twice over the same thing.
    await key('n');
    expect(current()).toBe('tres.log');
    await key('n');
    expect(current()).toBe('changes.diff');
  });

  it('says what cannot be shown in one way, and counts it apart from what was seen', async () => {
    const all = [
      file(1, 'uno.log'),
      { ...file(2, 'dos.log'), freedAt: '2026-12-20T00:00:00Z' },
      { ...file(31, 'roto.md'), kind: 'file' as const },
    ];
    sent = stubServer((path) => {
      // «roto.md» cannot be read.
      if (path.endsWith('/file')) return path.includes('/31/') ? undefined : 'una línea';
      if (!path.endsWith('/hand-in')) return undefined;
      const items = all.map((f) => item(f, 'changed'));
      return { ...hand(2), items, progress: progressOf(items) };
    });
    await open({ decision: decide(), evidence: all });
    const pill = () => review().querySelector('.rv-pill [role="status"]')?.textContent;
    const rowNamed = (name: string) =>
      [...review().querySelectorAll('.rv-row')].find(
        (r) => r.querySelector('b')?.textContent === name,
      ) as HTMLElement;
    // A freed file is known before it is looked at.
    expect(pill()).toContain('1 no se puede ver');
    await press(rowNamed('dos.log'));
    const shown = () => review().querySelector('.rv-body')?.textContent;
    expect(shown()).toContain('Archivo liberado');
    expect(shown()).toContain('De la ronda 2');
    await press(rowNamed('roto.md'));
    await wait();
    expect(shown()).toContain('No se pudo abrir');
    expect(shown()).toContain('No cuenta como visto');
    expect(shown()).toContain('Reintentar');
    expect(pill()).toContain('2 no se pueden ver');
    expect(rowNamed('roto.md').querySelector('[aria-label="sin ver"]')).not.toBeNull();
    // As strict as before: the first press only asks.
    await click(1);
    expect(approved).toBe(0);
  });

  it('does not count a file seen for asking a change of one that was never drawn', async () => {
    // Its own number: what another case read of a file is kept by its address.
    const all = [file(77, 'rota.log'), file(2, 'dos.log')];
    sent = stubServer((path) => {
      // «rota.log» cannot be read.
      if (path.endsWith('/file')) return path.includes('/77/') ? undefined : 'una línea';
      if (!path.endsWith('/hand-in')) return undefined;
      const items = all.map((f) => item(f, 'changed'));
      return { ...hand(2), items, progress: progressOf(items) };
    });
    await open({ decision: decide(), note: flaggable, evidence: all });
    const pill = () => review().querySelector('.rv-pill [role="status"]')?.textContent;
    const marked = () => sent.filter((one) => one.url.endsWith('/review-marks')).map((o) => o.body);
    await key('x');
    expect(marked()).toEqual([{ evidence: 77, round: 2, verdict: 'fix' }]);
    expect(pill()).toContain('2 de 2 sin ver');
  });

  it('does not say all was seen over a file too large to show, and approves at one press', async () => {
    sent = stubServer((path) => {
      if (path.endsWith('/file')) return 'una línea';
      if (!path.endsWith('/hand-in')) return undefined;
      const items = files.map((f) => ({
        ...item(f, 'changed'),
        mark: { ...NO_MARK, seen: true, seenAt: 'x' },
        ...(f.id === 1 ? { unshown: 1 } : {}),
      }));
      return { ...hand(2), items, progress: progressOf(items) };
    });
    await open();
    const pill = () => review().querySelector('.rv-pill [role="status"]')?.textContent;
    expect(pill()).toBe('1 archivo demasiado grande, sin mostrar');
    await click(1);
    await wait();
    expect(approved).toBe(1);
  });

  it('counts a diff downloaded from its card as had', async () => {
    const big = { ...file(88, 'cambios.diff'), kind: 'diff' as const, size: 3 * 1024 * 1024 };
    sent = stubServer((path) => {
      if (path.includes('/evidence/88/')) {
        const one = { path: 'src/big.js', size: 3 * 1024 * 1024, status: 'modified' };
        const counts = { additions: 1, deletions: 1, hunks: 0, generated: false };
        return { files: [{ ...one, ...counts, patch: [] }], total: 1 };
      }
      if (!path.endsWith('/hand-in')) return undefined;
      const items = [item(big, 'changed')];
      return { ...hand(2), items, progress: progressOf(items) };
    });
    await open({ decision: decide(), evidence: [big] });
    await wait();
    const link = review().querySelector<HTMLAnchorElement>('.ev-offer a[download]');
    link?.addEventListener('click', (e) => e.preventDefault());
    await press(link);
    await settle();
    expect(sent.filter((one) => one.url.endsWith('/opened')).map((one) => one.body)).toEqual([
      { evidence: 88 },
    ]);
  });

  // What changed is drawn and seen; the diff was not had, or its huge file would be too.
  it('does not record as opened a diff drawn with a huge unchanged file folded away', async () => {
    const of = (small: string) =>
      ['src/a.js', 'src/big.js']
        .map(
          (path) =>
            `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n keep\n+${path === 'src/a.js' ? small : 'big'}\n`,
        )
        .join('');
    const was = { ...file(87, 'was.diff'), kind: 'diff' as const, size: 3 * 1024 * 1024 };
    const big = { ...file(88, 'now.diff'), kind: 'diff' as const, size: 3 * 1024 * 1024 };
    sent = stubServer((path) => {
      const asked = /evidence\/(87|88)\//.exec(path)?.[1];
      if (asked) {
        const read = pageOfDiff(parsedDiff(of(asked === '87' ? 'one' : 'two')), undefined, {
          from: 0,
          limit: 20,
          hunks: true,
        });
        return {
          ...read,
          files: read.files.map((f) =>
            f.path === 'src/big.js' ? { ...f, size: 3 * 1024 * 1024 } : f,
          ),
        };
      }
      if (!path.endsWith('/hand-in')) return undefined;
      const { filename, sha256, size } = was;
      const counterpart = { evidence: 87, filename, round: 1, sha256, size };
      const items = [{ ...item(big, 'changed'), counterpart, unshown: 1 }];
      return { ...hand(2), items, progress: progressOf(items) };
    });
    const had: number[] = [];
    await open({ decision: decide(), evidence: [big, was], onSeen: (id) => had.push(id) });
    await wait();
    await wait();
    expect(review().textContent).toContain('no se mostró');
    expect(sent.filter((one) => one.url.endsWith('/review-marks')).map((one) => one.body)).toEqual([
      { evidence: 88, round: 2, seen: true },
    ]);
    expect(had).toEqual([]);
  });

  it('does not say a file was never seen when it was, and only now cannot be read', async () => {
    const all = [file(1, 'uno.log'), { ...file(31, 'roto.md'), kind: 'file' as const }];
    sent = stubServer((path) => {
      if (path.endsWith('/file')) return path.includes('/31/') ? undefined : 'una línea';
      if (!path.endsWith('/hand-in')) return undefined;
      const items = all.map((f) => ({
        ...item(f, 'changed'),
        ...(f.id === 31 ? { mark: { ...NO_MARK, seen: true, seenAt: 'x' } } : {}),
      }));
      return { ...hand(2), items, progress: progressOf(items) };
    });
    await open({ decision: decide(), evidence: all });
    await press(
      [...review().querySelectorAll('.rv-row')].find(
        (r) => r.querySelector('b')?.textContent === 'roto.md',
      ),
    );
    await wait();
    const shown = review().querySelector('.rv-body')?.textContent;
    expect(shown).toContain('No se pudo abrir');
    expect(shown).not.toContain('No cuenta como visto');
  });

  it('never disables Aprobar for what was not seen: it says why, then a deliberate press approves', async () => {
    await open();
    // The first file has stood its half second, however slow the computer is.
    await wait();
    expect(approve().disabled).toBe(false);
    await click(1);
    expect(approved).toBe(0);
    expect(alerts().join(' ')).toContain('No revisaste 2 de 4 archivos');
    // Too soon, a double click and a held key are no answer.
    later(100);
    await click(1);
    later(1000);
    await click(2);
    await act(async () => {
      approve().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }),
      );
    });
    await click(0);
    expect(approved).toBe(0);
    await act(async () => {
      approve().dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    });
    await click(1);
    expect(approved).toBe(1);
  });

  it('disables Aprobar only for a real block, with its reason', async () => {
    const decision = decide();
    await open({
      decision: {
        ...decision,
        approve: { label: 'Aprobar', blocked: 'Espera a CAM-9.', confirm: () => approved++ },
      },
    });
    expect(approve().disabled).toBe(true);
    expect(review().querySelector('.rv-blocked')?.textContent).toContain('Espera a CAM-9.');
  });

  it('sends back as one request: the flagged files as notes, the verdicts and the round', async () => {
    await open({ decision: decide(), note: flaggable });
    await key('x');
    // With no note written the box closes and the flag alone goes as a note.
    await press(buttonNamed(review(), 'Cancelar'));
    await press(review().querySelector('.rv-sendback'));
    await press(review().querySelector('.rv-send'));
    const post = sent.find((s) => s.url.endsWith('/send-back'));
    expect(post?.body).toMatchObject({
      round: 2,
      notes: [{ text: 'Hay que cambiarlo.', anchor: { evidence: 1, place: { kind: 'item' } } }],
      // The verdict went by its own request when it was given: none is written over here.
      verdicts: [],
    });
    expect(sent.find((s) => s.url.endsWith('/review-marks'))?.body).toMatchObject({
      evidence: 1,
      verdict: 'fix',
    });
  });

  it('writes a note on the file with its typed place, and counts it before approving', async () => {
    const written: unknown[] = [];
    const left: ItemNote[] = [];
    const note: ReaderNote = {
      left,
      pending: () => true,
      onSend: async (text, anchor) => {
        written.push({ text, anchor });
        return true;
      },
    };
    await open({ decision: decide(), note });
    await key('x');
    await typeInto(review().querySelector('textarea'), 'Falta el pie');
    await press(buttonNamed(review(), 'Guardar nota'));
    expect(written).toEqual([
      { text: 'Falta el pie', anchor: { evidence: 1, place: { kind: 'item' } } },
    ]);
  });

  it('keeps the notes of earlier rounds on the file they were written on, counted in nothing', async () => {
    // Attached before this round's: a lower number, as the server gives them.
    const old = file(0, 'uno.log');
    const written: ItemNote = {
      note: 1,
      text: 'Falta el final',
      at: '2026-12-01T00:00:00Z',
      by: 'fede',
      step: 's',
      stepName: 'S',
      round: 1,
      delivered: { done: 0, of: 0 },
      answer: { text: 'Hecho', at: '2026-12-01T01:00:00Z', by: 'kit' },
      anchor: { evidence: 0, filename: 'uno.log', line: 3, quote: 'fin' },
    };
    await open({
      decision: decide(),
      note: { left: [written], pending: () => false, onSend: async () => true },
      evidence: [...files, old],
    });
    expect(review().querySelector('.rv-notes-btn .rv-count')).toBeNull();
    expect(review().querySelector('.rv-sendback')?.textContent).toBe('Devolver…');
    await press(review().querySelector('.rv-notes-btn'));
    const panel = review().querySelector('.rv-panel');
    expect(panel?.querySelector('.rv-past')?.textContent).toBe('De rondas anteriores');
    expect(panel?.textContent).toContain('uno.log · línea 3');
    expect(panel?.textContent).toContain('Falta el final');
  });

  it('calls a note kept and not sent «guardada», and numbers what goes back 1 to N', async () => {
    const at = { at: '2026-12-01T00:00:00Z', by: 'fede', step: 's', stepName: 'S', round: 2 };
    const had = { delivered: { done: 0, of: 0 } };
    const zone: ItemNote = {
      note: 1,
      text: 'Falta el total',
      ...at,
      ...had,
      anchor: { evidence: 1, filename: 'uno.log', x: 8, y: 12, w: 47, h: 10 },
    };
    const whole: ItemNote = {
      note: 2,
      text: 'Falta el pie',
      ...at,
      ...had,
      anchor: { evidence: 2, filename: 'dos.log' },
    };
    await open({
      decision: decide(),
      note: { left: [zone, whole], pending: () => true, onSend: async () => true },
    });
    await press(review().querySelector('.rv-sendback'));
    const rows = [...review().querySelectorAll('.rv-panel li[data-note]')];
    expect(rows.map((r) => r.querySelector('b')?.textContent)).toEqual(['1', '2']);
    const said = rows[0]?.querySelector('.rv-nwhere')?.textContent;
    expect(said).toContain('zona marcada');
    expect(said).not.toContain('%');
    expect(review().textContent).not.toMatch(/enviada|comentario/i);
    page?.unmount();
    // Kept on the item with no review to take it: kept, and nothing more is said of it.
    await open({ note: { left: [zone], pending: () => false, onSend: async () => true } });
    await press(review().querySelector('.rv-notes-btn'));
    const kept = review().querySelector('.rv-panel li[data-note] .rv-nwhere')?.textContent;
    expect(kept).toContain('Guardada');
    expect(kept).not.toMatch(/enviada/i);
  });

  it('holds a line for what it says, counts in Notas what goes back, and ends the walk when all is seen', async () => {
    await open({ decision: decide(), note: flaggable });
    // Its place is there before there is anything to say, so saying it moves nothing.
    const line = review().querySelector('.rv-live');
    expect(line?.textContent).toBe('');
    await key('x');
    await press(buttonNamed(review(), 'Cancelar'));
    expect(review().querySelector('.rv-sendback')?.textContent).toBe('Devolver (1)');
    expect(review().querySelector('.rv-notes-btn .rv-count')?.textContent).toBe('1');
    expect(review().querySelector('[aria-label="Siguiente cambio"]')).not.toBeNull();
    await key('n');
    await key('o');
    await key('n');
    await key('o');
    expect(review().querySelector('.rv-walk')?.textContent).toContain('Todo visto: decide');
    expect(review().querySelector('[aria-label="Siguiente cambio"]')).toBeNull();
    expect(review().querySelector('[aria-label="Cambio anterior"]')).toBeNull();
  });

  it('says a newer round is ready without swapping what is on the screen', async () => {
    page = mount(<Grows />);
    await settle();
    await settle();
    await press(page.root.querySelector('.grow'));
    await settle();
    expect(review().querySelector('.rv-new-round')?.textContent).toContain('La ronda 3 está lista');
    expect(review().querySelector('.rv-name')?.textContent).toBe('Revisión de la ronda 2');
    // Aprobar does not approve what was not looked at: it leads to the new round.
    await click(1);
    later(1000);
    await click(1);
    expect(approved).toBe(0);
    expect(alerts().join(' ')).toContain('La ronda 3 está lista');
    await press(buttonNamed(review(), 'Ver la ronda 3'));
    expect(review().querySelector('.rv-name')?.textContent).toBe('Revisión de la ronda 3');
  });
});

// Dictation in the review's note box: the words go into the box as in the item's, nothing goes by
// itself, and the review's keys do not judge from what dictation puts on the screen.
describe('dictating a note of the desk review', () => {
  let fake: ReturnType<typeof fakeDictation>;
  const onSend = vi.fn(async () => true);
  beforeEach(async () => {
    securePage(vi, true);
    fake = fakeDictation();
    installDictation(fake.deps);
    onSend.mockClear();
    await open({ decision: decide(), note: { left: [], onSend, pending: () => true } });
    await key('x');
  });
  afterEach(() => {
    page?.unmount();
    page = undefined;
    installDictation(null);
  });

  const box = () => review().querySelector<HTMLTextAreaElement>('.rv-writing textarea');
  const mic = () => review().querySelector<HTMLButtonElement>('.rv-writing .vc-mic');
  const dictate = async () => {
    await press(mic());
    for (let i = 0; i < 400 && !review().querySelector('.vc-strip[data-kind="listening"]'); i++)
      await settle();
    await act(async () => fake.speak());
    await settle();
  };
  const marksSent = () => sent.filter((one) => one.url.endsWith('/review-marks')).length;

  it('writes the words in the box and sends nothing until the person does', async () => {
    await dictate();
    await press(mic());
    for (let i = 0; i < 400 && !box()?.value; i++) await settle();

    expect(box()?.value).toBe('mundo entero.');
    expect(onSend).not.toHaveBeenCalled();
    await press(buttonNamed(review(), 'Guardar nota'));
    expect(onSend).toHaveBeenCalledWith('mundo entero.', expect.anything());
  });

  it('judges nothing by a key pressed on the microphone or on its stop', async () => {
    await dictate();
    const before = marksSent();
    for (const at of [mic(), review().querySelector('.vc-stop')]) {
      await act(async () => {
        at?.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true }));
        at?.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
      });
      await settle();
    }

    expect(marksSent()).toBe(before);
    expect(box()).not.toBeNull();
  });

  it('stops listening when the box is cancelled', async () => {
    await dictate();
    expect(fake.micOpen()).toBe(true);
    await press(buttonNamed(review().querySelector('.rv-writing') as HTMLElement, 'Cancelar'));
    await settle();

    expect(fake.micOpen()).toBe(false);
  });
});

describe('the box of the keyboard shortcuts', () => {
  it('closes with a press anywhere outside it, and with its own button', async () => {
    page = mount(<Open />);
    await settle();
    const box = () => document.querySelector('.rv-keys');
    const button = document.querySelector<HTMLElement>('[aria-label="Atajos del teclado"]');
    // As a mouse does it: the press goes down first, then the click.
    const tap = async (el: Element | null | undefined) => {
      await act(async () => {
        el?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      });
      await press(el as HTMLElement);
    };

    await tap(button);
    expect(box()).not.toBeNull();
    await tap(box()?.querySelector('dd'));
    expect(box()).not.toBeNull();
    await tap(document.querySelector('.rv-row b'));
    expect(box()).toBeNull();

    await tap(button);
    expect(box()).not.toBeNull();
    await tap(button);
    expect(box()).toBeNull();
  });
});

// The list behind «N files» hangs outside the review: it keeps its own keys while it is open.
describe('the list of a change’s files, open over the review', () => {
  const diff = { ...file(91, 'cambios.diff'), kind: 'diff' as const };
  const text = ['src/a.js', 'src/b.js']
    .map(
      (path) =>
        `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n keep\n+x\n`,
    )
    .join('');
  const list = () => document.querySelector('.rv-filepop');
  const toList = () => review().querySelector<HTMLButtonElement>('.rv-filelist');
  const onList = async (k: string) => {
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true }),
      );
    });
    await settle();
  };
  const openList = async () => {
    stubServer((path) => {
      if (path.endsWith('/evidence/91/file'))
        return pageOfDiff(parsedDiff(text), undefined, { from: 0, limit: 100, hunks: true });
      if (!path.endsWith('/hand-in')) return undefined;
      const items = [item(diff, 'changed'), item(files[0] as Evidence, 'changed')];
      return { ...hand(2), items, progress: progressOf(items) };
    });
    await open({ decision: decide(), evidence: [diff, files[0] as Evidence] });
    await wait();
    await press(toList());
    await wait();
    expect(document.activeElement?.closest('.rv-filepop')).toBeTruthy();
  };

  it('closes alone on Escape and gives the focus back to its button', async () => {
    await openList();
    await onList('Escape');
    await wait();
    expect(list()).toBeNull();
    expect(closed).toBe(0);
    expect(document.activeElement).toBe(toList());
  });

  it('gives no verdict and changes no file by the review’s keys', async () => {
    await openList();
    const was = current();
    expect(was).toBe('cambios.diff');
    for (const k of ['j', 'ArrowRight', 'o', 'x']) {
      await onList(k);
      expect([k, current()]).toEqual([k, was]);
    }
    expect(review().querySelector('.rv-composer')).toBeNull();
    expect(list()).toBeTruthy();
  });

  it('closes on Tab, with the focus back on its button', async () => {
    await openList();
    await onList('Tab');
    await wait();
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(toList());
  });
});
