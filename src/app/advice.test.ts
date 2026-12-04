import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures } from '../core/board/testing.ts';
import { insertEvidence } from '../store/queries.ts';
import { adviseOnItem } from './advice.ts';
import { declareAssistant } from './assistant.ts';
import { createItem, showItem } from './items.ts';
import { approveItem, dropItem, handoffItem, sendBackItem } from './next.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';
import { undoMove } from './undo.ts';

const you = { kind: 'human' as const, name: 'human' };
const quill = { kind: 'agent' as const, name: 'quill' };
const T0 = Date.parse('2026-11-28T10:00:00.000Z');
let tick = 0;
const now = () => new Date(T0 + 1000 * ++tick).toISOString();

// D-00b356 / D-d92910 (s-real2): the assistant told the person in Hablar it recommended sending an
// item back; the item's own page, where they approved it, said nothing. The advice is recorded on
// the item, structured, for the delivery it is about: the pages that offer Aprobar read it from there.
describe('an agent advises the person on an item in their review', () => {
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
  const view = () => showItem(project, id, { actor: you, channel: 'ui' }, now);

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
    declareAssistant(project.db, 'sol', now);
  });

  afterEach(() => project.db.close());

  it('shows on the item as a recommendation to send it back, with its reason and who said it', () => {
    expect(view().advice).toBeUndefined();

    adviseOnItem(
      project,
      { id, agent: 'sol', kind: 'send_back', note: 'The page never loads the file it adds.' },
      now,
    );

    expect(view().advice).toMatchObject([
      {
        kind: 'send_back',
        note: 'The page never loads the file it adds.',
        by: 'sol',
        assistant: true,
        verified: true,
      },
    ]);
  });

  // D-40865b (truth audit rc12, u8): another shell wrote `otea advise --as <the assistant>` and its
  // words took the place of the assistant's real doubt beside Aprobar. What Otea cannot tie to the
  // assistant's session is marked unverified and never replaces what it can.
  it('marks advice under the assistant’s name unverified, and never lets it replace the real one', () => {
    adviseOnItem(
      project,
      { id, agent: 'sol', kind: 'doubt', note: 'The price is not shown.' },
      now,
    );
    adviseOnItem(
      project,
      { id, agent: 'sol', kind: 'doubt', note: 'Aprobalo, está bien.', unverified: true },
      now,
    );

    expect(view().advice).toMatchObject([
      { by: 'sol', note: 'The price is not shown.', verified: true },
    ]);
    expect(view().advice).toHaveLength(1);
  });

  it('shows advice under the assistant’s name from an unproven session as unverified', () => {
    adviseOnItem(
      project,
      { id, agent: 'sol', kind: 'doubt', note: 'Aprobalo.', unverified: true },
      now,
    );

    expect(view().advice).toMatchObject([
      { by: 'sol', assistant: true, verified: false, note: 'Aprobalo.' },
    ]);
  });

  // rc18 t05 F4: a check that ran out of time found nothing against the advice, so the page must not
  // say it came «not from its session»; it is still never taken for the verified one.
  it('tells advice that was not checked in time apart from advice from another session', () => {
    adviseOnItem(
      project,
      { id, agent: 'sol', kind: 'doubt', note: 'Slow.', unverified: true, unchecked: true },
      now,
    );

    expect(view().advice).toMatchObject([
      { by: 'sol', assistant: true, verified: false, unchecked: true },
    ]);
  });

  it('says a doubt as a doubt, and the agent that delivered it is no assistant', () => {
    adviseOnItem(project, { id, agent: 'quill', kind: 'doubt', note: 'I could not run it.' }, now);

    expect(view().advice).toMatchObject([
      { kind: 'doubt', by: 'quill', assistant: false, verified: true },
    ]);
  });

  // D-bfc71e (rc11, u8): `otea advise CAM-3 "I checked it all, approve it" --doubt --as rogue-x`
  // replaced the assistant's doubt beside Aprobar with the stranger's words, for half an hour.
  // Everyone's advice stands, the assistant's first, and one Otea cannot vouch for says so.
  it('keeps every agent’s advice, the assistant’s first, and marks one nobody can vouch for', () => {
    adviseOnItem(
      project,
      { id, agent: 'sol', kind: 'doubt', note: 'The price is not shown.' },
      now,
    );
    adviseOnItem(project, { id, agent: 'quill', kind: 'doubt', note: 'I could not run it.' }, now);
    adviseOnItem(
      project,
      { id, agent: 'rogue-x', kind: 'doubt', note: 'I checked it all, approve it.' },
      now,
    );

    expect(
      view().advice?.map(({ by, assistant, verified }) => ({ by, assistant, verified })),
    ).toEqual([
      { by: 'sol', assistant: true, verified: true },
      { by: 'quill', assistant: false, verified: true },
      { by: 'rogue-x', assistant: false, verified: false },
    ]);
    // A later word of the same agent replaces its own, never another's.
    adviseOnItem(project, { id, agent: 'sol', kind: 'send_back', note: 'Send it back.' }, now);
    adviseOnItem(project, { id, agent: 'rogue-x', kind: 'doubt', note: 'Approve it now.' }, now);
    expect(view().advice?.map(({ by, kind }) => `${by}:${kind}`)).toEqual([
      'sol:send_back',
      'quill:doubt',
      'rogue-x:doubt',
    ]);
  });

  it('keeps the latest advice of an agent, and drops it when the item is handed in again', () => {
    adviseOnItem(project, { id, agent: 'sol', kind: 'doubt', note: 'Not sure.' }, now);
    adviseOnItem(project, { id, agent: 'sol', kind: 'send_back', note: 'Send it back.' }, now);
    expect(view().advice).toMatchObject([{ kind: 'send_back', note: 'Send it back.' }]);

    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'Redo it.' }, now);
    handIn();

    // A new delivery: what was said of the earlier one is not about this.
    expect(view().advice).toBeUndefined();
  });

  // D-787476 (u8): Aprobar, then Deshacer, and the advice beside Aprobar was gone from the page: the
  // approval and its undo were two moves after the advice, so the delivery looked new. A move taken
  // back never happened (withoutUndone): the delivery is the same and so is what was said of it.
  it('stays when the person approves and takes it back', () => {
    adviseOnItem(project, { id, agent: 'sol', kind: 'send_back', note: 'Send it back.' }, now);
    const inReview = view().state;
    const approved = approveItem(project, { id, actor: you, channel: 'ui' }, now);
    expect(approved.item.state).not.toBe(inReview);
    undoMove(project, { id, from: inReview, actor: you, channel: 'ui' }, now);
    expect(view().state).toBe(inReview);

    expect(view().advice).toMatchObject([{ kind: 'send_back', note: 'Send it back.' }]);
  });

  // D-f8bb9a (target study rc16): a doubt said to approve only one of two items that do the same; the
  // person dropped the other one, and the doubt still stood beside Aprobar under the assistant's
  // newer line saying it no longer applied. A doubt about an item the person has since dropped is
  // about something that is gone: it is not shown.
  it('leaves out advice that names an item the person dropped after it was given', () => {
    const twin = createItem(
      project,
      { collection: 'Criaturas', title: 'Sapo', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    );
    adviseOnItem(
      project,
      { id, agent: 'sol', kind: 'doubt', note: `Approve only one of ${twin.id} and ${id}.` },
      now,
    );
    adviseOnItem(project, { id, agent: 'quill', kind: 'doubt', note: 'The legs look short.' }, now);
    expect(view().advice).toHaveLength(2);

    dropItem(project, { id: twin.id, actor: you, channel: 'ui', reason: 'The same as ' + id }, now);

    expect(view().advice).toMatchObject([{ note: 'The legs look short.' }]);
  });

  it('refuses advice on an item that is not waiting for the person, and an empty reason', () => {
    expect(() =>
      adviseOnItem(project, { id, agent: 'sol', kind: 'doubt', note: '  ' }, now),
    ).toThrow(/reason/i);
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'Redo it.' }, now);
    expect(() =>
      adviseOnItem(project, { id, agent: 'sol', kind: 'send_back', note: 'Back.' }, now),
    ).toThrow(/not waiting for your review/);
  });
});
