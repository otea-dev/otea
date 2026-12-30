import { useState } from 'react';
import type { RuleList, RuleView } from '../../api.ts';
import { draftStore, keepDraft, readDraft } from '../detail/note-draft.ts';

// The rules being written and not saved yet, one entry for each project and list, kept on this
// device until they are saved or cancelled: a change of list, of tab or of page loses nothing.

export type Draft = {
  text: string;
  kind: 'always' | 'boards' | 'topics';
  chosen: string[];
  topics: string;
};

export type Opened = Pick<RuleView, 'text' | 'where'>;
export type Editing = { opened: Opened; draft: Draft };
export type ListDrafts = { add?: Draft | undefined; edit: Record<string, Editing> };

const keyOf = (project: string, list: RuleList) => `otea.rule.${project}.${list}`;

function read(key: string): ListDrafts {
  try {
    const kept = JSON.parse(readDraft(draftStore(), key) || 'null') as ListDrafts | null;
    return kept?.edit ? kept : { edit: {} };
  } catch {
    return { edit: {} };
  }
}

export function useRuleDrafts(project: string, list: RuleList) {
  const key = keyOf(project, list);
  const [drafts, setDrafts] = useState(() => read(key));
  const change = (next: (was: ListDrafts) => ListDrafts) => {
    // Read again: what is stored is the one truth, also after a write that answers late.
    const after = next(read(key));
    const empty = !after.add && Object.keys(after.edit).length === 0;
    keepDraft(draftStore(), key, empty ? '' : JSON.stringify(after));
    setDrafts(after);
  };
  return {
    drafts,
    setAdd: (draft: Draft | undefined) => change(({ edit }) => ({ add: draft, edit })),
    setEdit: (ref: string, editing: Editing | undefined) =>
      change(({ add, edit }) => {
        const { [ref]: _gone, ...rest } = edit;
        return { add, edit: editing ? { ...rest, [ref]: editing } : rest };
      }),
  };
}

const whereKey = (where: RuleView['where']) =>
  where.kind === 'always'
    ? where.kind
    : JSON.stringify([...(where.kind === 'boards' ? where.boards : where.topics)].sort()) +
      where.kind;

// Whether the rule is no longer what the editor was opened on.
export const changedSince = (opened: Opened, rule: Opened): boolean =>
  opened.text !== rule.text || whereKey(opened.where) !== whereKey(rule.where);
