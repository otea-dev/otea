import { describe, expect, it } from 'vitest';
import { type Answer, type ListRead, pageStanding } from './standing.ts';

// The page of a deleted project says only what is true. Once the kept list has been read it decides
// (and `none` means nothing is kept); before that, what the delete itself answered decides (and
// `deleted` means nothing is kept). «Kept» is said only when told so: it is never a fallback.
const two = { home: 'a', trash: 'b' };

const answers: [string, Answer][] = [
  ['kept', { status: 'kept' }],
  ['kept, folder held', { status: 'kept', held: true }],
  ['kept, two folders', { status: 'kept', conflict: two }],
  ['deleted', { status: 'deleted' }],
  ['deleted, nothing kept', { status: 'deleted', nothingKept: true }],
  ['finishing', { status: 'finishing' }],
  ['no answer (deleted elsewhere)', undefined],
];

const lists: [string, ListRead][] = [
  ['not read', 'unread'],
  ['none', 'none'],
  ['kept', { kept: true }],
  ['kept, held', { kept: true, folderHeld: true }],
  ['two folders', { kept: true, conflict: two }],
  ['also live', { kept: true, alsoLive: true, conflict: two }],
  ['data missing', { kept: true, dataMissing: true }],
  ['finishing', { finishing: true, folderHeld: true }],
  ['unreadable', { unreadable: true }],
  ['link', { unreadable: true, linked: true }],
];

// What is expected of each pair: the list, once read, wins; else the answer; else nothing is known.
const expected = (answer: Answer, list: ListRead, phone: boolean): string => {
  if (!phone && list !== 'unread') {
    if (list === 'none') return 'nothing';
    if (list.finishing) return 'finishing';
    if (list.unreadable) return list.linked ? 'blocked:link' : 'blocked:unreadable';
    if (list.alsoLive) return 'blocked:live';
    if (list.conflict) return 'blocked:two';
    if (list.dataMissing) return 'nothing';
    return 'kept';
  }
  if (!answer) return 'unknown';
  if (answer.status === 'finishing') return 'finishing';
  if (answer.status === 'deleted') return 'nothing';
  if (answer.conflict) return 'blocked:two';
  return 'kept';
};

describe('pageStanding: every answer of the server against every state of the list', () => {
  for (const [answerName, answer] of answers) {
    for (const [listName, list] of lists) {
      it(`answer «${answerName}», list ${listName}`, () => {
        const got = pageStanding(answer, list, false);
        expect(`${got.kind}${got.why ? `:${got.why}` : ''}`).toBe(expected(answer, list, false));
      });
    }
    it(`answer «${answerName}», on the phone (no list)`, () => {
      const got = pageStanding(answer, 'unread', true);
      expect(`${got.kind}${got.why ? `:${got.why}` : ''}`).toBe(expected(answer, 'unread', true));
    });
  }

  it('offers Recover only to a kept project, never by default', () => {
    expect(pageStanding({ status: 'deleted' }, 'unread', false).recover).toBe(false);
    expect(pageStanding(undefined, 'unread', false).recover).toBe(false);
    expect(pageStanding({ status: 'kept' }, 'none', false).recover).toBe(false);
    expect(pageStanding({ status: 'kept' }, 'unread', false).recover).toBe(true);
    expect(pageStanding({ status: 'deleted' }, { kept: true }, false).recover).toBe(true);
  });
});
