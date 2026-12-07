import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import type { Evidence } from '../../types.ts';
import { ReaderPane } from './DeskReader.tsx';
import { EvidenceReader } from './EvidenceViewer.tsx';
import { ItemReview } from './item-evidence.ts';

afterEach(() => setLanguage('en'));

let seq = 500;
const piece = (
  kind: Evidence['kind'],
  filename: string,
  contentType: string,
  module: string | null = null,
): Evidence => ({
  id: ++seq,
  itemId: 'TAR-1',
  role: 'single',
  module,
  kind,
  filename,
  contentType,
  size: 1200,
  sha256: '',
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});

const files = [
  piece('image', 'antes.png', 'image/png', 'eshot'),
  piece('video', 'grabacion.webm', 'video/webm', 'evideo'),
  piece('video', 'grabacion.webm', 'video/webm', 'estrip'),
];
const [shot, video, strip] = files as [Evidence, Evidence, Evidence];
const noop = () => {};

describe('EvidenceReader deciding', () => {
  it('says how many files were seen and offers Send back and Approve from inside', () => {
    const html = renderToStaticMarkup(
      <EvidenceReader
        evidence={files}
        at={0}
        onAt={noop}
        decide={{
          seen: 2,
          back: { label: 'Send back…', onClick: noop },
          approve: { label: 'Approve', onClick: noop },
        }}
      />,
    );
    expect(html).toContain('Seen 2 of 3');
    expect(html).toMatch(/>Send back…</);
    expect(html).toMatch(/>Approve</);
  });

  it('decides nothing when it is not your turn', () => {
    const html = renderToStaticMarkup(<EvidenceReader evidence={files} at={0} onAt={noop} />);
    expect(html).not.toContain('Seen');
    expect(html).not.toContain('ev-reader-decide');
  });

  it('reads in Spanish', () => {
    setLanguage('es');
    const html = renderToStaticMarkup(
      <EvidenceReader
        evidence={files}
        at={0}
        onAt={noop}
        decide={{ seen: 1, approve: { label: 'Aprobar', onClick: noop } }}
      />,
    );
    expect(html).toContain('Visto 1 de 3');
  });
});

// R2 (field study 4, design): the phone's reader was a plain sheet with «1 de 3». The files now hang
// on a lane of nodes under the bar, as the desk's list does (ring: not opened, grey disc: opened,
// blue disc: the one shown); a node is a tap to that file.
describe('EvidenceReader on the phone: the lane of files', () => {
  it('draws a node per file, marks the one shown and the ones opened, and says so in words', () => {
    const html = renderToStaticMarkup(
      <EvidenceReader
        evidence={files}
        at={1}
        onAt={noop}
        phone
        seen={new Set([files[0]?.id ?? 0, files[1]?.id ?? 0])}
      />,
    );
    const nodes = [...html.matchAll(/<button[^>]*class="ev-node"[^>]*>/g)].map((m) => m[0]);
    expect(nodes).toHaveLength(3);
    expect(nodes[0]).toContain('data-seen="true"');
    expect(nodes[0]).not.toContain('aria-current');
    expect(nodes[1]).toContain('aria-current="true"');
    expect(nodes[2]).not.toContain('data-seen');
    // A node says which file it is, for a reader that sees no lane.
    expect(nodes[2]).toContain('aria-label="3 · grabacion.webm"');
  });

  it('draws no lane for one file, nor on the desk, which has its own list', () => {
    expect(
      renderToStaticMarkup(<EvidenceReader evidence={[shot]} at={0} onAt={noop} phone />),
    ).not.toContain('ev-lane');
    expect(
      renderToStaticMarkup(<EvidenceReader evidence={files} at={0} onAt={noop} />),
    ).not.toContain('ev-lane');
  });
});

describe('ReaderPane: the desk reader', () => {
  const parts = new Map([
    ['evideo', 'Grabación'],
    ['estrip', 'Tira de fotogramas'],
  ]);
  const marks = new Map<number, 'new' | 'changed' | 'same'>([
    [shot.id, 'new'],
    [video.id, 'same'],
  ]);

  it('lists every file with its part, its mark and whether you opened it', () => {
    const html = renderToStaticMarkup(
      <ReaderPane
        evidence={files}
        at={1}
        onAt={noop}
        parts={parts}
        marks={marks}
        seen={new Set([shot.id, video.id])}
      />,
    );
    expect(html).toContain('Grabación');
    expect(html).toContain('Tira de fotogramas');
    expect(html.match(/rd-file/g)?.length).toBe(3);
    expect(html).toMatch(/aria-current="true"[^>]*>[\s\S]*?grabacion\.webm/);
    expect(html).toContain('>new<');
    expect(html).toContain('>same<');
    expect(html.match(/data-seen="true"/g)?.length).toBe(2);
    expect(html).toContain('2 of 3');
  });

  it('marks the files that hold notes, with how many (DR3-14)', () => {
    const html = renderToStaticMarkup(
      <ReaderPane
        evidence={files}
        at={0}
        onAt={noop}
        seen={new Set()}
        noted={new Map([[video.id, 2]])}
      />,
    );
    expect(html.match(/class="rd-notes"/g)?.length).toBe(1);
    expect(html).toMatch(/grabacion\.webm[\s\S]*?class="rd-notes">2 notes</);
  });

  // p3 leftover: a line of the inline diff opened the reader with the line picked, but the focus
  // stayed on the file list, so what the person typed next went nowhere.
  it('puts the focus in the note box when it opens to write on a line, and on the file otherwise', () => {
    const note = { onSend: async () => true };
    const pane = (write: boolean) =>
      renderToStaticMarkup(
        <ReaderPane
          evidence={files}
          at={0}
          onAt={noop}
          seen={new Set()}
          note={note}
          start={{ line: 1, quote: 'x' }}
          write={write}
        />,
      );
    expect(pane(true)).toMatch(/<textarea[^>]*data-autofocus=""/);
    expect(pane(true)).not.toMatch(/class="rd-file"[^>]*data-autofocus/);
    expect(pane(false)).not.toMatch(/<textarea[^>]*data-autofocus/);
    expect(pane(false)).toMatch(/class="rd-file"[^>]*data-autofocus=""/);
  });

  // D-2a7764: round 2 handed «despues.png» again and the reader listed both under the same name, the
  // old one first or last by luck: the one on screen was the version already changed. Each file
  // says the round it was handed in whenever the files come from more than one.
  it('says the round of each file when they come from more than one, even with the same name', () => {
    const old = piece('image', 'despues.png', 'image/png', 'eshot');
    const now = piece('image', 'despues.png', 'image/png', 'eshot');
    const html = (rounds: Map<number, number>) =>
      renderToStaticMarkup(
        <ItemReview.Provider value={{ roundOf: rounds }}>
          <ReaderPane evidence={[old, now]} at={1} onAt={noop} seen={new Set()} />
        </ItemReview.Provider>,
      );

    const two = html(
      new Map([
        [old.id, 1],
        [now.id, 2],
      ]),
    );
    expect(two).toMatch(/despues\.png[\s\S]*?round 1/);
    expect(two).toMatch(/round 1[\s\S]*despues\.png[\s\S]*?round 2/);
    // The bar names the round of the file shown too.
    expect(two).toMatch(/ev-reader-name[^>]*>despues\.png[\s\S]*?round 2/);

    // One round only: nothing to tell apart, nothing said.
    expect(
      html(
        new Map([
          [old.id, 1],
          [now.id, 1],
        ]),
      ),
    ).not.toContain('round 1');
  });

  it('names a file with no part by its kind', () => {
    const html = renderToStaticMarkup(
      <ReaderPane evidence={[strip, shot]} at={0} onAt={noop} seen={new Set()} />,
    );
    expect(html).toContain('recording');
    expect(html).toContain('image');
  });
});
