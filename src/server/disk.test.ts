import {
  closeSync,
  existsSync,
  ftruncateSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addCollection } from '../app/collections.ts';
import { pairDevice } from '../app/devices.ts';
import { evidenceFile } from '../app/evidence.ts';
import { attachFiles } from '../app/intake.ts';
import { createItem } from '../app/items.ts';
import { initProject, type Project } from '../app/project.ts';
import { tempGitRepo } from '../cli/testing.ts';
import type { DiskView } from '../core/disk.ts';
import { type EvidenceRecord, updateItemState } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

// Freeing disk space on the desk, over the real server: the signed-in browser reads and chooses, a
// paired phone does neither, and a freed file answers that it was freed, never that it is missing.

const DESK = '192.168.1.24';
const you = { kind: 'human' as const, name: 'fede' };
// Long ago: whatever time is chosen has passed.
const long = () => '2025-01-01T00:00:00.000Z';

describe('disk space on the desk', () => {
  let home: string;
  let repo: ReturnType<typeof tempGitRepo>;
  let project: Project;
  let server: OteaServer;
  let phone: string;
  let file: EvidenceRecord;

  const call = (path: string, from: 'desk' | 'phone' = 'desk', body?: unknown) => {
    const host = from === 'desk' ? LOCAL_HOST : `${DESK}:4400`;
    return Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}${path}`,
        {
          method: body === undefined ? 'GET' : 'POST',
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          headers: {
            host,
            origin: `http://${host}`,
            cookie: from === 'desk' ? SESSION_COOKIE : phone,
            'content-type': 'application/json',
          },
        },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : '192.168.1.50' } } },
      ),
    );
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-space-home-'));
    repo = tempGitRepo();
    const env = { OTEA_HOME: home };
    project = initProject(repo.dir, {}, env);
    addCollection(project, { name: 'tasks' });
    const { id } = createItem(
      project,
      {
        collection: 'tasks',
        title: 'A task',
        fields: { description: 'Now' },
        actor: you,
        channel: 'ui',
      },
      long,
    );
    [file] = attachFiles(
      project,
      { id, actor: you, channel: 'ui' },
      [{ filename: 'shot.png', bytes: Buffer.from('a picture') }],
      long,
    ) as [EvidenceRecord];
    updateItemState(project.db, id, 'done', long());
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] }, env });
    phone = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });

  afterEach(() => {
    server.close();
    project.db.close();
    repo.remove();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  it('serves no stored file that is not the one handed in, and the page says which', async () => {
    writeFileSync(evidenceFile(project.dataDir, file.sha256), 'another picture');

    for (const route of ['file', 'preview']) {
      const refused = await call(`/api/evidence/${file.id}/${route}`);
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
        'file_changed',
      );
    }
    const page = (await (await call(`/api/items/${file.itemId}`)).json()) as {
      evidence: EvidenceRecord[];
    };
    expect(page.evidence[0]?.changed).toBe(true);
  });

  it('shows what a choice would free, takes it to the trash, and gives it back', async () => {
    const before = (await (await call('/api/project/space')).json()) as DiskView;
    expect(before).toMatchObject({ available: true, after: 'never' });
    expect(before.plans[30]).toMatchObject({ items: 1, files: 1, bytes: 'a picture'.length });

    const done = await call('/api/project/space', 'desk', { after: 30 });
    expect(await done.json()).toMatchObject({
      after: 30,
      now: { trashed: { files: 1, bytes: 'a picture'.length } },
      freed: { files: 0 },
      trash: { files: 1 },
    });
    expect(existsSync(evidenceFile(project.dataDir, file.sha256))).toBe(false);
    for (const route of ['file', 'preview']) {
      const gone = await call(`/api/evidence/${file.id}/${route}`);
      expect(gone.status).toBe(410);
      expect(((await gone.json()) as { error: { code: string } }).error.code).toBe('file_freed');
    }

    const back = await call('/api/project/space/restore', 'desk', { evidence: file.id });
    expect(await back.json()).toMatchObject({ trash: { files: 0 }, restored: { files: 1 } });
    expect((await call(`/api/evidence/${file.id}/file`)).status).toBe(200);
  });

  it('is not a paired phone’s to read, to choose or to bring back from', async () => {
    expect((await call('/api/project/space', 'phone')).status).toBe(403);
    expect((await call('/api/project/space', 'phone', { after: 30 })).status).toBe(403);
    const restore = await call('/api/project/space/restore', 'phone', { evidence: file.id });
    expect(restore.status).toBe(403);
    expect(existsSync(evidenceFile(project.dataDir, file.sha256))).toBe(true);
  });

  it('says this project passed a gigabyte, until it was told or a time was chosen', async () => {
    // A file of 1.1 GB that takes no room to write.
    const filler = openSync(join(project.dataDir, 'filler.bin'), 'w');
    ftruncateSync(filler, 1_100_000_000);
    closeSync(filler);
    const big = async () =>
      ((await (await call('/api/guide')).json()) as { big?: boolean }).big === true;
    expect(await big()).toBe(true);
    await call('/api/guide/seen', 'desk', { id: 'space' });
    expect(await big()).toBe(false);
    rmSync(join(project.dataDir, 'filler.bin'));
  });
});
