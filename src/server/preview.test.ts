import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addCollection } from '../app/collections.ts';
import { attachEvidence } from '../app/evidence.ts';
import { sweepFacts } from '../app/facts.ts';
import { findTools } from '../app/facts-tools.ts';
import { createItem } from '../app/items.ts';
import type { Project } from '../app/project.ts';
import { memoryContext, projectOf } from '../app/testing.ts';
import { bigDiff, gifBytes, pngBytes } from '../core/facts-testing.ts';
import type { Actor } from '../core/item.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

const bot: Actor = { kind: 'agent', name: 'claude' };
const real = findTools({ ...process.env, OTEA_FACTS_TOOLS: undefined });
const withFfmpeg = real.ffmpeg === undefined ? it.skip : it;

describe('GET /api/evidence/:id/preview and the diff in its parsed form', () => {
  let project: Project;
  let server: OteaServer;

  const get = (path: string, headers: Record<string, string> = {}) =>
    Promise.resolve(
      server.app.request(`/p/memory-aaaaaa/api${path}`, {
        headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE, ...headers },
      }),
    );
  const attach = (name: string, content: Buffer | string) => {
    const path = join(project.root, name);
    writeFileSync(path, content);
    return attachEvidence(project, { id: 'TASKS-1', path, actor: bot, channel: 'cli' });
  };

  beforeEach(() => {
    project = projectOf(mkdtempSync(join(tmpdir(), 'otea-preview-api-')), memoryContext());
    addCollection(project, { name: 'tasks' });
    createItem(project, {
      collection: 'tasks',
      title: 'Crash',
      fields: { description: 'Details' },
      actor: bot,
    });
    server = createServer(project, { token: TOKEN });
  });
  afterEach(() => {
    server.close();
    project.db.close();
    rmSync(project.root, { recursive: true, force: true, maxRetries: 10 });
  });

  describe('the preview', () => {
    withFfmpeg(
      'serves the smallest width made that is at least the one asked, in WebP, cached by etag',
      async () => {
        const { id } = attach('page.png', pngBytes(1500, 900));
        await sweepFacts(project, { tools: real });

        const small = await get(`/evidence/${id}/preview?w=300`);
        expect(small.status).toBe(200);
        expect(small.headers.get('content-type')).toBe('image/webp');
        const bytes = Buffer.from(await small.arrayBuffer());
        expect(bytes.subarray(0, 4).toString()).toBe('RIFF');
        const medium = await get(`/evidence/${id}/preview?w=500`);
        expect(Buffer.from(await medium.arrayBuffer()).length).toBeGreaterThan(bytes.length);
        // Above what was made, the widest.
        const wide = await get(`/evidence/${id}/preview?w=5000`);
        expect(wide.status).toBe(200);

        const etag = small.headers.get('etag') ?? '';
        expect(etag).toContain('memory-aaaaaa');
        const again = await get(`/evidence/${id}/preview?w=300`, { 'if-none-match': etag });
        expect(again.status).toBe(304);
      },
    );

    withFfmpeg('serves the frames of a GIF', async () => {
      const { id } = attach('loader.gif', gifBytes(5, { size: 40 }));
      await sweepFacts(project, { tools: real });
      expect((await get(`/evidence/${id}/preview?frame=3`)).status).toBe(200);
      expect((await get(`/evidence/${id}/preview?frame=6`)).status).toBe(404);
      expect((await get(`/evidence/${id}/preview?frame=0`)).status).toBe(400);
    });

    it('says plainly that none was made, and refuses what is not a number', async () => {
      const { id } = attach('page.png', pngBytes(1500, 900));
      // Still to make, then made with no tool: the page shows the file itself.
      expect((await get(`/evidence/${id}/preview?w=300`)).status).toBe(404);
      await sweepFacts(project, { tools: {} });
      expect((await get(`/evidence/${id}/preview?w=300`)).status).toBe(404);
      expect((await get(`/evidence/${id}/preview?w=wide`)).status).toBe(400);
      expect((await get(`/evidence/${id}/preview?frame=1&page=1`)).status).toBe(400);
      expect((await get('/evidence/999/preview')).status).toBe(404);
    });

    it('is for the signed-in desk, like the file', async () => {
      const { id } = attach('page.png', pngBytes(1500, 900));
      const response = await server.app.request(`/p/memory-aaaaaa/api/evidence/${id}/preview`, {
        headers: { host: LOCAL_HOST },
      });
      expect(response.status).toBe(401);
    });
  });

  describe('a diff in its parsed form', () => {
    type Page = {
      total: number;
      additions: number;
      generated: number;
      from: number;
      limit: number;
      files: { path: string; generated: boolean; why?: string; patch?: unknown[] }[];
    };
    const page = async (query: string, id: number) =>
      (await (await get(`/evidence/${id}/file?format=json&${query}`)).json()) as Page;

    it('pages a hundred files by file and says the generated ones, by name and by .gitattributes', async () => {
      // The repository's own file, as committed: the page reads what the commit says, from the facts.
      const git = (...args: string[]) =>
        execFileSync('git', ['-C', project.root, ...args], { windowsHide: true });
      git('init', '-q');
      git('config', 'user.email', 'a@b.c');
      git('config', 'user.name', 'a');
      writeFileSync(join(project.root, '.gitattributes'), 'src/f2.ts linguist-generated\n');
      git('add', '.gitattributes');
      git('commit', '-q', '-m', 'attributes');
      const { id } = attach('changes.diff', bigDiff(100, ['package-lock.json', 'dist/app.min.js']));
      await sweepFacts(project, { tools: { git: real.git as string } });

      const first = await page('limit=30', id);
      expect(first).toMatchObject({ total: 102, additions: 102, generated: 3, from: 0, limit: 30 });
      expect(first.files).toHaveLength(30);
      expect(first.files[0]?.patch).toHaveLength(1);
      expect(first.files[1]).toMatchObject({
        path: 'src/f2.ts',
        generated: true,
        why: 'attributes',
      });

      const last = await page('from=90&limit=30', id);
      expect(last.files.map((file) => file.path).slice(-2)).toEqual([
        'package-lock.json',
        'dist/app.min.js',
      ]);
      expect(last.files.at(-2)).toMatchObject({ generated: true, why: 'lockfile' });
      expect(last.files).toHaveLength(12);

      const index = await page('hunks=0&limit=1000', id);
      expect(index.files).toHaveLength(102);
      expect(index.files[0]).not.toHaveProperty('patch');
    });

    it('is cached by etag, and refuses what is not a diff or a number', async () => {
      const diff = attach('changes.diff', bigDiff(3));
      const other = attach('notes.txt', 'hello');
      const first = await get(`/evidence/${diff.id}/file?format=json`);
      const etag = first.headers.get('etag') ?? '';
      expect(
        (await get(`/evidence/${diff.id}/file?format=json`, { 'if-none-match': etag })).status,
      ).toBe(304);
      expect((await get(`/evidence/${other.id}/file?format=json`)).status).toBe(400);
      expect((await get(`/evidence/${diff.id}/file?format=json&limit=0`)).status).toBe(400);
      // Without format it is the file as it was.
      expect((await get(`/evidence/${diff.id}/file`)).headers.get('content-type')).toContain(
        'text/plain',
      );
    });
  });
});
