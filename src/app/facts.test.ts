import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FactsKind, factsKindOf } from '../core/facts.ts';
import {
  bigDiff,
  gifBytes,
  jpegHeader,
  mp4Boxes,
  pdfBytes,
  pngBytes,
} from '../core/facts-testing.ts';
import type { Actor } from '../core/item.ts';
import { selectFacts } from '../store/facts.ts';
import { selectEvidence } from '../store/queries.ts';
import { captureToBandeja } from './bandeja.ts';
import { addCollection } from './collections.ts';
import { attachEvidence, evidenceFile } from './evidence.ts';
import { adoptFacts, factsOf, previewFiles, stopFacts, sweepFacts } from './facts.ts';
import { findTools, runTool, type Tools } from './facts-tools.ts';
import { createItem } from './items.ts';
import { useRunner } from './previews.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';

const bot: Actor = { kind: 'agent', name: 'quill' };
const real = findTools({ ...process.env, OTEA_FACTS_TOOLS: undefined });
const withFfmpeg = real.ffmpeg === undefined ? it.skip : it;
const withGit = real.git === undefined ? it.skip : it;
const withPoppler = real.pdftoppm === undefined ? it.skip : it;
const NONE: Tools = {};

// What a file says of itself when it is attached, and what is made of it in the background: the facts
// the hand-in carries for each file, with their state.
describe('the facts of a file attached', () => {
  let root: string;
  let project: Project;

  const attach = (name: string, content: Buffer | string) => {
    const path = join(root, name);
    writeFileSync(path, content);
    return attachEvidence(project, { id: 'TASKS-1', path, actor: bot, channel: 'cli' });
  };
  const entryOf = (filename: string) => {
    const found = selectEvidence(project.db, 'TASKS-1').find(
      (entry) => entry.filename === filename,
    );
    if (!found) throw new Error(`${filename} is not attached`);
    return found;
  };
  const kindOf = (filename: string): FactsKind => factsKindOf(entryOf(filename).kind, filename);
  const shaOf = (filename: string) => entryOf(filename).sha256;
  const factsIn = (filename: string) => factsOf(project, shaOf(filename), kindOf(filename));
  const settle = (tools: Tools = NONE) => sweepFacts(project, { tools });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-facts-'));
    project = projectOf(root, memoryContext());
    addCollection(project, { name: 'tasks' });
    createItem(project, {
      collection: 'tasks',
      title: 'Crash',
      fields: { description: 'Details' },
      actor: bot,
    });
  });
  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  it('makes nothing from a stored file that changed, and reads it once it is put right', async () => {
    attach('page.png', pngBytes(1500, 900));
    const stored = evidenceFile(project.dataDir, shaOf('page.png'));
    writeFileSync(stored, pngBytes(10, 10));
    await settle();
    expect(factsIn('page.png')).toMatchObject({
      state: 'failed',
      why: expect.stringMatching(/changed/),
    });

    attach('page.png', pngBytes(1500, 900));
    await settle();
    expect(factsIn('page.png')).toMatchObject({ state: 'ready', width: 1500 });
  });

  it('reads it again where the same bytes sent in a note put it right', async () => {
    attach('page.png', pngBytes(1500, 900));
    writeFileSync(evidenceFile(project.dataDir, shaOf('page.png')), pngBytes(10, 10));
    await settle();
    expect(factsIn('page.png')).toMatchObject({ state: 'failed' });

    const files = [{ filename: 'page.png', bytes: pngBytes(1500, 900) }];
    captureToBandeja(project, { text: '', files });
    await settle();
    expect(factsIn('page.png')).toMatchObject({ state: 'ready', width: 1500 });
  });

  it('gives a picture its size and density at once, from its header, and nothing else is read yet', () => {
    attach('page.png', pngBytes(1500, 900, { dpi: 144 }));
    attach('manual.pdf', pdfBytes(4));
    expect(factsIn('page.png')).toEqual({
      state: 'pending',
      width: 1500,
      height: 900,
      density: { x: 144, y: 144 },
    });
    // The rest waits for the background: nothing of a PDF is read in the attach's write.
    expect(factsIn('manual.pdf')).toEqual({ state: 'pending' });
  });

  it('writes nothing but a pending row inside the attach transaction', () => {
    const rows = () => project.db.prepare('SELECT state, facts FROM evidence_facts').all();
    // A statement that would show what was parsed in the write: the row is empty when the transaction ends.
    attach('table.csv', 'a,b\n1,2\n');
    expect(rows()).toEqual([{ state: 'pending', facts: '{}' }]);
  });

  it('gives a JPEG, a GIF, a recording and a PDF what their bytes say, made in the background', async () => {
    attach('photo.jpg', jpegHeader(2000, 1000, 72));
    attach('loader.gif', gifBytes(6, { size: 8, delay: 20 }));
    attach('clip.mp4', mp4Boxes({ width: 640, height: 360, seconds: 4, frames: 100 }));
    attach('manual.pdf', pdfBytes(4));
    await settle();
    expect(factsIn('photo.jpg')).toMatchObject({
      width: 2000,
      height: 1000,
      density: { x: 72, y: 72 },
    });
    expect(factsIn('loader.gif')).toMatchObject({ width: 8, frames: 6, duration: 1.2, loops: 0 });
    expect(factsIn('clip.mp4')).toMatchObject({
      duration: 4,
      fps: 25,
      frames: 100,
      width: 640,
      height: 360,
    });
    expect(factsIn('manual.pdf')).toMatchObject({
      pages: 4,
      pageSize: { width: 595, height: 842 },
    });
  });

  it('gives a table, a JSON, a diff and a diagram their shape', async () => {
    attach('prices.csv', 'sku,price\na1,3\na2,4\n');
    attach('config.json', '{"a":{"b":[1,2]},"c":1}');
    attach('changes.diff', bigDiff(100, ['package-lock.json']));
    attach('flow.mmd', 'flowchart LR\n  a[Start] --> b[End]\n');
    attach('broken.mmd', 'sequenceDiagram\n  a->>b: hi\n');
    await settle();
    expect(factsIn('prices.csv')).toMatchObject({
      state: 'ready',
      table: { records: 3, columns: 2, firstRow: ['sku', 'price'] },
    });
    expect(factsIn('config.json')).toMatchObject({
      state: 'ready',
      json: { type: 'object', length: 2, depth: 3, valid: true },
    });
    expect(factsIn('changes.diff')).toMatchObject({
      state: 'ready',
      diff: { files: 101, additions: 101, deletions: 101, generated: 1 },
    });
    expect(factsIn('flow.mmd')).toMatchObject({
      state: 'ready',
      diagram: { source: 'mermaid', parses: true, nodes: 2, edges: 1, direction: 'LR' },
    });
    // The source stays the source: what the product's parser cannot draw is said, not run.
    expect(factsIn('broken.mmd')).toMatchObject({
      state: 'ready',
      diagram: { source: 'mermaid', parses: false },
    });
  });

  it('never refuses an attach for what it could not read, and says why', async () => {
    attach('shot.png', 'png-before');
    attach('odd.csv', '');
    await settle();
    expect(factsIn('shot.png')).toMatchObject({ state: 'failed' });
    expect(factsIn('shot.png').why).toMatch(/no PNG, JPEG, GIF or WebP/);
    expect(factsIn('odd.csv')).toMatchObject({ state: 'failed', why: 'it has no rows' });
  });

  it('reads the same bytes once for a kind, and once more where the name makes them another kind', async () => {
    attach('a.png', pngBytes(1500, 900));
    attach('b.png', pngBytes(1500, 900));
    expect(project.db.prepare('SELECT COUNT(*) AS n FROM evidence_facts').get()).toEqual({ n: 1 });
    // The same bytes named .gif are read as a GIF: another row, never the picture's answer.
    writeFileSync(join(root, 'c.gif'), pngBytes(1500, 900));
    attachEvidence(project, {
      id: 'TASKS-1',
      path: join(root, 'c.gif'),
      caption: 'the same bytes as a GIF',
      actor: bot,
      channel: 'cli',
    });
    await settle();
    expect(factsIn('a.png')).toMatchObject({ state: 'ready', width: 1500 });
    expect(factsIn('c.gif')).toMatchObject({ state: 'ready', width: 1500 });
    expect(project.db.prepare('SELECT COUNT(*) AS n FROM evidence_facts').get()).toEqual({ n: 2 });
  });

  it('leaves a text over its limit read in part, and says so', async () => {
    const rows = Array.from({ length: 900_000 }, (_, n) => `id${n},name number ${n},${n}`).join(
      '\n',
    );
    attach('big.csv', `id,name,n\n${rows}\n`);
    await settle();
    const facts = factsIn('big.csv');
    expect(facts).toMatchObject({ state: 'ready', table: { columns: 3, partial: true } });
    expect(facts.table?.records).toBeLessThan(900_001);
  });

  it('does not hand a tool a picture over 64 megapixels, and says why in the facts', async () => {
    // Only the header says it is 72 MP; nothing of that size is made.
    const huge = pngBytes(1, 1);
    huge.writeUInt32BE(9000, 16);
    huge.writeUInt32BE(8000, 20);
    attach('huge.png', huge);
    await settle(real);
    expect(factsIn('huge.png')).toMatchObject({ width: 9000, height: 8000 });
    expect(factsIn('huge.png').skipped).toMatch(/72 megapixels/);
    expect(factsIn('huge.png')).not.toHaveProperty('previews');
  });

  describe("a diff and the repository's .gitattributes", () => {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });

    withGit('decides generated from the commit, never from the working folder', async () => {
      git('init', '-q');
      git('config', 'user.email', 'a@b.c');
      git('config', 'user.name', 'a');
      writeFileSync(join(root, '.gitattributes'), 'src/f1.ts linguist-generated\n');
      git('add', '.gitattributes');
      git('commit', '-q', '-m', 'attributes');
      // The working file an agent changed afterwards says every file is generated: it is not read.
      writeFileSync(join(root, '.gitattributes'), 'src/** linguist-generated\n');
      attach('changes.diff', bigDiff(3));
      await settle({ git: real.git as string });
      expect(factsIn('changes.diff')).toMatchObject({
        diff: { files: 3, generated: 1, source: 'HEAD' },
      });
    });

    withGit('says none when the checkout is no repository', async () => {
      writeFileSync(join(root, '.gitattributes'), 'src/** linguist-generated\n');
      attach('changes.diff', bigDiff(3));
      await settle({ git: real.git as string });
      expect(factsIn('changes.diff')).toMatchObject({
        diff: { files: 3, generated: 0, source: 'none' },
      });
    });
  });

  describe('a row that took its worker down', () => {
    it('is left failed after a few tries, never taken for ever', async () => {
      attach('page.png', pngBytes(1500, 900));
      // Taken three times and never finished: the worker died each time.
      project.db.exec(
        "UPDATE evidence_facts SET state = 'working', tries = 3, started_at = '2000-01-01T00:00:00.000Z', worker = 'gone'",
      );
      await settle();
      expect(factsIn('page.png')).toMatchObject({ state: 'failed' });
      expect(factsIn('page.png').why).toMatch(/took the process down or ran out of time/);
      expect(await settle()).toBe(0);
    });

    it('goes back to waiting when the server that was making it stops', async () => {
      attach('page.png', pngBytes(1500, 900));
      let stopped = false;
      useRunner(async () => {
        stopFacts(project);
        stopped = true;
        return { ok: false, why: 'killed' };
      });
      try {
        await settle({ ffmpeg: 'ffmpeg' });
      } finally {
        useRunner(undefined);
      }
      expect(stopped).toBe(true);
      expect(selectFacts(project.db, shaOf('page.png'), 'image')).toMatchObject({
        state: 'pending',
        tries: 0,
      });
    });
  });

  describe('without the tools', () => {
    it('says plainly what is missing and keeps every fact it has', async () => {
      attach('page.png', pngBytes(1500, 900));
      attach('loader.gif', gifBytes(3));
      attach('manual.pdf', pdfBytes(2));
      expect(await settle()).toBe(3);
      expect(factsIn('page.png')).toEqual({
        state: 'ready',
        width: 1500,
        height: 900,
        missing: ['ffmpeg'],
      });
      expect(factsIn('loader.gif')).toMatchObject({
        state: 'ready',
        frames: 3,
        missing: ['ffmpeg'],
      });
      expect(factsIn('manual.pdf')).toMatchObject({
        state: 'ready',
        pages: 2,
        missing: ['pdftoppm'],
      });
      expect(factsIn('page.png')).not.toHaveProperty('previews');
    });

    it('makes the file again when a tool that was missing is there, a PDF for either renderer', async () => {
      attach('page.png', pngBytes(1500, 900));
      attach('manual.pdf', pdfBytes(2));
      await settle();
      adoptFacts(project, NONE);
      expect(factsIn('page.png').state).toBe('ready');
      adoptFacts(project, { ffmpeg: 'ffmpeg' });
      expect(factsIn('page.png').state).toBe('pending');
      expect(factsIn('manual.pdf').state).toBe('ready');
      adoptFacts(project, { mutool: 'mutool' });
      expect(factsIn('manual.pdf').state).toBe('pending');
    });

    it('says a recording it cannot read has no length, and that ffprobe is missing', async () => {
      attach('clip.webm', Buffer.concat([Buffer.from('1A45DFA3', 'hex'), Buffer.alloc(16)]));
      await settle();
      expect(factsIn('clip.webm')).toMatchObject({ state: 'failed', missing: ['ffprobe'] });
    });
  });

  describe('a PDF with a renderer', () => {
    // A stand-in for pdftoppm: one PNG of the width asked for each page of the file (three), named as
    // pdftoppm names them.
    const pdftoppm: typeof runTool = async (_file, args) => {
      const width = Number(args[args.indexOf('-scale-to-x') + 1]);
      const last = Number(args[args.indexOf('-l') + 1]);
      const prefix = args.at(-1) as string;
      for (let page = 1; page <= Math.min(3, last); page++) {
        writeFileSync(`${prefix}-${String(page).padStart(2, '0')}.png`, pngBytes(width, 8));
      }
      return { ok: true, stdout: Buffer.alloc(0) };
    };
    afterEach(() => useRunner(undefined));

    it('keeps the pages the renderer made as PNG where there is no ffmpeg, and counts them when the file would not say', async () => {
      useRunner(pdftoppm);
      attach('manual.pdf', pdfBytes(3));
      attach(
        'packed.pdf',
        Buffer.from('%PDF-1.5\n1 0 obj\n<< /Type /ObjStm >>\nstream\n\nendstream\nendobj\n'),
      );
      await settle({ pdftoppm: 'pdftoppm' });
      expect(factsIn('manual.pdf')).toMatchObject({
        state: 'ready',
        pages: 3,
        previews: { type: 'png', pages: { made: 3, widths: [320, 640, 1280] } },
        missing: ['ffmpeg'],
      });
      expect(previewFiles(project.dataDir, shaOf('manual.pdf'), 'pdf')).toContain(
        'page-3-w1280.png',
      );
      // A file that keeps its objects packed says no count in its text: the renderer's own is told.
      expect(factsIn('packed.pdf')).toMatchObject({ state: 'ready', pages: 3 });
    });

    withFfmpeg('turns the pages to WebP when ffmpeg is there', async () => {
      useRunner((file, args, timeout) =>
        file === 'pdftoppm' ? pdftoppm(file, args, timeout) : runTool(file, args, timeout),
      );
      attach('manual.pdf', pdfBytes(3));
      await settle({ ...real, pdftoppm: 'pdftoppm' });
      expect(factsIn('manual.pdf')).toMatchObject({
        previews: { type: 'webp', pages: { made: 3 } },
      });
      expect(previewFiles(project.dataDir, shaOf('manual.pdf'), 'pdf')).toContain(
        'page-2-w640.webp',
      );
    });

    withPoppler('renders the pages of a real PDF with the real pdftoppm', async () => {
      attach('manual.pdf', pdfBytes(3));
      await settle(real);
      expect(factsIn('manual.pdf')).toMatchObject({
        state: 'ready',
        pages: 3,
        previews: { pages: { made: 3 } },
      });
    });
  });

  describe('files stored before the facts', () => {
    it('are given their rows, by what each one is read as, and made like any other', async () => {
      attach('page.png', pngBytes(1500, 900));
      project.db.exec('DELETE FROM evidence_facts');
      expect(factsIn('page.png').state).toBe('pending');
      adoptFacts(project, NONE);
      await settle();
      expect(factsIn('page.png')).toMatchObject({
        state: 'ready',
        width: 1500,
        missing: ['ffmpeg'],
      });
    });
  });

  describe('with ffmpeg', () => {
    withFfmpeg(
      'makes a picture at the widths under its own, never above, and a tall one only as tall as a WebP can be',
      async () => {
        attach('page.png', pngBytes(1500, 900, { dpi: 144 }));
        attach('tall.png', pngBytes(900, 20_000));
        await settle(real);
        expect(factsIn('page.png')).toMatchObject({
          state: 'ready',
          previews: { widths: [320, 640, 1280], type: 'webp' },
        });
        // 900 x 20000 at 640 is 14 222 high; at 1280 it would not fit a WebP (and is over its own width).
        expect(factsIn('tall.png')).toMatchObject({
          state: 'ready',
          previews: { widths: [320, 640] },
        });
        expect(previewFiles(project.dataDir, shaOf('page.png'), 'image')).toEqual([
          'w1280.webp',
          'w320.webp',
          'w640.webp',
        ]);
      },
    );

    withFfmpeg(
      'takes the frames of a GIF out, and says a file ffmpeg cannot decode failed, with why',
      async () => {
        attach('loader.gif', gifBytes(12, { size: 40, delay: 5 }));
        attach('photo.jpg', jpegHeader(2000, 1000, 72));
        await settle(real);
        expect(factsIn('loader.gif')).toMatchObject({
          state: 'ready',
          frames: 12,
          previews: { frames: { made: 12, width: 40 } },
        });
        // A header with no picture behind it: the attach went through, and the page falls back to the file.
        expect(factsIn('photo.jpg')).toMatchObject({ state: 'failed', width: 2000 });
        expect(factsIn('photo.jpg').why).toMatch(/ffmpeg could not make/);
      },
    );

    withFfmpeg('makes the poster of a recording', async () => {
      const clip = join(root, 'real.mp4');
      execFileSync(
        real.ffmpeg as string,
        [
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc=size=640x360:rate=25',
          '-t',
          '2',
          '-pix_fmt',
          'yuv420p',
          clip,
        ],
        { windowsHide: true },
      );
      attachEvidence(project, { id: 'TASKS-1', path: clip, actor: bot, channel: 'cli' });
      await settle(real);
      expect(factsIn('real.mp4')).toMatchObject({
        state: 'ready',
        duration: 2,
        frames: 50,
        fps: 25,
        previews: { widths: [320, 640], type: 'webp' },
      });
    });

    withFfmpeg('reads a recording ffprobe is told the container of', async () => {
      // A recording whose boxes Otea cannot read (no moov) but whose container the bytes name.
      const clip = join(root, 'frag.mp4');
      mkdirSync(join(root, 'x'), { recursive: true });
      execFileSync(
        real.ffmpeg as string,
        [
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc=size=320x240:rate=10',
          '-t',
          '1',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          'frag_keyframe+empty_moov',
          clip,
        ],
        { windowsHide: true },
      );
      attachEvidence(project, { id: 'TASKS-1', path: clip, actor: bot, channel: 'cli' });
      await settle(real);
      expect(factsIn('frag.mp4')).toMatchObject({ width: 320, height: 240 });
    });
  });
});
