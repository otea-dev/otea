import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures } from '../core/board/testing.ts';
import { appendEvent, insertEvidence } from '../store/queries.ts';
import { createItem, getItem, listItems } from './items.ts';
import { handoffItem, sendBackItem } from './next.ts';
import { pendingOf, pendingText } from './pending.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const quill = { kind: 'agent' as const, name: 'quill' };
const T0 = Date.parse('2026-11-28T10:00:00.000Z');
let tick = 0;
const now = () => new Date(T0 + 1000 * ++tick).toISOString();

// D-4b7783 (rc11, u7 and u4): changes that touch one file came back to the person's review one after
// another, and every list said «handed over by quill», as for a first delivery: they read the same
// work two and three times. A round that only brings main into what they approved says so, from one
// reading of the item's own events (core/board/merge-round.ts), on every list: the server serves it
// as `item.mergeRound`, and `otea pending` says it to the assistant.
describe('a review round that only merges main into what the person approved', () => {
  let project: Project;
  let id: string;

  const handIn = () => {
    insertEvidence(project.db, {
      itemId: id,
      role: 'after',
      module: 'eart',
      kind: 'image',
      filename: 'a.png',
      contentType: 'image/png',
      size: 1,
      sha256: 'a'.repeat(64),
      caption: null,
      createdAt: now(),
      actor: quill,
      channel: 'cli',
    });
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Done' }, now);
  };
  // What a handoff records when Otea checked, with git, that the round holds only the merge.
  const merged = (files: string[]) =>
    appendEvent(project.db, {
      itemId: id,
      type: 'transitioned',
      actor: quill,
      at: now(),
      data: {
        from: 'sconcept',
        to: 'sconcept__review',
        merge: { since: 'a'.repeat(40), tip: 'b'.repeat(40), joined: 'c'.repeat(40), files },
      },
    });
  const listed = () => listItems(project, {}, now).find((each) => each.id === id);

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bcri', now);
    project = projectOf('/nowhere', ctx);
    id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    ).id;
    handIn();
  });

  afterEach(() => project.db.close());

  it('is no merge round while the work is a first delivery', () => {
    expect(listed()?.mergeRound).toBeUndefined();
    expect(getItem(project, id, now).mergeRound).toBeUndefined();
  });

  it('says how many files the merge itself changed, on the list and on the item', () => {
    merged(['styles.css']);

    expect(listed()?.mergeRound).toEqual({ files: 1 });
    expect(getItem(project, id, now).mergeRound).toEqual({ files: 1 });
  });

  it('says a merge that added nothing added nothing', () => {
    merged([]);

    expect(listed()?.mergeRound).toEqual({ files: 0 });
  });

  it('is gone once the person sent the work back: the next round is whole', () => {
    merged(['styles.css']);
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'Redo it.' }, now);
    handIn();

    expect(listed()?.mergeRound).toBeUndefined();
  });

  it('tells the assistant in `otea pending`, so it never calls the second review a new change', () => {
    merged(['styles.css']);

    const entry = pendingOf(project, now).entries.find(({ ref }) => ref === id);
    expect(entry?.mergeRound).toEqual({ files: 1 });
    expect(pendingText(pendingOf(project, now))).toContain(
      'only main merged into what they approved changed',
    );
  });
});
