import { describe, expect, it } from 'vitest';
import { bounceCauseAt } from './bounce-cause.ts';
import { requestChangedAfterApproval } from './request-changed.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
const sol = { kind: 'agent' as const, name: 'sol' };
const at = (minute: number) => new Date(Date.UTC(2026, 10, 27, 9, minute)).toISOString();
const isRequest = (field: string) => field === 'title';

const approved = { type: 'transitioned', actor: you, at: at(0), data: { to: 'land' } };
const back = { type: 'transitioned', actor: quill, at: at(9), data: { from: 'land', to: 'doit' } };
const rewrite = {
  type: 'updated',
  actor: sol,
  at: at(3),
  data: { changes: { title: { from: 'red', to: 'blue' } } },
};
const note = { type: 'note_left', actor: sol, at: at(4), data: { note: 1, text: 'blue' } };

// rc18 t05 F2: the history said «conflicto» for a return that came from the person's change of mind.
describe('why an approved item came back to its step', () => {
  it('is a plain return, never a conflict, when nothing else happened between the approval and the return', () => {
    expect(bounceCauseAt([approved, back], 1, isRequest)).toBe('returned');
  });

  it('is the rewritten request when it was rewritten after the approval', () => {
    expect(bounceCauseAt([approved, rewrite, back], 2, isRequest)).toBe('request');
  });

  it('is a note when only a note was left', () => {
    expect(bounceCauseAt([approved, note, back], 2, isRequest)).toBe('note');
  });

  // The same net reading as requestChangedAfterApproval: a rewrite that was put back changed nothing.
  it('is no rewritten request when the rewrite was put back, whoever did it', () => {
    const undone = {
      ...rewrite,
      at: at(5),
      data: { changes: { title: { from: 'blue', to: 'red' } } },
    };
    expect(bounceCauseAt([approved, rewrite, undone, back], 3, isRequest)).toBe('returned');
    expect(bounceCauseAt([approved, rewrite, undone, note, back], 4, isRequest)).toBe('note');
    expect(requestChangedAfterApproval([approved, rewrite, undone], isRequest)).toBeUndefined();
    expect(requestChangedAfterApproval([approved, rewrite], isRequest)).toBeDefined();
  });

  // A note beside a rewritten request, or the other way round, is both: neither hides the other, and
  // neither is said to rule out a conflict Otea has no record of.
  it('says both when the request was rewritten and a note was left', () => {
    expect(bounceCauseAt([approved, rewrite, note, back], 3, isRequest)).toBe('requestNote');
    expect(bounceCauseAt([approved, note, rewrite, back], 3, isRequest)).toBe('requestNote');
  });

  it('ignores what happened before the approval, and bookkeeping after it', () => {
    const before = { ...rewrite, at: at(-5) };
    const branch = { ...rewrite, data: { changes: { branch: { from: 'a', to: 'b' } } } };
    expect(bounceCauseAt([before, approved, branch, back], 3, isRequest)).toBe('returned');
  });
});
