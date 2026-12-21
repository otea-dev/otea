import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { pairDevice } from '../app/devices.ts';
import { attachEvidence } from '../app/evidence.ts';
import type { HandIn } from '../app/hand-in.ts';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { handoffItem, sendBackItem } from '../app/next.ts';
import { openProject, type Project } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { createServer, type OteaServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// The milestone's check: the desk (the server's reading) and the agent's command line say the same
// «2 of 11 files left to see» and name a note's place the same way, over one project.

const you = { kind: 'human' as const, name: 'fede' };
const claude = { kind: 'agent' as const, name: 'claude' };

describe('the desk and the command line read one hand-in', () => {
  let repo: TempRepo;
  let otea: Cli;
  let project: Project;
  let server: OteaServer;
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 21, 9, 0, tick++)).toISOString();

  const call = async (path: string, init: { method?: string; body?: unknown; key?: string } = {}) =>
    server.app.request(`/p/${project.identity.id}/api${path}`, {
      method: init.method ?? 'GET',
      headers: {
        host: LOCAL_HOST,
        origin: `http://${LOCAL_HOST}`,
        cookie: SESSION_COOKIE,
        'content-type': 'application/json',
        ...(init.key === undefined ? {} : { 'idempotency-key': init.key }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });

  const attach = (name: string, content: string, module = 'eart') => {
    const path = join(repo.dir, name);
    writeFileSync(path, content);
    return attachEvidence(
      project,
      { id: 'CRI-1', path, module, actor: claude, channel: 'cli' },
      now,
    );
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await otea('init');
    declareProfiles(repo.dir, 'claude');
    project = openProject(repo.dir);
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: creatures(), baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: you });
    createItem(
      project,
      { collection: 'Criaturas', title: 'Tortuga', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    );
    claimItem(project, { id: 'CRI-1', actor: claude }, now);
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
    repo.remove();
  });

  it('says «2 of 11» and the same place of a note', async () => {
    attach('portada.png', 'portada 1');
    handoffItem(project, { id: 'CRI-1', actor: claude, channel: 'cli', note: 'Uno' }, now);
    sendBackItem(project, { id: 'CRI-1', actor: you, channel: 'ui', reason: 'Otra vez' }, now);
    claimItem(project, { id: 'CRI-1', actor: claude }, now);
    attach('portada.png', 'portada 2');
    for (let i = 1; i <= 10; i++) attach(`vista-${i}.png`, `vista ${i}`, 'eswamp');
    handoffItem(project, { id: 'CRI-1', actor: claude, channel: 'cli', note: 'Dos' }, now);

    // The person looks at nine of the eleven files, one on the phone's side of the route.
    const first = (await (await call('/items/CRI-1/hand-in')).json()) as HandIn;
    expect(first.progress).toMatchObject({ total: 11, unseen: 11 });
    for (const entry of first.items.slice(0, 9)) {
      const marked = await call('/items/CRI-1/review-marks', {
        method: 'POST',
        body: { evidence: entry.evidence, seen: true },
      });
      expect(marked.status).toBe(200);
    }
    const desk = (await (await call('/items/CRI-1/hand-in')).json()) as HandIn;
    expect(desk.progress).toMatchObject({ total: 11, unseen: 2 });

    const shown = await otea('show', 'CRI-1');
    expect(shown.out).toContain('Review of round 2: 2 of 11 files not seen yet');
    const data = JSON.parse((await otea('show', 'CRI-1', '--json')).out);
    expect(data.review).toMatchObject({ round: 2, total: 11, unseen: 2 });

    // The person sends it back with two notes on two kinds of place, in one act.
    const cover = desk.items.find((entry) => entry.filename === 'portada.png');
    if (!cover) throw new Error('no cover');
    const sent = await call('/items/CRI-1/send-back', {
      method: 'POST',
      key: 'k-1',
      body: {
        round: 2,
        notes: [
          {
            text: 'Alinea el botón',
            anchor: {
              evidence: cover.evidence,
              place: { kind: 'zone', x: 20, y: 30, w: 25, h: 30.5 },
              round: 2,
            },
          },
          {
            text: 'Sobra esta línea',
            anchor: {
              evidence: cover.evidence,
              place: { kind: 'lines', line: 4, side: 'new', quote: 'let a = 1;' },
            },
          },
        ],
        verdicts: [{ evidence: cover.evidence, verdict: 'fix' }],
      },
    });
    expect(sent.status, await sent.clone().text()).toBe(200);
    const places = ((await sent.json()) as { notes: { where?: string }[] }).notes.map(
      (n) => n.where,
    );
    expect(places).toEqual([
      'portada.png (Arte conceptual) · zone x 20–45%, y 30–60.5% (from the top left), drawn on round 2',
      'portada.png (Arte conceptual) · line 4: "let a = 1;"',
    ]);

    // The agent that takes the item back reads each note as file · place · text: the very place the
    // desk says (a zone adds the command that cuts it out), the round it was drawn on included.
    await otea('claim', 'CRI-1');
    const worker = (await otea('show', 'CRI-1')).out;
    const crop = '(from the top left; otea crop CRI-1 --note 1 cuts it out)';
    expect(worker).toContain(
      `  1 · ${places[0]?.replace('(from the top left)', crop)} · "Alinea el botón"`,
    );
    expect(worker).toContain(`  2 · ${places[1]} · "Sobra esta línea"`);
  });
});
