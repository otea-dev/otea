import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memoryContext, projectOf } from '../app/testing.ts';
import { insertProjectIdentity } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { anonymous, request, TOKEN } from './testing.ts';

// The pictures the assistant puts in its answer are served from the project's folder, and nothing
// else of the computer is.
describe('a picture of the project', () => {
  let base: string;
  let root: string;
  let server: OteaServer;

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'otea-picture-'));
    root = join(base, 'project');
    for (const folder of ['docs', '.otea/tmp', '.git', 'sub'])
      mkdirSync(join(root, folder), { recursive: true });
    mkdirSync(join(base, 'outside'));
    const put = (path: string, text = 'x') => writeFileSync(join(base, path), text);
    put('project/docs/shot.png');
    put('project/docs/words.png', 'just text');
    put('project/docs/drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
    put('project/.otea/tmp/made.jpg');
    put('project/.otea/secret.png');
    put('project/.git/kept.png');
    put('project/.env', 'KEY=1');
    put('project/docs/notes.txt');
    put('project/docs/huge.png', 'x'.repeat(10 * 1024 * 1024 + 1));
    put('outside/far.png');
    symlinkSync(join(base, 'outside'), join(root, 'sub', 'out'), 'junction');
    const context = memoryContext();
    const project = projectOf(root, context);
    insertProjectIdentity(project.db, project.identity);
    server = createServer(project, { token: TOKEN });
  });
  afterAll(() => {
    server.close();
    rmSync(base, { recursive: true, force: true, maxRetries: 10 });
  });

  const path = (of: string) =>
    `/p/memory-aaaaaa/api/assistant/picture?path=${encodeURIComponent(of)}`;
  const get = (of: string) => request(server, path(of));

  it('serves a picture inside the project, by a path relative to it or absolute', async () => {
    for (const each of [
      'docs/shot.png',
      join(root, 'docs', 'shot.png'),
      'docs/words.png',
      '.otea/tmp/made.jpg',
    ]) {
      const response = await get(each);
      expect(response.status, each).toBe(200);
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('content-type')).toMatch(/^image\//);
    }
    const drawing = await get('docs/drawing.svg');
    expect(drawing.headers.get('content-security-policy')).toBe(
      "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    );
  });

  it('serves nothing that ends outside it, is kept by git or Otea, or is no picture', async () => {
    for (const each of [
      '../outside/far.png',
      join(base, 'outside', 'far.png'),
      'sub/out/far.png',
      '.git/kept.png',
      '.otea/secret.png',
      '.env',
      'docs/notes.txt',
      'docs/huge.png',
      'docs',
      'docs/none.png',
      '',
    ]) {
      expect((await get(each)).status, each).toBe(404);
    }
    expect((await anonymous(server, path('docs/shot.png'))).status).toBe(401);
  });
});
