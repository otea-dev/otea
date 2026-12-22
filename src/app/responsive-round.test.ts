import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isLandStep, stateOf } from '../core/board/engine.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import type { Actor } from '../core/item.ts';
import { pngOf, report } from '../core/width-lens-testing.ts';
import { appendEvent, updateItemState } from '../store/queries.ts';
import { addCollection } from './collections.ts';
import { createItem, showItem } from './items.ts';
import { liveBoardOf } from './next.ts';
import type { Project } from './project.ts';
import { attachResponsive } from './responsive.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

// Which round a report is of is read from the item's history, and a history may hold what the board no
// longer has: an approval into the land step is no new round (the card is still of what was approved),
// a send-back is, and a state the workflow no longer knows is no turn and never an error.

const agent: Actor = { kind: 'agent', name: 'claude' };
const person: Actor = { kind: 'human', name: 'human' };
const at = (minute: number) => `2026-12-20T09:${String(minute).padStart(2, '0')}:00.000Z`;

describe('the round a report is of', () => {
  let project: Project;
  let root: string;
  let id: string;
  let doing: string;
  let review: string;
  let land: string;
  let clock = 0;

  const folder = () => {
    const dir = join(root, `lens-${++clock}`);
    mkdirSync(dir);
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify(report({ measuredAt: '2999-01-01T00:00:00Z' })),
    );
    writeFileSync(join(dir, '390.png'), pngOf(390, 1800));
    writeFileSync(join(dir, '768.png'), pngOf(768, 1800));
    return dir;
  };
  const move = (from: string, to: string, by: Actor, minute: number) => {
    appendEvent(project.db, {
      itemId: id,
      type: 'transitioned',
      actor: by,
      at: at(minute),
      data: { from, to },
    });
    updateItemState(project.db, id, to, at(minute));
  };
  const current = () => showItem(project, id, { actor: person, channel: 'ui' }).responsive?.current;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-responsive-round-'));
    project = projectOf(root, memoryContext());
    const def = instantiate(requireTemplate('changes'), 'en', {}, undefined, { keep: true });
    publishAs(project, def, 'bcam');
    const steps = liveBoardOf(project, def.name)?.def.steps ?? [];
    const work = steps.find(({ doer, reviewer }) => doer === 'any' && reviewer !== 'none');
    const landing = steps.find(({ id: step }) => isLandStep(def, step));
    if (!work || !landing) throw new Error('the board has no work step and no land step');
    doing = stateOf({ step: work.id, phase: 'doing' });
    review = stateOf({ step: work.id, phase: 'review' });
    land = stateOf({ step: landing.id, phase: 'doing' });
    id = createItem(
      project,
      {
        collection: def.name,
        title: 'x',
        fields: { want: 'x', branch: 'change/x' },
        actor: person,
      },
      () => at(0),
    ).id;
    updateItemState(project.db, id, doing, at(1));
    appendEvent(project.db, {
      itemId: id,
      type: 'transitioned',
      actor: person,
      at: at(1),
      data: { from: 'x', to: doing },
    });
  });
  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  it('is still the round that was approved when the item goes to the land step: an approval is no new round', () => {
    attachResponsive(project, { id, folder: folder(), actor: agent, channel: 'cli' }, () => at(2));
    move(doing, review, agent, 3);
    expect(current()).toBe(true);
    // The person approves: the item is the agent's again, at the step that lands it.
    move(review, land, person, 4);
    expect(current()).toBe(true);
  });

  it('is of the round before once the item is sent back, on a board too, until a new hand-in', () => {
    attachResponsive(project, { id, folder: folder(), actor: agent, channel: 'cli' }, () => at(2));
    move(doing, review, agent, 3);
    move(review, doing, person, 4);
    expect(current()).toBe(false);
  });

  it('never throws for a history that holds a state the workflow no longer has', () => {
    attachResponsive(project, { id, folder: folder(), actor: agent, channel: 'cli' }, () => at(2));
    move(doing, review, agent, 3);
    // A board republished without that step: the history still names it.
    appendEvent(project.db, {
      itemId: id,
      type: 'transitioned',
      actor: person,
      at: at(5),
      data: { from: review, to: 'removed-step' },
    });
    expect(() => current()).not.toThrow();
    expect(current()).toBeDefined();
  });
});

describe('a plain workflow with a state it no longer has', () => {
  it('shows the report of an item whose history names a removed state, without throwing', () => {
    const root = mkdtempSync(join(tmpdir(), 'otea-responsive-ghost-'));
    const project = projectOf(root, memoryContext());
    try {
      addCollection(project, { name: 'tasks' });
      const created = createItem(
        project,
        { collection: 'tasks', title: 'x', fields: { description: 'd' }, actor: agent },
        () => at(0),
      ).id;
      const dir = join(root, 'lens');
      mkdirSync(dir);
      writeFileSync(join(dir, 'report.json'), JSON.stringify(report()));
      writeFileSync(join(dir, '390.png'), pngOf(390, 1800));
      writeFileSync(join(dir, '768.png'), pngOf(768, 1800));
      attachResponsive(project, { id: created, folder: dir, actor: agent, channel: 'cli' }, () =>
        at(2),
      );
      appendEvent(project.db, {
        itemId: created,
        type: 'transitioned',
        actor: agent,
        at: at(3),
        data: { from: 'todo', to: 'ghost' },
      });
      const view = () => showItem(project, created, { actor: person, channel: 'ui' });
      expect(() => view()).not.toThrow();
      expect(view().responsive).toBeDefined();
    } finally {
      project.db.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});
