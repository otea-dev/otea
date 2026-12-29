// What saving a report changes in its issue, by the conventions state.ts reads. Pure: the preview
// is `stateOf` over `applied(plan())`, and a save writes the steps of that same plan.

import type { IssueState } from '../github.ts';
import { cleanText } from '../report.ts';
import { REPLY_LENGTH, type ReportState, type Standing, stateOf, VERSION } from '../state.ts';

export const STATES = ['received', 'in_progress', 'done', 'not_planned'] as const;

// What of an issue says how its report stands.
export type Facts = Omit<IssueState, 'number'>;

export interface Draft {
  state: ReportState;
  // Empty when none.
  version: string;
  reply: string;
}

export interface Patch {
  state?: 'open' | 'closed';
  state_reason?: 'completed' | 'not_planned' | 'reopened';
  milestone?: null;
}

export type Step =
  | { do: 'reply'; body: string }
  | { do: 'add_label'; name: string }
  | { do: 'remove_label'; name: string }
  | { do: 'patch'; change: Patch };

export type Problem = 'bad_version' | 'reply_too_long' | 'reason_needed';

const WORKING = 'en curso';

const takesVersion = (state: ReportState) => state === 'in_progress' || state === 'done';

// As it is written and compared: no `v`, nothing where the state takes none.
export function tidy({ state, version, reply }: Draft): Draft {
  const typed = takesVersion(state) ? version.trim() : '';
  return { state, version: VERSION.exec(typed)?.[1] ?? typed, reply: cleanText(reply).trim() };
}

export function problemOf(draft: Draft): Problem | undefined {
  const { state, version, reply } = tidy(draft);
  if (version && !VERSION.test(version)) return 'bad_version';
  if ([...reply].length > REPLY_LENGTH) return 'reply_too_long';
  if (state === 'not_planned' && !reply) return 'reason_needed';
}

export function plan(facts: Facts, given: Draft): Step[] {
  const draft = tidy(given);
  const now: Standing = stateOf({ number: 0, ...facts });
  const steps: Step[] = [];
  // Only what changed is posted. An empty one takes the last from the person's sight.
  if (draft.reply !== (now.reply ?? '')) {
    steps.push({ do: 'reply', body: draft.reply ? `Respuesta: ${draft.reply}` : 'Respuesta:' });
  }
  // As it stands already: nothing of the issue is touched.
  if (draft.state === now.state && draft.version === (now.version ?? '')) return steps;

  const { state, version } = draft;
  const milestone = VERSION.exec(facts.milestone?.title ?? '')?.[1];
  const wanted = version ? `${state === 'done' ? 'listo' : 'para'}:${version}` : undefined;
  const names = facts.labels.nodes.map((label) => label.name);
  const removed: Step[] = [];
  for (const name of names) {
    const working = name.toLowerCase() === WORKING && state !== 'in_progress';
    const versioned =
      /^(listo|para):/.test(name) && VERSION.test(name.slice(name.indexOf(':') + 1));
    if (working || (versioned && name !== wanted)) removed.push({ do: 'remove_label', name });
  }
  if (state === 'in_progress' && !names.some((name) => name.toLowerCase() === WORKING)) {
    steps.push({ do: 'add_label', name: WORKING });
  }
  // A milestone wins over a label: one that says the same version is enough, any other goes.
  if (wanted && milestone !== version && !names.includes(wanted)) {
    steps.push({ do: 'add_label', name: wanted });
  }
  const clear = state !== 'not_planned' && milestone !== undefined && milestone !== version;

  const patches: Patch[] = [];
  if (state === 'received' || state === 'in_progress') {
    if (facts.state === 'CLOSED') patches.push({ state: 'open', state_reason: 'reopened' });
  } else {
    const reason = state === 'done' ? 'completed' : 'not_planned';
    const close: Patch = { state: 'closed', state_reason: reason };
    if (facts.state === 'OPEN') patches.push(close);
    else if (facts.stateReason !== reason.toUpperCase()) {
      // GitHub changes why an issue is closed only when it is closed again.
      patches.push({ state: 'open', state_reason: 'reopened' }, close);
    }
  }
  if (clear) {
    if (patches[0]) patches[0] = { ...patches[0], milestone: null };
    else patches.push({ milestone: null });
  }
  return [...steps, ...patches.map((change): Step => ({ do: 'patch', change })), ...removed];
}

export function applied(facts: Facts, steps: Step[]): Facts {
  let { state, stateReason, milestone } = facts;
  let labels = facts.labels.nodes.map((label) => label.name);
  const comments = facts.comments.nodes.map((comment) => comment.body);
  for (const step of steps) {
    if (step.do === 'reply') comments.push(step.body);
    else if (step.do === 'add_label') labels.push(step.name);
    else if (step.do === 'remove_label') labels = labels.filter((name) => name !== step.name);
    else {
      if (step.change.milestone === null) milestone = null;
      if (step.change.state) {
        state = step.change.state === 'open' ? 'OPEN' : 'CLOSED';
        stateReason = step.change.state_reason?.toUpperCase() ?? null;
      }
    }
  }
  return {
    state,
    stateReason,
    milestone,
    labels: { nodes: labels.map((name) => ({ name })) },
    comments: { nodes: comments.map((body) => ({ body })) },
  };
}
