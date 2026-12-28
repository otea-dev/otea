// What a person is told of their report, read from what the owner does to the issue (README,
// «Closing an issue»). It says only what GitHub says.

import type { IssueState } from './github.ts';

export type ReportState = 'received' | 'in_progress' | 'done' | 'not_planned';

const VERSION = /^v?(\d+\.\d+\.\d+)$/;

const newestFirst = (a: string, b: string) => b.localeCompare(a, 'en', { numeric: true });

const DONE = 'listo:';

// The milestone's title, or a label `listo:<version>`; of several labels, the newest, so that
// nothing is announced before it is surely there.
function doneIn(issue: IssueState): string | undefined {
  const milestone = VERSION.exec(issue.milestone?.title ?? '')?.[1];
  if (milestone) return milestone;
  return issue.labels.nodes
    .map(({ name }) =>
      name.startsWith(DONE) ? VERSION.exec(name.slice(DONE.length))?.[1] : undefined,
    )
    .filter((version) => version !== undefined)
    .sort(newestFirst)[0];
}

export function stateOf(issue: IssueState): { state: ReportState; version?: string } {
  if (issue.state === 'OPEN') {
    const working = issue.labels.nodes.some(({ name }) => name.toLowerCase() === 'en curso');
    return { state: working ? 'in_progress' : 'received' };
  }
  if (issue.stateReason === 'NOT_PLANNED') return { state: 'not_planned' };
  // Closed as a duplicate says neither that it was done nor that it will not be.
  if (issue.stateReason === 'DUPLICATE') return { state: 'received' };
  const version = doneIn(issue);
  return { state: 'done', ...(version ? { version } : {}) };
}
