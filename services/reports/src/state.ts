// What a person is told of their report, read from what the owner does to the issue (README,
// «Closing an issue»). It says only what GitHub says.

import type { IssueState } from './github.ts';
import { cleanText } from './report.ts';

export type ReportState = 'received' | 'in_progress' | 'done' | 'not_planned';

export const VERSION = /^v?(\d+\.\d+\.\d+)$/;

const newestFirst = (a: string, b: string) => b.localeCompare(a, 'en', { numeric: true });

const DONE = 'listo:';
const PLANNED = 'para:';

// What a comment of the owner's begins with to be the person's to read. Any other is internal.
export const REPLY = /^\s*respuesta:/i;
export const REPLY_LENGTH = 500;

// The milestone's title, or a label with the version (`listo:` or `para:`); of several labels, the newest, so that
// nothing is announced before it is surely there.
function versionOf(issue: IssueState, label: string): string | undefined {
  const milestone = VERSION.exec(issue.milestone?.title ?? '')?.[1];
  if (milestone) return milestone;
  return issue.labels.nodes
    .map(({ name }) =>
      name.startsWith(label) ? VERSION.exec(name.slice(label.length))?.[1] : undefined,
    )
    .filter((version) => version !== undefined)
    .sort(newestFirst)[0];
}

// The last comment written for the person, whole up to its limit.
function replyOf(issue: IssueState): string | undefined {
  const last = issue.comments.nodes.findLast(({ body }) => REPLY.test(body));
  if (!last) return undefined;
  const text = [...cleanText(last.body.replace(REPLY, '')).trim()];
  if (text.length > REPLY_LENGTH) return `${text.slice(0, REPLY_LENGTH - 1).join('')}…`;
  return text.join('') || undefined;
}

export type Standing = { state: ReportState; version?: string; reply?: string };

export function stateOf(issue: IssueState): Standing {
  const reply = replyOf(issue);
  return { ...standing(issue), ...(reply ? { reply } : {}) };
}

// `version`: of what is done, where it is; of what is open, where it is meant to be.
function standing(issue: IssueState): Standing {
  if (issue.state === 'OPEN') {
    const working = issue.labels.nodes.some(({ name }) => name.toLowerCase() === 'en curso');
    const version = versionOf(issue, PLANNED);
    if (version) return { state: 'in_progress', version };
    return { state: working ? 'in_progress' : 'received' };
  }
  if (issue.stateReason === 'NOT_PLANNED') return { state: 'not_planned' };
  // Closed as a duplicate says neither that it was done nor that it will not be.
  if (issue.stateReason === 'DUPLICATE') return { state: 'received' };
  const version = versionOf(issue, DONE);
  return { state: 'done', ...(version ? { version } : {}) };
}
