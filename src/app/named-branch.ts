import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { CopyMark } from './copy.ts';
import type { Ran } from './run-tree.ts';

// WHOSE BRANCH IT IS. One rule for a claim, of a new copy or of one already at the item's path
// (app/copy.ts):
//
//   A branch is the item's own when Otea made it for this item, or when a handoff of this item
//   recorded its name and it holds a commit recorded there that the base does not; and never when it
//   is a branch the repository lives on, a protected one or another open item's.
//
// «Otea made it» is the mark of the copy (not borrowed), or a name Otea gives this item which Otea
// itself wrote in the Branch, unchanged since (the copy was removed). An agent writes the Branch, and
// Otea commits and pushes where the copy is, so what cannot be proved is refused with what to do,
// never guessed, and only a branch Otea made is written in the item as Otea's. Every name is compared
// as git has it, never as typed.
//
// THE TIDY OF A CLOSED ITEM (app/tidy.ts) deletes a merged branch only when it is proved the
// item's own: the mark says Otea made it or, with no mark (a worktree the agent made by hand), it is
// named for the item or was made with the worktree; never one the repository lives on (`livedOn`).
//
// THE HANDOFF ASKS NO PROOF (`otea handoff --commit`, `--push`). The agent holds the item and stands
// in its folder, on a branch it chose (`git worktree add`, as the worker's text says), while a claim
// hands a branch to someone who does not know it. So a handoff is refused only for what is known to
// be wrong: a protected or default branch, another open item's, one the item does not name
// (app/item-copy.ts), or a copy of Otea's that stands on another branch than it was made on with no
// handoff of this item to prove that one.

// The branches a repository lives on, whatever an item says: the usual names, and the one origin
// gives by default ('' when it gives none).
const LIVED_ON = new Set(['main', 'master', 'develop', 'development', 'dev', 'trunk']);
export const livedOn = (branch: string, byDefault: string): boolean =>
  LIVED_ON.has(branch.toLowerCase()) || branch === byDefault;

// The mark says Otea made `branch` for `id`; a mark that says otherwise keeps it from the tidy.
export const madeByOtea = (mark: CopyMark | undefined, id: string, branch: string): boolean =>
  mark !== undefined && mark.id === id && mark.branch === branch && mark.borrowed !== true;

// The shape of the names Otea gives the branches of `id` (copy.ts `branchFor`).
const oteaNames = (id: string, branch: string): boolean => {
  const slash = branch.indexOf('/');
  return (
    /^[a-z][a-z0-9-]{0,19}$/.test(branch.slice(0, slash)) &&
    branch.slice(slash + 1).startsWith(`${id}-`)
  );
};

// What the item's records say (app/own-copy.ts reads them).
export type Named = {
  // What the item's Branch field says.
  branch: string;
  // Otea wrote that value itself, and nobody changed it since.
  written: boolean;
  // The branch and commit each handoff of this item recorded, oldest first.
  recorded: readonly { branch: string; commit: string }[];
  // The branches the project's boards protect.
  guarded: readonly string[];
  // The other open items of the project and the branch each names.
  others: readonly { id: string; branch: string }[];
};

// The folder already at the item's path: the branch it is on and Otea's mark in it.
export type Folder = { path: string; branch: string; mark: CopyMark | undefined };

export type Look = (args: string[], options?: { remote: true }) => Promise<Ran>;

export type Judged =
  // The item names no branch that exists (or the base, or its own one already in the base: `landed`):
  // the copy gets a new one.
  | { fresh: true; landed?: true; lines?: string[] }
  // The branch is the item's own: `from` is the commit to make it at when it is not here yet, `made`
  // that Otea made it (else it is borrowed).
  | { branch: string; tip: string; from?: string; made: boolean; lines: string[] }
  // It is not proved, or cannot be had safely: no copy, and the item's Branch stays as it is.
  | { why: string };

class Silent extends Error {}

const shaOf = (ran: Ran): string | undefined => /^[0-9a-f]{40,64}$/m.exec(ran.output)?.[0];

const answered = (ran: Ran): boolean => ran.started && !ran.timedOut && ran.code !== null;

// The answer of a git call that says yes (0) or no (1); anything else is no answer.
async function yes(look: Look, args: string[]): Promise<boolean> {
  const ran = await look(args);
  if (answered(ran) && (ran.code === 0 || ran.code === 1)) return ran.code === 0;
  throw new Silent(args.join(' '));
}

async function said(look: Look, args: string[]): Promise<string[]> {
  const ran = await look(args);
  if (!ran.started || ran.code !== 0) throw new Silent(args.join(' '));
  return ran.output.split(/\r?\n/).filter((line) => line !== '' && !line.startsWith('warning: '));
}

const objectAt = async (look: Look, name: string): Promise<string> => {
  const ran = await look(['rev-parse', '--verify', '--quiet', name]);
  const sha = shaOf(ran);
  if (ran.code !== 0 || sha === undefined) throw new Silent(`rev-parse ${name}`);
  return sha;
};

type Refs = { heads: Set<string>; remotes: Set<string> };

async function refsOf(look: Look): Promise<Refs> {
  const all = await said(look, ['for-each-ref', '--format=%(refname)', 'refs/heads']);
  const remote = await said(look, ['for-each-ref', '--format=%(refname)', 'refs/remotes']);
  return {
    heads: new Set(all.map((ref) => ref.slice('refs/heads/'.length))),
    remotes: new Set(remote.map((ref) => ref.slice('refs/remotes/'.length))),
  };
}

// The name git has for `name` among its local and origin branches: itself, or the one it resolves to
// where the file system takes another case for it. Undefined when it is none of them.
async function listed(look: Look, refs: Refs, name: string): Promise<string | undefined> {
  if (refs.heads.has(name) || refs.remotes.has(`origin/${name}`)) return name;
  const lower = name.toLowerCase();
  const near = [
    ...[...refs.heads].map((each) => ['refs/heads/', each] as const),
    ...[...refs.remotes].flatMap((each) =>
      each.startsWith('origin/') ? [['refs/remotes/origin/', each.slice(7)] as const] : [],
    ),
  ].filter(([, each]) => each.toLowerCase() === lower);
  for (const [prefix, each] of near)
    if (await yes(look, ['rev-parse', '--verify', '--quiet', `${prefix}${name}`])) return each;
  return undefined;
}

// What origin says of a branch it was not seen to have: there, not there, or no answer.
async function onOrigin(look: Look, name: string): Promise<'there' | 'gone' | 'silent'> {
  const ran = await look(['ls-remote', '--exit-code', '--heads', 'origin', `refs/heads/${name}`], {
    remote: true,
  });
  if (ran.started && !ran.timedOut && ran.code === 0) return 'there';
  return ran.started && ran.code === 2 ? 'gone' : 'silent';
}

const fetch = (look: Look, name: string) =>
  look(['fetch', '--quiet', 'origin', `+refs/heads/${name}:refs/remotes/origin/${name}`], {
    remote: true,
  });

// The default branch of origin, as last seen of it, or asked of it: '' when it has none to say,
// null when it cannot be known.
async function defaultOfOrigin(look: Look): Promise<string | null> {
  const here = await look(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  const known = /^refs\/remotes\/origin\/(.+)$/m.exec(here.output)?.[1];
  if (here.code === 0 && known !== undefined) return known.trim();
  const asked = await look(['ls-remote', '--symref', 'origin', 'HEAD'], { remote: true });
  if (!asked.started || asked.timedOut || asked.code !== 0) return null;
  return /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(asked.output)?.[1] ?? '';
}

const read = (file: string): string => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
};

// The way out of a folder a claim will not use. Never «remove it»: on Windows `git worktree remove`
// goes through a junction and empties what it points at (app/tidy.ts). A move is a rename.
const moveAside = (folder: string): string =>
  `move that folder aside (git worktree move "${folder}" "${folder}-old"; do not remove it with git, which on Windows goes through a linked node_modules and empties the folder it points at)`;

// What to do about a worktree git still lists whose folder is not there. Never `git worktree prune`,
// which takes every such entry of the repository; `remove` takes this one.
export const goneWorktree = (folder: string): string =>
  `${folder}, a folder that is not there: if it was deleted, run git worktree remove "${folder}" (if it is on a drive that is off, connect it instead), then claim again`;

// Why `branch` is taken by a folder, and what to do, or undefined: checked out, or under a rebase or
// a bisect there (the folder is then detached, and git's listing does not name the branch).
async function busy(look: Look, checkout: string, branch: string): Promise<string | undefined> {
  const takenBy = (how: string, folder: string) =>
    existsSync(folder)
      ? `${how} in ${folder}: finish there or switch that folder to another branch, then claim again`
      : `${how} in ${goneWorktree(folder)}`;
  let folder = '';
  for (const line of await said(look, ['worktree', 'list', '--porcelain'])) {
    if (line.startsWith('worktree ')) folder = line.slice('worktree '.length);
    else if (line === `branch refs/heads/${branch}`) return takenBy('checked out', folder);
  }
  const [dir] = await said(look, ['rev-parse', '--git-common-dir']);
  if (dir === undefined) throw new Silent('rev-parse --git-common-dir');
  const common = resolve(checkout, dir);
  const linked = join(common, 'worktrees');
  const gitDirs = [common, ...(existsSync(linked) ? readdirSync(linked) : [])].map((each) =>
    resolve(linked, each),
  );
  for (const gitDir of gitDirs) {
    const rebased = ['rebase-merge', 'rebase-apply'].some(
      (how) => read(join(gitDir, how, 'head-name')) === `refs/heads/${branch}`,
    );
    const bisected = read(join(gitDir, 'BISECT_START')) === branch;
    if (rebased || bisected) {
      const at = gitDir === common ? checkout : dirname(read(join(gitDir, 'gitdir')) || gitDir);
      return takenBy(`under ${rebased ? 'rebase' : 'bisect'}`, at);
    }
  }
  return undefined;
}

// The branch a name written in the item means: a branch of this repository or of origin by its name
// as git has it, or why it is one Otea does not take. Undefined: it names no branch.
async function branchMeant(
  look: Look,
  refs: Refs,
  name: string,
  origin: boolean,
): Promise<{ branch: string } | { why: string } | undefined> {
  if (name === '' || name.startsWith('-')) return undefined;
  const valid = await look(['check-ref-format', '--branch', name]);
  if (!answered(valid)) throw new Silent(`check-ref-format ${name}`);
  if (valid.code !== 0) return undefined;
  const branch = await listed(look, refs, name);
  if (branch !== undefined) return { branch };
  const full = await look(['rev-parse', '--verify', '--quiet', '--symbolic-full-name', name]);
  if (!answered(full)) throw new Silent(`rev-parse ${name}`);
  const elsewhere = /^refs\/(?:heads|remotes)\/\S+$/m.exec(full.output)?.[0];
  // Its own name already, on a remote that is not origin: only a branch here is missing.
  const remote = [...refs.remotes].find((each) => each.slice(each.indexOf('/') + 1) === name);
  if (elsewhere === undefined && remote !== undefined)
    return {
      why: `the branch ${name} is only on ${remote.slice(0, remote.indexOf('/'))}: make it here (git branch ${name} ${remote}), then claim again`,
    };
  if (elsewhere !== undefined) return { why: anotherWay(name, elsewhere) };
  if (!origin) return undefined;
  const there = await onOrigin(look, name);
  if (there === 'silent')
    return {
      why: `no branch ${name} is here and origin did not answer, so Otea cannot tell whether it holds the item's work: claim again when origin answers`,
    };
  return there === 'there' ? { branch: name } : undefined;
}

const anotherWay = (name: string, branch: string): string =>
  `the item names ${name}, which is ${branch} written another way: set its Branch to the branch's own name (otea update)`;

type Asked = {
  checkout: string;
  id: string;
  base: string;
  baseCommit: string;
  named: Named;
  folder?: Folder;
  // A handoff asks about the folder it commits in, not a claim about one it would give out.
  handoff?: true;
};

// Whether the copy of an item may be on the branch it names, or, with `folder`, may stay on the one
// it is on.
export async function judgeNamed(look: Look, asked: Asked): Promise<Judged> {
  try {
    return await judge(look, asked);
  } catch (error) {
    if (!(error instanceof Silent)) throw error;
    return {
      why: `git did not answer about the branch of the item (git ${error.message}): claim again`,
    };
  }
}

async function judge(
  look: Look,
  { checkout, id, base, baseCommit, named, folder, handoff }: Asked,
): Promise<Judged> {
  const written = named.branch;
  if (folder === undefined && (written === '' || written === base)) return { fresh: true };
  const origin = (await said(look, ['remote'])).includes('origin');
  const refs = await refsOf(look);
  const name = async (other: string) => (await listed(look, refs, other)) ?? other;
  const baseName = await name(base);

  let branch: string;
  let switched = false;
  if (folder === undefined) {
    const meant = await branchMeant(look, refs, written, origin);
    if (meant === undefined)
      return {
        fresh: true,
        // A name Otea wrote is about to be written over: the old one is said.
        ...(named.written
          ? {
              lines: [
                `${written}, the branch the item named, is not here or on origin: this copy is on a new one.`,
              ],
            }
          : {}),
      };
    if ('why' in meant) return meant;
    branch = meant.branch;
    if (branch === baseName) return { fresh: true };
  } else {
    branch = folder.branch;
    const was = folder.mark?.branch ?? '';
    switched = was !== '' && was !== branch;
    // A handoff may still prove the branch by its records, below.
    if (switched && !handoff)
      return {
        why: `${folder.path} was made on ${was} and is on ${branch} now: ${refs.heads.has(was) ? `switch it back (git switch ${was} there)` : `${was} is gone, so if it was renamed give it its name back (git branch -m ${was} there)`}, or ${moveAside(folder.path)}, then claim again`,
      };
  }
  const made =
    !switched &&
    (madeByOtea(folder?.mark, id, branch) ||
      (named.written && written === branch && oteaNames(id, branch)));
  // What the refusals speak of, and how to leave it.
  const subject = folder ? `${folder.path} is on ${branch}` : `the item names ${branch}`;

  const byDefault = origin ? await defaultOfOrigin(look) : '';
  let held = livedOn(branch, byDefault ? await name(byDefault) : '');
  for (const each of [base, ...named.guarded])
    if (each !== '' && branch === (await name(each))) held = true;
  if (held)
    return {
      why: `${subject}, a protected or default branch, where Otea does no work: ${folder ? `switch that folder to the item’s own branch, or ${moveAside(folder.path)}` : "set its Branch to the item's own branch (otea update), or empty it for a new one"}`,
    };
  const taken: string[] = [];
  for (const other of named.others)
    if (other.branch !== '' && branch === (await name(other.branch))) taken.push(other.id);
  if (taken.length > 0)
    return {
      why: `${subject}, but ${taken.join(', ')} also name${taken.length === 1 ? 's' : ''} ${branch}, so its work may be theirs: ask the person which item it is (otea ask)`,
    };

  if (handoff && !switched) return { branch, tip: '', made, lines: [] };
  const wrongCopy = `its copy was made on ${folder?.mark?.branch} and is on ${branch} now, which no handoff of it proves. If the work in it is the item's, commit it yourself in that copy and hand in without --commit`;
  if (handoff && baseCommit === '') return { why: wrongCopy };

  if (folder !== undefined && !handoff && written !== branch) {
    // The item's Branch was changed since: it is not written over with the folder's.
    if (written !== '' && written !== base) {
      const meant = await branchMeant(look, refs, written, origin);
      if (meant !== undefined && 'why' in meant) return meant;
      if (meant !== undefined && meant.branch !== branch && meant.branch !== baseName)
        return {
          why: `its copy is on ${branch}, but the item names ${meant.branch}: set its Branch to ${branch} (otea update), or ${moveAside(folder.path)} for a claim to judge ${meant.branch}`,
        };
    }
    if (!made)
      return {
        why: `${subject}, a worktree Otea did not make, and the item's Branch does not say ${branch}: work there yourself, or set its Branch to ${branch} (otea update) once a handoff has recorded it`,
      };
  } else if (folder === undefined && branch !== written && !made)
    return { why: anotherWay(written, branch) };

  if (byDefault === null && !made)
    return {
      why: `origin did not answer, so Otea cannot know its default branch and whether ${branch} is it: claim again when origin answers`,
    };
  const mine: string[] = [];
  for (const each of named.recorded)
    if (branch === (await name(each.branch))) mine.push(each.commit);
  const unproved = `if it holds the item's work, ${folder ? 'work there yourself' : 'make the copy yourself'}; else ${folder ? moveAside(folder.path) : 'set its Branch to the right one, or empty it for a new one (otea update)'}`;
  if (!made && mine.length === 0)
    return {
      why: handoff ? wrongCopy : `${branch} is a name no handoff of it recorded: ${unproved}`,
    };

  const lines: string[] = [];
  const here = refs.heads.has(branch)
    ? await objectAt(look, `refs/heads/${branch}^{commit}`)
    : undefined;
  let there: string | undefined;
  if (origin) {
    const got = await fetch(look, branch);
    const state = got.started && got.code === 0 ? 'there' : await onOrigin(look, branch);
    if (state === 'silent')
      lines.push(`Otea could not ask origin about ${branch}: it may have later commits.`);
    else if (state === 'there' && got.code !== 0)
      lines.push(`Otea could not fetch ${branch} from origin: it may have later commits.`);
    if (state !== 'gone') {
      const tracked = `refs/remotes/origin/${branch}`;
      if (await yes(look, ['show-ref', '--verify', '--quiet', tracked]))
        there = await objectAt(look, `${tracked}^{commit}`);
      else if (state === 'there') throw new Silent(`fetch origin ${branch}`);
    }
  }
  if (here === undefined && there === undefined)
    return {
      why: `${branch} is not here and could not be had from origin: claim again when origin has it and answers, or set the item's Branch to the right one (otea update)`,
    };

  const holds = (ancestor: string, commit: string) =>
    yes(look, ['merge-base', '--is-ancestor', ancestor, commit]);
  const known: string[] = [];
  for (const commit of mine) if (await yes(look, ['cat-file', '-e', commit])) known.push(commit);

  // Whether the base has all `commit` brings: an ancestor, or merging it changes nothing (a squash, a
  // rebase: the push gate's reading). A conflict cannot be told apart, and is said.
  let conflicts = false;
  const inBase = async (commit: string) => {
    if (await holds(commit, baseCommit)) return true;
    const merged = await look(['merge-tree', '--write-tree', baseCommit, commit]);
    if (!answered(merged)) throw new Silent('merge-tree');
    if (merged.code === 1) conflicts = true;
    return merged.code === 0 && shaOf(merged) === (await objectAt(look, `${baseCommit}^{tree}`));
  };
  let landed = mine.length > 0 && known.length === mine.length;
  for (const commit of [...known, here, there])
    if (landed && commit !== undefined) landed = await inBase(commit);
  if (landed) {
    const gone = `${branch} is in ${base} already`;
    if (folder === undefined)
      return { fresh: true, landed: true, lines: [...lines, `${gone}: this copy starts from it.`] };
    if (!made)
      return {
        why: `${gone}, so nothing shows the folder is still for this item: ${moveAside(folder.path)} for a new copy`,
      };
    lines.push(`${gone}: check that before you add to it.`);
  }

  if (!made) {
    let proved = false;
    for (const commit of known) {
      // A commit the base has proves nothing: any branch cut from the base holds it.
      if (await holds(commit, baseCommit)) continue;
      for (const side of [here, there])
        if (side !== undefined && (await holds(commit, side))) proved = true;
    }
    if (!proved)
      return {
        why: `nothing shows ${branch} holds this item's work (no commit its handoff recorded that ${base} lacks is there): ${unproved}`,
      };
  }
  if (conflicts && !landed)
    lines.push(
      `${branch} conflicts with ${base}: if it was merged there by squash or rebase, check before you add to it.`,
    );

  if (folder !== undefined) {
    // The folder is the agent's: what origin has beyond it is said, never brought.
    if (here !== undefined && there !== undefined && !(await holds(there, here)))
      lines.push(
        `Your copy lacks commits of origin/${branch}: run git merge origin/${branch} in it before you work.`,
      );
    return { branch, tip: here ?? (there as string), made, lines };
  }

  let tip = (here ?? there) as string;
  if (here !== undefined && there !== undefined && here !== there) {
    if (await holds(here, there)) tip = there;
    else if (!(await holds(there, here)))
      return {
        why: `${branch} here and origin/${branch} have diverged: bring them together (merge origin/${branch} into ${branch}), then claim again`,
      };
  }
  const taking = await busy(look, checkout, branch);
  if (taking !== undefined) return { why: `${branch} is ${taking}` };
  if (here !== undefined && tip !== here) {
    const moved = await look(['update-ref', `refs/heads/${branch}`, tip, here]);
    if (!moved.started || moved.code !== 0)
      return {
        why: `${branch} is behind origin/${branch} and git would not bring it up to it: update it, then claim again`,
      };
  }
  if (!made) {
    const [count] = await said(look, ['rev-list', '--count', `${baseCommit}..${tip}`]);
    lines.push(
      `${branch} is not a branch Otea made: it holds ${count} commit${count === '1' ? '' : 's'} over ${base}.`,
    );
  }
  return { branch, tip, made, lines, ...(here === undefined ? { from: tip } : {}) };
}
