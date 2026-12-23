import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attachEvidence, evidenceFile } from '../app/evidence.ts';
import { createItem } from '../app/items.ts';
import { handoffItem } from '../app/next.ts';
import type { Project } from '../app/project.ts';
import { IDENTITY, memoryContext, projectOf, publishAs } from '../app/testing.ts';
import { creatures } from '../core/board/testing.ts';
import type { EvidenceRecord } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

// A file of the round under review that is no longer the one handed in is never approved without the
// person being told: the item says which, and the approval is refused until the page that shows it
// says so.

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 17, 9, 0, tick++)).toISOString();

type Page = {
  state: string;
  transitions: { to: string }[];
  altered?: { id: number; filename: string }[];
};

let root: string;
let project: Project;
let server: OteaServer;
let id: string;
let file: EvidenceRecord;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'otea-approve-'));
  const def = creatures();
  const concept = def.steps[0];
  if (!concept) throw new Error('no step');
  step = concept.id;
  concept.hand = [{ ref: 'eart', req: 'no', fresh: false }];
  concept.groups = [];
  const ctx = memoryContext();
  publishAs(ctx, def, 'bround', now);
  const dataDir = join(root, 'data', IDENTITY.id);
  mkdirSync(dataDir, { recursive: true });
  project = { ...projectOf(root, ctx), storage: 'common', dataDir };
  id = createItem(
    project,
    { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
    now,
  ).id;
  const path = join(root, 'art.png');
  writeFileSync(path, 'as handed in');
  file = attachEvidence(project, { id, path, module: 'eart', actor: quill, channel: 'cli' }, now);
  handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Listo' }, now);
  server = createServer(project, { token: TOKEN });
});
afterEach(() => {
  server.close();
  project.db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

const call = (path: string, body?: unknown) =>
  Promise.resolve(
    server.app.request(
      `/p/${project.identity.id}${path}`,
      {
        method: body === undefined ? 'GET' : 'POST',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: {
          host: LOCAL_HOST,
          origin: `http://${LOCAL_HOST}`,
          cookie: SESSION_COOKIE,
          'content-type': 'application/json',
        },
      },
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    ),
  );
const page = async () => (await (await call(`/api/items/${id}`)).json()) as Page;
const code = async (response: Response) =>
  ((await response.json()) as { error?: { code: string } }).error?.code;
const change = () => writeFileSync(evidenceFile(project.dataDir, file.sha256), 'changed since');
// The step under review, and its approval: the way on to a later step.
let step: string;
const approval = (before: Page) => {
  const later = creatures()
    .steps.slice(1)
    .map((each) => each.id);
  const found = before.transitions.find(({ to }) => later.includes(to));
  if (!found) throw new Error(`no approval: ${JSON.stringify(before)}`);
  return found;
};

describe('approving an item with a changed file in the round under review', () => {
  it('is said by the item, and refused until the request says the person was shown it', async () => {
    const before = await page();
    expect(before.altered).toBeUndefined();
    const forward = approval(before);
    change();

    expect((await page()).altered).toEqual([{ id: file.id, filename: 'art.png' }]);
    for (const shown of [undefined, [], [file.id + 1]]) {
      const refused = await call(`/api/items/${id}/move`, {
        to: forward.to,
        ...(shown === undefined ? {} : { shownChanged: shown }),
      });
      expect(refused.status).toBe(409);
      // What the page words its own refusal from.
      expect(await refused.json()).toMatchObject({
        error: {
          code: 'file_changed',
          details: { kind: 'changed_file', item: id, files: ['art.png'] },
        },
      });
    }
    expect((await page()).state).toBe(before.state);

    const approved = await call(`/api/items/${id}/move`, {
      to: forward.to,
      shownChanged: [file.id],
    });
    expect(approved.status).toBe(200);
  });

  // A page opened before the update cannot say it: only reloading it helps, so the refusal says so.
  it('tells a page that cannot say it to reload', async () => {
    const forward = approval(await page());
    change();

    const refused = await call(`/api/items/${id}/move`, { to: forward.to });
    const { error } = (await refused.json()) as { error: { message: string } };
    expect(error.message).toContain(`Reload the page, then open ${id} again`);
  });

  it('can still be sent back, with nothing shown', async () => {
    const before = await page();
    change();
    const back = before.transitions.find(({ to }) => to === step);
    if (!back) throw new Error(`no way back: ${JSON.stringify(before.transitions)}`);

    const sent = await call(`/api/items/${id}/move`, { to: back.to, reason: 'Send it again' });
    expect(sent.status).toBe(200);
  });
});
