import { describe, expect, it } from 'vitest';
import { requestChangedAfterApproval, requestChangedAfterHandoff } from './request-changed.ts';

const quill = { kind: 'agent' as const, name: 'quill' };
const you = { kind: 'human' as const, name: 'fede' };
const at = (minute: number) => new Date(Date.UTC(2026, 10, 27, 9, minute)).toISOString();

const handoff = {
  type: 'transitioned',
  actor: quill,
  at: at(0),
  data: { from: 'doit', to: 'doit__review' },
};
const update = (
  actor: typeof quill | typeof you,
  changes: Record<string, unknown>,
  minute = 5,
) => ({
  type: 'updated',
  actor,
  at: at(minute),
  data: { changes },
});
const isRequest = (key: string) => key === 'title' || key === 'want';

// Review of H2: a branch pushed, a link or a checklist edited after the handoff is bookkeeping, no
// change of what the person asked for.
describe('which changes after a handoff count as the request changing', () => {
  it('ignores a bookkeeping field, and counts the title or a request field', () => {
    const events = [
      handoff,
      update(you, { branch: { from: 'a', to: 'b' } }),
      update(you, { want: { from: 'CSV', to: 'JSON' } }, 6),
    ];

    expect(requestChangedAfterHandoff(events, isRequest)?.changes).toEqual([
      { field: 'want', from: 'CSV', to: 'JSON' },
    ]);
    expect(requestChangedAfterHandoff(events.slice(0, 2), isRequest)).toBeUndefined();
  });

  it('ignores a subagent of the agent that handed it in, never the person', () => {
    const sub = { kind: 'agent' as const, name: 'quill-haiku' };
    const other = { kind: 'agent' as const, name: 'quillbert' };

    expect(
      requestChangedAfterHandoff(
        [handoff, update(sub, { title: { from: 'a', to: 'b' } })],
        isRequest,
      ),
    ).toBeUndefined();
    expect(
      requestChangedAfterHandoff(
        [handoff, update(other, { title: { from: 'a', to: 'b' } })],
        isRequest,
      ),
    ).toMatchObject({ by: 'quillbert' });
    expect(
      requestChangedAfterHandoff(
        [handoff, update(you, { title: { from: 'a', to: 'b' } })],
        isRequest,
      ),
    ).toMatchObject({ by: 'fede' });
  });
});

// rc18 t05 F5: the person approved «red»; the assistant rewrote the item to «blue» and the card read
// «approved» with words they never approved. What they approved is the request as it stood.
describe('a request rewritten after the person approved it', () => {
  const approval = {
    type: 'transitioned',
    actor: you,
    at: at(0),
    data: { from: 'doit__review', to: 'land' },
  };

  it('says it changed after the approval, by whom, and what it said when they approved', () => {
    const changed = requestChangedAfterApproval(
      [approval, update(quill, { title: { from: 'Red button', to: 'Blue button' } })],
      isRequest,
    );

    expect(changed).toMatchObject({
      afterApproval: true,
      handedBy: 'fede',
      by: 'quill',
      changes: [{ field: 'title', from: 'Red button', to: 'Blue button' }],
    });
  });

  it('says nothing of what the person rewrote themselves, or of bookkeeping', () => {
    expect(
      requestChangedAfterApproval(
        [approval, update(you, { title: { from: 'a', to: 'b' } })],
        isRequest,
      ),
    ).toBeUndefined();
    expect(
      requestChangedAfterApproval(
        [approval, update(quill, { branch: { from: 'a', to: 'b' } })],
        isRequest,
      ),
    ).toBeUndefined();
  });

  it('is no approval when an agent made the last move', () => {
    expect(
      requestChangedAfterApproval(
        [handoff, update(you, { title: { from: 'a', to: 'b' } })],
        isRequest,
      ),
    ).toBeUndefined();
  });
});
