// The working copies of the agents (`<repo>/.otea/worktrees/<name>`), as the server and the desk
// read them (app/copies.ts does the work).

import type { AgentStatus } from './agent-status.ts';

// Where the open task of a copy stands, from the judgements every other surface reads.
export type CopySituation =
  | { is: 'stuck' }
  // The person's turn: a question to answer, a review to make, a step of their own.
  | { is: 'yours'; kind: 'question' | 'review' | 'step' }
  | { is: 'waiting'; who: string }
  | { is: 'held'; holder: string; status: AgentStatus }
  | { is: 'queued' };

// Why the copy of a closed task is still there.
export type CopyReason =
  'removing' | 'unknown' | 'locked' | 'half' | 'inside' | 'files' | 'empty' | 'left';

export type CopyHalf = 'rebase' | 'merge' | 'cherry-pick' | 'revert' | 'bisect';

// What deleting a copy would lose, as it was when it was read.
export type CopyLoss = {
  // Files not committed (those git ignores are not counted): how many, and the first few by name.
  files: number;
  names: string[];
  // Commits that are on no branch, tag or remote.
  commits: number;
  // A repository of its own inside (a submodule, a clone).
  inside: boolean;
  // Somebody locked it with git.
  locked: boolean;
  // Otea cannot tell what it holds: git did not answer, or does not list the folder.
  unknown: boolean;
  // What git is half way through in it.
  half: CopyHalf | null;
  // Files git was told not to watch (assume-unchanged, skip-worktree): they may have changed.
  hidden: number;
  // An ignored folder is too big to look through whole for a repository.
  unseen: boolean;
  // An empty folder.
  empty: boolean;
};

export type Copy = {
  // What the page sends back to name it: never a path.
  key: string;
  name: string;
  // The repository's folder name, when the project has more than one.
  repo?: string;
  branch: string | null;
  // The date of its last commit.
  committedAt: string | null;
  // A removal left half way: what is left of the folder.
  removing: boolean;
  // What the page was shown: a delete is refused when the copy is no longer as it was.
  stamp: string;
  loss: CopyLoss;
  // Git did not list the repository's worktrees: whose it is cannot be told, so it is not deleted.
  cannotTell: boolean;
  // Here a folder in use cannot be noticed (only Windows refuses to move one).
  useUnseen: boolean;
} & (
  | {
      group: 'open';
      item: { id: string; title: string };
      situation: CopySituation;
      // Closing the item takes it away, if nothing in it is unsaved.
      goes: boolean;
    }
  | { group: 'closed'; item: { id: string; title: string }; reason: CopyReason }
  | { group: 'none' }
);

export type CopyGroup = Copy['group'];

export const lossNothing = (loss: CopyLoss): boolean =>
  loss.files === 0 &&
  loss.commits === 0 &&
  loss.hidden === 0 &&
  loss.half === null &&
  !loss.inside &&
  !loss.unknown &&
  !loss.unseen;

export const COPY_FILES_SHOWN = 5;
