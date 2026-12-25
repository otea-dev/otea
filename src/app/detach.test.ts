import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures } from '../core/board/testing.ts';
import type { Actor } from '../core/item.ts';
import { archiveBoard } from './board-archive.ts';
import { addCollection } from './collections.ts';
import { attachEvidence, detachEvidence, removableFiles } from './evidence.ts';
import { createItem, getItem, moveItem, showItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem } from './next.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const claude: Actor = { kind: 'agent', name: 'claude' };
const codex: Actor = { kind: 'agent', name: 'codex' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString();

// An agent takes back a file it attached by mistake, while the item has not moved since.
describe('detachEvidence', () => {
  let project: Project;
  let files: string;

  const attach = (name: string, actor: Actor = claude) => {
    const path = join(files, name);
    writeFileSync(path, `content of ${name}`);
    return attachEvidence(project, { id: 'TASKS-1', path, actor, channel: 'cli' }, now);
  };
  const detach = (evidence: number, actor: Actor = claude) =>
    detachEvidence(project, { id: 'TASKS-1', evidence, actor, channel: 'cli' }, now);
  const listed = () =>
    showItem(project, 'TASKS-1', { actor: claude, channel: 'cli' }).evidence.map(
      ({ filename }) => filename,
    );

  beforeEach(() => {
    const root = mkdtempSync(join(tmpdir(), 'otea-detach-'));
    files = join(root, 'files');
    mkdirSync(files);
    project = projectOf(root, memoryContext());
    addCollection(project, { name: 'tasks' });
    createItem(
      project,
      { collection: 'tasks', title: 'First', fields: { description: 'Details' }, actor: claude },
      now,
    );
  });

  afterEach(() => {
    project.db.close();
    rmSync(project.root, { recursive: true, force: true, maxRetries: 10 });
  });

  it('takes the file off the item and records it in the history', () => {
    attach('right.log');
    const wrong = attach('wrong.log');

    const detached = detach(wrong.id);

    expect(detached.filename).toBe('wrong.log');
    expect(listed()).toEqual(['right.log']);
    const last = getItem(project, 'TASKS-1').events.at(-1);
    expect(last).toMatchObject({
      type: 'evidence_detached',
      actor: claude,
      data: { evidenceId: wrong.id, filename: 'wrong.log', channel: 'cli' },
    });
  });

  it('refuses a file another agent attached', () => {
    const theirs = attach('theirs.log', codex);

    expect(() => detach(theirs.id)).toThrow(expect.objectContaining({ code: 'forbidden' }));
    expect(listed()).toEqual(['theirs.log']);
  });

  it('refuses a file the item has moved on with', () => {
    const handed = attach('handed.log');
    moveItem(project, { id: 'TASKS-1', to: 'in_progress', actor: claude, channel: 'cli' }, now);

    expect(() => detach(handed.id)).toThrow(/stays in the record/);
    expect(listed()).toEqual(['handed.log']);
  });

  it('lets the person take off their own loose file after the item moved, and no one else’s', () => {
    const person: Actor = { kind: 'human', name: 'human' };
    const mine = attach('mine.log', person);
    const theirs = attach('theirs.log');
    const seen = () =>
      removableFiles(project, { id: 'TASKS-1', turn: 'human' }, [
        { ...mine, module: null },
        { ...theirs, module: null },
      ]);
    expect([...seen()]).toEqual([mine.id]);
    expect(() => detach(theirs.id, person)).toThrow(expect.objectContaining({ code: 'forbidden' }));
    claimItem(project, { id: 'TASKS-1', actor: claude }, now);
    moveItem(project, { id: 'TASKS-1', to: 'in_progress', actor: claude, channel: 'cli' }, now);

    detach(mine.id, person);
    expect(listed()).toEqual(['theirs.log']);
  });

  it('refuses a file it does not have, or one already detached, with not_found', () => {
    const once = attach('once.log');
    detach(once.id);

    expect(() => detach(once.id)).toThrow(expect.objectContaining({ code: 'not_found' }));
    expect(() => detach(99)).toThrow(expect.objectContaining({ code: 'not_found' }));
  });

  it('refuses while another agent holds the item', () => {
    const mine = attach('mine.log');
    claimItem(project, { id: 'TASKS-1', actor: codex }, now);

    expect(() => detach(mine.id)).toThrow(expect.objectContaining({ code: 'lease_held' }));
  });
});

// What the item's page offers (removableFiles) and what the act allows are one judgement on a board,
// where a file the person attached to no part stays outside the parts.
describe('detachEvidence on a board', () => {
  const person: Actor = { kind: 'human', name: 'human' };
  let project: Project;
  let id: string;
  let mine: number;

  const shown = () => showItem(project, id, { actor: person, channel: 'ui' });
  const offered = () => {
    const item = shown();
    return [...removableFiles(project, item, item.evidence)];
  };
  const take = () =>
    detachEvidence(project, { id, evidence: mine, actor: person, channel: 'ui' }, now);

  beforeEach(() => {
    const root = mkdtempSync(join(tmpdir(), 'otea-detach-board-'));
    const file = (name: string) => {
      const path = join(root, name);
      writeFileSync(path, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
      return path;
    };
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bcri', now);
    project = projectOf(root, ctx);
    id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: person },
      now,
    ).id;
    mine = attachEvidence(
      project,
      { id, path: file('mine.png'), actor: person, channel: 'ui' },
      now,
    ).id;
    claimItem(project, { id, actor: claude }, now);
    attachEvidence(
      project,
      { id, path: file('art.png'), module: 'eart', actor: claude, channel: 'cli' },
      now,
    );
    handoffItem(project, { id, actor: claude, channel: 'cli', note: 'Done' }, now);
  });

  afterEach(() => {
    project.db.close();
    rmSync(project.root, { recursive: true, force: true, maxRetries: 10 });
  });

  it('takes off the file it offers after the item was handed in', () => {
    expect(offered()).toEqual([mine]);

    take();

    expect(shown().evidence.map(({ filename }) => filename)).toEqual(['art.png']);
  });

  it('neither offers nor takes off a file of a closed item', () => {
    moveItem(project, { id, to: 'dropped', actor: person, channel: 'ui', reason: 'no' }, now);

    expect(offered()).toEqual([]);
    expect(take).toThrow(expect.objectContaining({ code: 'item_closed' }));
  });

  it('neither offers nor takes off a file while the board is archived', () => {
    archiveBoard(project, 'bcri', { by: person }, now);

    expect(offered()).toEqual([]);
    expect(take).toThrow(expect.objectContaining({ code: 'board_archived' }));
  });
});
