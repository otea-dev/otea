import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Ran } from './run-tree.ts';

// Whether the copy of an item may go on the branch the item already names (app/copy.ts). An agent
// writes that name, and Otea commits and pushes where the copy is, so the branch is taken only when
// its NAME is provably the item's own (Otea wrote it in the item and nobody changed it since, or a
// handoff of this item recorded that name and the branch holds the commit recorded with it), is no
// protected or default branch and no other open item's. Every name is compared as git has it (the
// case of a letter, a tag of the same name, another way to write a ref), never as typed.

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

export type Look = (args: string[], options?: { remote: true }) => Promise<Ran>;

export type Judged =
  // The item names no branch that exists (or the base, or its own one already merged): the copy
  // gets a new one.
  | { fresh: true; lines?: string[] }
  // The branch is the item's own: `from` is the commit to make it at when it is not here yet.
  | { branch: string; tip: string; from?: string; lines: string[] }
  // It exists and Otea will not take it: no copy, and the item's Branch stays as it is.
  | { why: string };

class Silent extends Error {}

const shaOf = (ran: Ran): string | undefined => /^[0-9a-f]{40,64}$/m.exec(ran.output)?.[0];

// The answer of a git call that says yes (0) or no (`no`); anything else is no answer.
async function yes(look: Look, args: string[], no = 1): Promise<boolean> {
  const ran = await look(args);
  if (ran.started && !ran.timedOut && ran.code === 0) return true;
  if (ran.started && ran.code === no) return false;
  throw new Silent(args.join(' '));
}

async function said(look: Look, args: string[]): Promise<string[]> {
  const ran = await look(args);
  if (!ran.started || ran.code !== 0) throw new Silent(args.join(' '));
  return ran.output.split(/\r?\n/).filter((line) => line !== '' && !line.startsWith('warning: '));
}

const commitAt = async (look: Look, ref: string): Promise<string> => {
  const ran = await look(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  const sha = shaOf(ran);
  if (ran.code !== 0 || sha === undefined) throw new Silent(`rev-parse ${ref}`);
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
  for (const [prefix, each] of near) {
    const ran = await look(['rev-parse', '--verify', '--quiet', `${prefix}${name}`]);
    if (ran.code === 0) return each;
  }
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

// Why `branch` is taken by a folder, or undefined: checked out, or under a rebase or a bisect there
// (the folder is then detached, and git's listing of worktrees does not name the branch).
async function busy(look: Look, checkout: string, branch: string): Promise<string | undefined> {
  let folder: string | undefined;
  for (const line of await said(look, ['worktree', 'list', '--porcelain'])) {
    if (line.startsWith('worktree ')) folder = line.slice('worktree '.length);
    else if (line === `branch refs/heads/${branch}`) return `checked out in ${folder}`;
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
      return `under ${rebased ? 'rebase' : 'bisect'} in ${at}`;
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
  if (!valid.started || valid.code === null) throw new Silent(`check-ref-format ${name}`);
  if (valid.code !== 0) return undefined;
  const branch = await listed(look, refs, name);
  if (branch !== undefined) return { branch };
  const full = await look(['rev-parse', '--verify', '--quiet', '--symbolic-full-name', name]);
  const other =
    /^refs\/(?:heads|remotes)\/\S+$/m.exec(full.output)?.[0] ??
    [...refs.remotes].find((each) => each.slice(each.indexOf('/') + 1) === name);
  if (other !== undefined)
    return {
      why: `the item names ${name}, which is ${other} written another way: set its Branch to the branch's own name (otea update)`,
    };
  if (!origin) return undefined;
  const there = await onOrigin(look, name);
  if (there === 'silent')
    return {
      why: `no branch ${name} is here and origin did not answer, so Otea cannot tell whether it holds the item's work: claim again when origin answers`,
    };
  return there === 'there' ? { branch: name } : undefined;
}

export async function judgeNamed(
  look: Look,
  {
    checkout,
    base,
    baseCommit,
    named,
  }: { checkout: string; base: string; baseCommit: string; named: Named },
): Promise<Judged> {
  try {
    return await judge(look, checkout, base, baseCommit, named);
  } catch (error) {
    if (!(error instanceof Silent)) throw error;
    return {
      why: `git did not answer about the branch the item names (git ${error.message}): claim again`,
    };
  }
}

async function judge(
  look: Look,
  checkout: string,
  base: string,
  baseCommit: string,
  named: Named,
): Promise<Judged> {
  const written = named.branch;
  if (written === '' || written === base) return { fresh: true };
  const origin = (await said(look, ['remote'])).includes('origin');
  const refs = await refsOf(look);
  const meant = await branchMeant(look, refs, written, origin);
  if (meant === undefined) return { fresh: true };
  if ('why' in meant) return meant;
  const { branch } = meant;
  const name = async (other: string) => (await listed(look, refs, other)) ?? other;
  if (branch === (await name(base))) return { fresh: true };

  const byDefault = origin ? await defaultOfOrigin(look) : '';
  for (const each of [...named.guarded, 'main', 'master', byDefault ?? ''])
    if (each !== '' && branch === (await name(each)))
      return {
        why: `the item names ${branch}, a protected or default branch, where no copy is made: set its Branch to the item's own branch (otea update), or empty it for a new one`,
      };
  const taken: string[] = [];
  for (const other of named.others)
    if (other.branch !== '' && branch === (await name(other.branch))) taken.push(other.id);
  if (taken.length > 0)
    return {
      why: `${taken.join(', ')} also name${taken.length === 1 ? 's' : ''} ${branch}, so its work may be theirs: ask the person which item it is (otea ask)`,
    };
  // Otea's own name is the item's; any other must be one a handoff recorded, and no default.
  if (byDefault === null && !named.written)
    return {
      why: `origin did not answer, so Otea cannot know its default branch and whether ${branch} is it: claim again when origin answers`,
    };
  const mine: string[] = [];
  for (const each of named.recorded)
    if (branch === (await name(each.branch))) mine.push(each.commit);
  if (!named.written && mine.length === 0)
    return {
      why: `${branch} is a name no handoff of it recorded: if it holds the item's work, make the copy yourself; else set its Branch to the right one, or empty it for a new one (otea update)`,
    };

  const lines: string[] = [];
  const here = refs.heads.has(branch) ? await commitAt(look, `refs/heads/${branch}`) : undefined;
  let there: string | undefined;
  if (origin) {
    const got = await fetch(look, branch);
    const state = got.started && got.code === 0 ? 'there' : await onOrigin(look, branch);
    if (state === 'silent')
      lines.push(`Otea could not ask origin about ${branch}: it may have later commits.`);
    if (state !== 'gone') {
      const tracked = `refs/remotes/origin/${branch}`;
      if (await yes(look, ['show-ref', '--verify', '--quiet', tracked]))
        there = await commitAt(look, tracked);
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
  for (const commit of mine)
    if ((await look(['cat-file', '-e', `${commit}^{commit}`])).code === 0) known.push(commit);
  const every = async (commits: (string | undefined)[], of: string) => {
    for (const commit of commits)
      if (commit !== undefined && !(await holds(commit, of))) return false;
    return true;
  };
  // Its own branch, handed off and since merged: the work is in the base, where a new one starts.
  if (mine.length > 0 && known.length === mine.length)
    if ((await every(known, baseCommit)) && (await every([here, there], baseCommit)))
      return { fresh: true, lines: [`${branch} is in ${base} already: this copy starts from it.`] };
  const own = async (commit: string | undefined) => {
    if (commit === undefined) return false;
    for (const each of known) if (await holds(each, commit)) return true;
    return false;
  };
  if (!named.written && !(await own(here)) && !(await own(there)))
    return {
      why: `nothing shows ${branch} holds this item's work (the commit its handoff recorded is not there): if it does, make the copy yourself; else set its Branch to the right one, or empty it for a new one (otea update)`,
    };

  let tip = (here ?? there) as string;
  if (here !== undefined && there !== undefined && here !== there) {
    if (await holds(here, there)) tip = there;
    else if (!(await holds(there, here)))
      return {
        why: `${branch} here and origin/${branch} have diverged: bring them together (merge origin/${branch} into ${branch}), then claim again`,
      };
  }
  const taking = await busy(look, checkout, branch);
  if (taking !== undefined)
    return {
      why: `${branch} is ${taking}: finish there or switch that folder to another branch, then claim again`,
    };
  if (here !== undefined && tip !== here) {
    const moved = await look(['update-ref', `refs/heads/${branch}`, tip, here]);
    if (!moved.started || moved.code !== 0)
      return {
        why: `${branch} is behind origin/${branch} and git would not bring it up to it: update it, then claim again`,
      };
  }
  return { branch, tip, lines, ...(here === undefined ? { from: tip } : {}) };
}

// Why a copy already made on `branch` is not handed out: the item names another branch that exists.
// Undefined when it names that one, the base, or none that exists.
export async function namesAnother(
  look: Look,
  { base, branch, named }: { base: string; branch: string; named: string },
): Promise<string | undefined> {
  if (named === '' || named === base || named === branch) return undefined;
  try {
    const origin = (await said(look, ['remote'])).includes('origin');
    const refs = await refsOf(look);
    const meant = await branchMeant(look, refs, named, origin);
    if (meant === undefined) return undefined;
    if ('why' in meant) return meant.why;
    if (meant.branch === branch || meant.branch === ((await listed(look, refs, base)) ?? base))
      return undefined;
    return `its copy is on ${branch}, but the item names ${meant.branch}: set its Branch to ${branch} (otea update), or remove the copy (git worktree remove) for a claim to judge ${meant.branch}`;
  } catch (error) {
    if (!(error instanceof Silent)) throw error;
    return `git did not answer about the branch the item names (git ${error.message}): claim again`;
  }
}
