import { type Standing, type StandingInput, standingOf } from '../../../src/core/standing.ts';

export { type Standing, type StandingInput, standingOf };

// What this page's own delete answered (the server's `status` and flags), kept as it came.
export type Answer =
  | {
      status: 'kept' | 'deleted' | 'finishing';
      held?: boolean | undefined;
      nothingKept?: boolean | undefined;
      conflict?: { home: string; trash: string } | undefined;
    }
  | undefined;

// What the computer's list of kept projects said of it: not read yet (or it cannot be read, as on the
// phone), no entry (nothing is kept), or its entry.
export type ListRead = 'unread' | 'none' | StandingInput;

export type PageStanding = Omit<Standing, 'kind'> & { kind: Standing['kind'] | 'unknown' };

const UNKNOWN: PageStanding = { kind: 'unknown', recover: false, purge: false, days: false };

// What the page of a deleted project may say. Once the list has been read it decides, and `none` means
// nothing is kept; before that (and on the phone, which cannot read it) what the delete answered
// decides, and `deleted` means nothing is kept; with neither, nothing is known.
export function pageStanding(answer: Answer, list: ListRead, phone: boolean): PageStanding {
  if (!phone && list !== 'unread') {
    return list === 'none' ? standingOf({}) : standingOf(list);
  }
  if (!answer) return UNKNOWN;
  if (answer.status === 'finishing') return standingOf({ finishing: true });
  if (answer.status === 'deleted') return standingOf({});
  return standingOf({ kept: true, conflict: answer.conflict, dataMissing: answer.nothingKept });
}
