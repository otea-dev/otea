import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { evidenceDir, evidenceFile } from '../app/evidence.ts';
import { createItem } from '../app/items.ts';
import type { Project } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { insertEvidence } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// The page of a task carries the boxes of every version of its diagrams, and it is read again at
// each change of the project: it is sent packed.

const kiln = { kind: 'agent' as const, name: 'kiln' };

describe('the answer of a task with many diagrams', () => {
  let dataDir: string;
  let project: Project;
  let server: OteaServer;

  const attach = (filename: string, source: string, at: number) => {
    const sha256 = createHash('sha256').update(source).digest('hex');
    mkdirSync(evidenceDir(dataDir), { recursive: true });
    writeFileSync(evidenceFile(dataDir, sha256), source);
    insertEvidence(project.db, {
      itemId: 'CRI-1',
      role: 'single',
      module: null,
      kind: 'diagram',
      filename,
      contentType: 'text/plain',
      size: source.length,
      sha256,
      caption: null,
      createdAt: `2026-11-17T09:00:${String(at).padStart(2, '0')}.000Z`,
      actor: kiln,
      channel: 'cli',
    });
  };

  const item = async (accepted?: string) => {
    const response = await server.app.request(
      '/p/memory-aaaaaa/api/items/CRI-1',
      {
        headers: {
          host: LOCAL_HOST,
          cookie: SESSION_COOKIE,
          ...(accepted ? { 'accept-encoding': accepted } : {}),
        },
      },
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    );
    expect(response.status).toBe(200);
    return {
      encoding: response.headers.get('content-encoding'),
      body: Buffer.from(await response.arrayBuffer()),
    };
  };

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'otea-weight-'));
    project = { ...memoryProject(), dataDir };
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: creatures(), baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: { kind: 'human', name: 'human' } });
    createItem(project, {
      collection: 'Criaturas',
      title: 'Tortuga',
      fields: { fdesc: 'Lenta' },
      actor: kiln,
      channel: 'cli',
    });
    const nodes = Array.from({ length: 60 }, (_, at) => ({
      id: `service${at}`,
      label: `The service number ${at} of the order flow`,
    }));
    for (let version = 0; version < 5; version++)
      attach(
        `orders.diagram.json`,
        JSON.stringify({ format: 1, title: `v${version}`, nodes }),
        version,
      );
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('is packed for a browser that takes it, and says the same as the plain one', async () => {
    const plain = await item();
    const packed = await item('gzip, deflate, br');

    expect(plain.encoding).toBeNull();
    expect(packed.encoding).toBe('gzip');
    expect(packed.body.length * 4).toBeLessThan(plain.body.length);
    expect(JSON.parse(gunzipSync(packed.body).toString())).toEqual(
      JSON.parse(plain.body.toString()),
    );
  });
});
