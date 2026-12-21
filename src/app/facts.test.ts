import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  bigDiff,
  gifBytes,
  jpegHeader,
  mp4Boxes,
  pdfBytes,
  pngBytes,
} from '../core/facts-testing.ts';
import type { Actor } from '../core/item.ts';
import { selectEvidence } from '../store/queries.ts';
import { addCollection } from './collections.ts';
import { attachEvidence } from './evidence.ts';
import { adoptFacts, factsOf, previewFiles, sweepFacts } from './facts.ts';
import { findTools, runTool, type Tools } from './facts-tools.ts';
import { createItem } from './items.ts';
import { useRunner } from './previews.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';

const bot: Actor = { kind: 'agent', name: 'quill' };
const real = findTools({ ...process.env, OTEA_FACTS_TOOLS: undefined });
const withFfmpeg = real.ffmpeg === undefined ? it.skip : it;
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
  const shaOf = (filename: string) => {
    const found = selectEvidence(project.db, 'TASKS-1').find(
      (entry) => entry.filename === filename,
    );
    if (!found) throw new Error(`${filename} is not attached`);
    return found.sha256;
  };
  const factsIn = (filename: string) => factsOf(project, shaOf(filename));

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

  it('gives a picture its size and density at once, and waits for its previews while it is big', () => {
    attach('page.png', pngBytes(1500, 900, { dpi: 144 }));
    attach('icon.png', pngBytes(200, 120));
    expect(factsIn('page.png')).toEqual({
      state: 'pending',
      width: 1500,
      height: 900,
      density: { x: 144, y: 144 },
    });
    // A picture small enough to be its own preview has nothing to wait for.
    expect(factsIn('icon.png')).toEqual({ state: 'ready', width: 200, height: 120 });
  });

  it('gives a JPEG, a GIF, a recording and a PDF what their bytes say', () => {
    attach('photo.jpg', jpegHeader(2000, 1000, 72));
    attach('loader.gif', gifBytes(6, { size: 8, delay: 20 }));
    attach('clip.mp4', mp4Boxes({ width: 640, height: 360, seconds: 4, frames: 100 }));
    attach('manual.pdf', pdfBytes(4));
    expect(factsIn('photo.jpg')).toMatchObject({
      width: 2000,
      height: 1000,
      density: { x: 72, y: 72 },
    });
    expect(factsIn('loader.gif')).toMatchObject({
      state: 'pending',
      width: 8,
      frames: 6,
      duration: 1.2,
      loops: 0,
    });
    expect(factsIn('clip.mp4')).toMatchObject({
      state: 'pending',
      duration: 4,
      fps: 25,
      frames: 100,
      width: 640,
      height: 360,
    });
    expect(factsIn('manual.pdf')).toMatchObject({
      state: 'pending',
      pages: 4,
      pageSize: { width: 595, height: 842 },
    });
  });

  it('gives a table, a JSON, a diff and a diagram their shape, ready at once', () => {
    attach('prices.csv', 'sku,price\na1,3\na2,4\n');
    attach('config.json', '{"a":{"b":[1,2]},"c":1}');
    attach('changes.diff', bigDiff(100, ['package-lock.json']));
    attach('flow.mmd', 'flowchart LR\n  a[Start] --> b[End]\n');
    attach('broken.mmd', 'sequenceDiagram\n  a->>b: hi\n');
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

  it("decides a diff's generated files by the repository's own .gitattributes first", () => {
    writeFileSync(
      join(root, '.gitattributes'),
      'src/f1.ts linguist-generated\npackage-lock.json -linguist-generated\n',
    );
    attach('changes.diff', bigDiff(3, ['package-lock.json']));
    expect(factsIn('changes.diff')).toMatchObject({ diff: { files: 4, generated: 1 } });
  });

  it('never refuses an attach for what it could not read, and says why', () => {
    attach('shot.png', 'png-before');
    attach('odd.csv', '');
    expect(factsIn('shot.png')).toMatchObject({ state: 'failed' });
    expect(factsIn('shot.png').why).toMatch(/no PNG, JPEG, GIF or WebP/);
    expect(factsIn('odd.csv')).toMatchObject({ state: 'failed', why: 'it has no rows' });
  });

  it('reads the same file once however many times it is attached', () => {
    attach('a.png', pngBytes(1500, 900));
    attach('b.png', pngBytes(1500, 900));
    const rows = project.db.prepare('SELECT COUNT(*) AS n FROM evidence_facts').get();
    expect(rows).toEqual({ n: 1 });
  });

  it('leaves a big text to the background: pending, then its shape', async () => {
    const rows = Array.from({ length: 120_000 }, (_, n) => `id${n},name ${n},${n}`).join('\n');
    attach('big.csv', `id,name,n\n${rows}\n`);
    expect(factsIn('big.csv')).toEqual({ state: 'pending' });
    await sweepFacts(project, { tools: NONE });
    expect(factsIn('big.csv')).toMatchObject({
      state: 'ready',
      table: { records: 120_001, columns: 3 },
    });
  });

  describe('without the tools', () => {
    it('says plainly what is missing and keeps every fact it has', async () => {
      attach('page.png', pngBytes(1500, 900));
      attach('loader.gif', gifBytes(3));
      attach('manual.pdf', pdfBytes(2));
      expect(await sweepFacts(project, { tools: NONE })).toBe(3);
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

    it('makes the file again when a tool that was missing is there', async () => {
      attach('page.png', pngBytes(1500, 900));
      await sweepFacts(project, { tools: NONE });
      adoptFacts(project, NONE);
      expect(factsIn('page.png').state).toBe('ready');
      adoptFacts(project, { ffmpeg: 'ffmpeg' });
      expect(factsIn('page.png').state).toBe('pending');
    });

    it('gives a recording no ffprobe can read its length from, when the bytes have none', async () => {
      attach('clip.webm', Buffer.from('1A45DFA3', 'hex'));
      await sweepFacts(project, { tools: NONE });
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
      await sweepFacts(project, { tools: { pdftoppm: 'pdftoppm' } });
      expect(factsIn('manual.pdf')).toMatchObject({
        state: 'ready',
        pages: 3,
        previews: { type: 'png', pages: { made: 3, widths: [320, 640, 1280] } },
        missing: ['ffmpeg'],
      });
      expect(previewFiles(project.dataDir, shaOf('manual.pdf'))).toContain('page-3-w1280.png');
      // A file that keeps its objects packed says no count at the attach: the renderer's own is told.
      expect(factsIn('packed.pdf')).toMatchObject({ state: 'ready', pages: 3 });
    });

    withFfmpeg('turns the pages to WebP when ffmpeg is there', async () => {
      useRunner((file, args, timeout) =>
        file === 'pdftoppm' ? pdftoppm(file, args, timeout) : runTool(file, args, timeout),
      );
      attach('manual.pdf', pdfBytes(3));
      await sweepFacts(project, { tools: { ...real, pdftoppm: 'pdftoppm' } });
      expect(factsIn('manual.pdf')).toMatchObject({
        previews: { type: 'webp', pages: { made: 3 } },
      });
      expect(previewFiles(project.dataDir, shaOf('manual.pdf'))).toContain('page-2-w640.webp');
    });
  });

  describe('files stored before the facts', () => {
    it('are given their rows and made like any other', async () => {
      attach('page.png', pngBytes(1500, 900));
      project.db.exec('DELETE FROM evidence_facts');
      expect(factsIn('page.png').state).toBe('pending');
      adoptFacts(project, NONE);
      await sweepFacts(project, { tools: NONE });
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
        const dataDir = project.dataDir;
        attach('page.png', pngBytes(1500, 900, { dpi: 144 }));
        attach('tall.png', pngBytes(900, 20_000));
        await sweepFacts(project, { tools: real });
        expect(factsIn('page.png')).toMatchObject({
          state: 'ready',
          previews: { widths: [320, 640, 1280], type: 'webp' },
        });
        // 900 x 20000 at 640 is 14 222 high, at 1280 it would not fit a WebP (and is over its own width).
        expect(factsIn('tall.png')).toMatchObject({
          state: 'ready',
          previews: { widths: [320, 640] },
        });
        expect(previewFiles(dataDir, shaOf('page.png'))).toEqual([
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
        await sweepFacts(project, { tools: real });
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
      execFileSync(real.ffmpeg as string, [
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
      ]);
      attachEvidence(project, { id: 'TASKS-1', path: clip, actor: bot, channel: 'cli' });
      expect(factsIn('real.mp4')).toMatchObject({
        state: 'pending',
        duration: 2,
        frames: 50,
        fps: 25,
      });
      await sweepFacts(project, { tools: real });
      expect(factsIn('real.mp4')).toMatchObject({
        state: 'ready',
        previews: { widths: [320, 640], type: 'webp' },
      });
    });
  });
});
