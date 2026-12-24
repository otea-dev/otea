import { execFileSync, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path, { join } from 'node:path';
import { typeOfItem } from '../app/collections.ts';
import { readCopyMark } from '../app/copy.ts';
import { attachEvidence, detachEvidence } from '../app/evidence.ts';
import { getItem, updateItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { replyNote } from '../app/notes.ts';
import type { Project } from '../app/project.ts';
import { attachResponsive, responsiveLine } from '../app/responsive.ts';
import { runTree } from '../app/run-tree.ts';
import { isClosed, positionOf } from '../core/board/engine.ts';
import { guardedBranch } from '../core/board/model.ts';
import { OteaError } from '../core/errors.ts';
import type { EvidenceRole } from '../core/evidence.ts';
import { type Actor, OTEA_ACTOR } from '../core/item.ts';
import { evidenceModules } from '../core/placement.ts';
import { looksSecret, secretFile } from '../core/secrets.ts';
import { nearestBase, patchArgs } from '../server/diff-files.ts';
import { selectEvidence, selectItems } from '../store/queries.ts';
import { identityMissing } from './git-identity.ts';
import {
  checkoutRoot,
  commitOf,
  commitsOver,
  copiesOf,
  mainCheckout,
  pushState,
} from './gitrepo.ts';
import { userPath } from './user-path.ts';

// `otea handoff` as one command (--commit, --attach, --shot, --field, --effort, --impact, --reply):
// what the agent does around a handoff, Otea does in the one command, and anything it cannot do
// hands nothing in and says why, with the same command to run again. Every step can be run again:
// a commit of a clean copy adds none, a file attached twice is kept once, a note answered stays
// answered. An agent that still works the old way (its own commit, attach and update, then the
// plain handoff) never reaches this: with none of these options the handoff is what it was.
//
// Otea acts only on the item's own copy: the folder that has the item's branch checked out, found
// by that branch. Never the folder the command runs in (over MCP that is where the session started,
// usually the person's own checkout), never the main checkout, never the base, never a branch that is
// merely found there.

export type OneCommand = {
  // The commit message, '' for the default (the item's title); undefined: no commit asked.
  commit?: string;
  // Push the branch too, when the step that hands it needs it pushed.
  push?: boolean;
  // A file, the part it is for and the caption it carries (the command that made it).
  attach: { file: string; module?: string; caption?: string }[];
  shots: { file: string; role?: EvidenceRole }[];
  // The folder `width-lens check --json --shots <folder>` wrote (the Responsive check the person
  // accepted): its report and captures are kept for the item's card (app/responsive.ts).
  responsive?: string;
  fields: Record<string, string>;
  // The fields asked by their usual names: Effort and Impact, resolved against the board's parts.
  effort?: string;
  impact?: string;
  replies: { note: number; text: string }[];
  // Only the first half: verify what is asked, commit (and push), and say the commit's tip, so Otea
  // can run the project's checks on it before anything else is written (where Otea does the paperwork).
  stage?: 'commit';
  // What Otea's checks said of the tip being handed in, once they passed: their output is attached.
  checked?: {
    tip: string;
    results: { name: string; run: string; seconds: number; cached: boolean; output: string }[];
    manual: string[];
  };
};

type Reader = {
  flag(name: string): boolean;
  option(name: string): string | undefined;
  options(name: string): string[];
};

// The refusal of this command: what stopped it, that nothing was handed in, and the same command.
export const again = (why: string): string =>
  `${why} Nothing was handed in: fix that and run the same command again.`;

const refuse = (why: string): never => {
  throw new OteaError('missing_fields', again(why));
};

// `[<part>=]<file>[::<caption>]`: the caption is the command that made the file, which the person
// reads beside it. The file comes first, so a caption may hold anything, `::` and `|` included.
function attachOf(value: string): { file: string; module?: string; caption?: string } {
  const at = value.indexOf('::');
  const caption = at < 0 ? undefined : value.slice(at + 2).trim();
  const head = at < 0 ? value : value.slice(0, at);
  const named = /^([^=\\/:]+)=(.+)$/.exec(head);
  return {
    file: named ? (named[2] as string) : head,
    ...(named ? { module: named[1] as string } : {}),
    ...(caption ? { caption } : {}),
  };
}

// The options of the one command, or undefined when the agent used none of them: the handoff is then
// exactly the one that was.
export function oneCommandOf(input: Reader): OneCommand | undefined {
  const asked = input.option('commit') !== undefined || input.flag('commit');
  const attach = input.options('attach').map(attachOf);
  const shots = input.options('shot').map((value) => {
    const named = /^(before|after)=(.+)$/.exec(value);
    return named ? { role: named[1] as EvidenceRole, file: named[2] as string } : { file: value };
  });
  const fields: Record<string, string> = {};
  for (const pair of input.options('field')) {
    const at = pair.indexOf('=');
    if (at < 1) refuse(`--field takes "<name>=<value>", not "${pair}".`);
    fields[pair.slice(0, at)] = pair.slice(at + 1);
  }
  const replies = input.options('reply').map((value) => {
    const named = /^#?(\d+)=([\s\S]+)$/.exec(value);
    if (!named) return refuse(`--reply takes "<note number>=<your answer>", not "${value}".`);
    return { note: Number(named?.[1]), text: named?.[2] as string };
  });
  const effort = input.option('effort');
  const impact = input.option('impact');
  const responsive = input.option('responsive');
  if (responsive !== undefined && responsive.trim() === '')
    refuse('--responsive takes the folder width-lens check wrote (--shots <folder>).');
  if (input.flag('push') && !asked)
    refuse('--push goes with --commit: it pushes what Otea committed.');
  const used =
    asked ||
    attach.length > 0 ||
    shots.length > 0 ||
    responsive !== undefined ||
    Object.keys(fields).length > 0 ||
    replies.length > 0 ||
    effort !== undefined ||
    impact !== undefined;
  if (!used) return undefined;
  return {
    ...(asked ? { commit: input.option('commit') ?? '' } : {}),
    ...(input.flag('push') ? { push: true } : {}),
    attach,
    shots,
    ...(responsive === undefined ? {} : { responsive }),
    fields,
    ...(effort === undefined ? {} : { effort }),
    ...(impact === undefined ? {} : { impact }),
    replies,
  };
}

// A new file Otea does not commit is one that looks like a secret (a key, a certificate, an
// environment file with values, a tool's credentials): `secretFile`, the one list (src/core/secrets.ts).
// `.env.example` and its kind are code, not secrets.

// What a commit (its hooks: a linter, a formatter, the tests) and a push may take, and no more: a
// hook that hangs, or a remote that waits for a password nobody is there to type, must end in a
// refusal that says so. OTEA_GIT_LIMIT_MS shortens both (a test of that need not wait minutes).
const COMMIT_LIMIT_MS = 10 * 60_000;
const PUSH_LIMIT_MS = 5 * 60_000;
const limitOf = (ms: number): number => {
  const given = Number(process.env.OTEA_GIT_LIMIT_MS);
  return Number.isFinite(given) && given > 0 ? Math.min(ms, given) : ms;
};

const longer = (ms: number): string =>
  ms < 60_000 ? `${Math.round(ms / 100) / 10} s` : `${Math.round(ms / 60_000)} min`;

// The environment git runs in here: nobody is at a keyboard to answer it, so it never asks for a
// password (a prompt on the terminal, the credential manager's window, ssh's passphrase).
function quietEnv(cwd: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
  };
  if (env.GIT_SSH_COMMAND === undefined && env.GIT_SSH === undefined) {
    try {
      const own = execFileSync('git', ['config', '--get', 'core.sshCommand'], {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (own === '') env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
    } catch {
      env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
    }
  }
  return env;
}

// The staged files whose added lines hold one (never the lines themselves).
function secretsAdded(root: string): string[] {
  const diff = execFileSync('git', ['diff', '--cached', '--no-color', '-U0'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const found = new Set<string>();
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice(4).replace(/^b\//, '');
    // The same shapes that are hidden from what a check prints (src/core/secrets.ts): one list.
    else if (line.startsWith('+') && looksSecret(line)) found.add(file);
  }
  return [...found];
}

// Reads of git that may be long (a status of a large tree): their output is not limited to 1 MiB.
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

// The same for a git command that runs the project's own hooks (a commit, a push): at its limit the
// whole tree is ended, hook and all (the time limit of a plain spawn ends git alone, and what it
// started goes on by itself, holding the folder on Windows).
async function runHooked(
  cwd: string,
  args: string[],
  { limit }: { limit: number },
): Promise<string> {
  const done = await runTree('git', args, {
    cwd,
    env: quietEnv(cwd),
    timeoutMs: limit,
    head: 60,
    tail: 60,
  });
  if (done.timedOut)
    throw new GitSaid(`it took longer than ${longer(limit)} and was stopped`, true);
  if (!done.started) throw new GitSaid(done.error ?? 'git did not start');
  if (done.code !== 0) throw new GitSaid(first(done.output || `git exited ${done.code}`));
  return done.output;
}

class GitSaid extends Error {
  readonly said: string;
  readonly late: boolean;
  constructor(said: string, late = false) {
    super(said);
    this.said = said;
    this.late = late;
  }
}

// A git command whose answer is wanted whole, with what it printed on stdout and stderr both (a
// hook writes to either), a limit, and never a question to nobody. Throws GitSaid when it fails.
function run(
  cwd: string,
  args: string[],
  {
    limit,
    input,
    literal,
  }: {
    limit?: number;
    input?: string;
    // The paths it is given are file names, never patterns (a `[l]ib` or a `*` is a name).
    literal?: boolean;
  } = {},
): string {
  const done = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 512 * 1024 * 1024,
    env: { ...quietEnv(cwd), ...(literal ? { GIT_LITERAL_PATHSPECS: '1' } : {}) },
    ...(limit === undefined ? {} : { timeout: limit }),
    ...(input === undefined ? {} : { input }),
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  const printed = `${done.stdout ?? ''}${done.stderr ?? ''}`;
  if ((done.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT')
    throw new GitSaid(`it took longer than ${longer(limit ?? 0)} and was stopped`, true);
  if (done.error) throw new GitSaid(String(done.error.message));
  if (done.status !== 0) throw new GitSaid(first(printed || `git exited ${done.status}`));
  return printed;
}

// The first lines of what git or a hook printed.
const first = (text: string, lines = 12): string =>
  text.trim().split(/\r?\n/).slice(0, lines).join('\n');

type Changed = { path: string; fresh: boolean };

// Whether `file` is, or is under, a link (a node_modules link): git may list what is beyond it.
function underLink(root: string, file: string, known: Map<string, boolean>): boolean {
  let at = root;
  let prefix = '';
  for (const part of file.split('/')) {
    prefix = prefix === '' ? part : `${prefix}/${part}`;
    at = join(root, prefix);
    let link = known.get(prefix);
    if (link === undefined) {
      try {
        link = lstatSync(at).isSymbolicLink();
      } catch {
        link = false;
      }
      known.set(prefix, link);
    }
    if (link) return true;
  }
  return false;
}

// What the copy holds changes of, except what Otea keeps under `.otea/`: tracked ones changed and
// new ones git does not ignore, none of them a link that git does not track. `unmerged`: files
// with a merge to resolve; `links`: what was left out because it is a link; `submodules`: what was
// left out because it is a repository of its own (a submodule that moved on, or a nested repository):
// its pointer is a commit of another repository that nobody here checked, so Otea stages none.
function changesOf(root: string): {
  changed: Changed[];
  unmerged: string[];
  links: string[];
  submodules: string[];
} {
  const out = git(root, 'status', '--porcelain=v1', '-z', '--untracked-files=all');
  const entries = out.split('\0').filter((entry) => entry !== '');
  const changed: Changed[] = [];
  const unmerged: string[] = [];
  const links = new Set<string>();
  const submodules: string[] = [];
  const known = new Map<string, boolean>();
  // The submodules the copy tracks (mode 160000), read only when it has any.
  const tracked = new Set<string>();
  if (existsSync(join(root, '.gitmodules'))) {
    for (const entry of git(root, 'ls-files', '--stage', '-z').split('\0'))
      if (entry.startsWith('160000 ')) tracked.add(entry.slice(entry.indexOf('\t') + 1));
  }
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] as string;
    const code = entry.slice(0, 2);
    const file = entry.slice(3);
    // A rename lists the old name next.
    if (code.includes('R') || code.includes('C')) i++;
    if (file === '.otea' || file.startsWith('.otea/')) continue;
    if (code.includes('U') || code === 'AA' || code === 'DD') {
      unmerged.push(file);
      continue;
    }
    const fresh = code === '??' || code.includes('A');
    // A nested repository is listed as its folder, with a closing slash.
    if (tracked.has(file) || file.endsWith('/')) {
      submodules.push(file.replace(/\/$/, ''));
      continue;
    }
    if (code === '??' && underLink(root, file, known)) {
      links.add(file.split('/')[0] as string);
      continue;
    }
    changed.push({ path: file, fresh });
  }
  return { changed, unmerged, links: [...links], submodules };
}

// Whether `real` is below `home`. On Windows a path on another drive, or a network path, has no
// relative path to the copy: `relative` answers the path itself, which is no «inside».
export function within(
  where: Pick<typeof path, 'relative' | 'isAbsolute' | 'sep'>,
  home: string,
  real: string,
): boolean {
  const inside = where.relative(home, real);
  return (
    inside !== '' &&
    !where.isAbsolute(inside) &&
    inside !== '..' &&
    !inside.startsWith(`..${where.sep}`)
  );
}

// A file the agent names must be in its own copy, or in the scratch folder of the project: never a
// link to somewhere else (a link resolves to what the agent could not have read from there).
function insideTheCopy(
  project: Project,
  homes: string[],
  file: string,
  cwd: string,
  main: string | undefined,
): string {
  const named = userPath(cwd, file);
  let real: string;
  try {
    if (lstatSync(named).isSymbolicLink()) refuse(`${file} is a link, and Otea attaches no link.`);
    real = realpathSync(named);
  } catch (error) {
    if (error instanceof OteaError) throw error;
    return refuse(`${file} is not there.`);
  }
  const places = [...homes, join(main ?? homes[0] ?? cwd, '.otea'), join(project.root, '.otea')];
  const ok = places.some((home) => {
    try {
      return within(path, realpathSync(home), real);
    } catch {
      return false;
    }
  });
  if (!ok)
    refuse(
      `${file} is outside the copy of the project: attach files from the copy, or from .otea/tmp/.`,
    );
  return real;
}

// The same folder, as the system says it (a link, the case of a drive letter).
function samePlace(a: string, b: string): boolean {
  const real = (folder: string) => {
    try {
      return realpathSync(folder);
    } catch {
      return path.resolve(folder);
    }
  };
  const [x, y] = [real(a), real(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

// Why `found` is not beyond doubt the item's own copy, or undefined when it is: the folder
// `<main>/.otea/worktrees/<id>` itself, with no link on the way (`.otea`, `worktrees` and the copy are
// real folders, and the copy's real path is where git says it is). A branch merely found checked out
// somewhere is not enough: the item's Branch is written by the agent.
function notItsOwn(found: string, main: string, id: string): string | undefined {
  const home = join(main, '.otea', 'worktrees');
  const own = join(home, id);
  for (const folder of [join(main, '.otea'), home, own]) {
    try {
      if (lstatSync(folder).isSymbolicLink()) return `${folder} is a link`;
    } catch {
      return `${own} is not there`;
    }
  }
  return samePlace(found, own) ? undefined : `it is not ${own}`;
}

// The item's own copy: the folder that has `branch` checked out, found by the branch the item names,
// and only when it is the item's beyond doubt (`notItsOwn`) and no other open item names that branch
// (`namedBy`). Refused, with what to do, when the item names none, when it is the base, when no folder
// has it checked out, when two do, when a bare repository has no main checkout, when the one that has
// it is the main checkout, the person's own folder, and when it is any copy that is not the item's.
export function itsCopy(
  id: string,
  guard: { name: string; base: string | undefined },
  branch: string,
  cwd: string,
  namedBy: readonly string[] = [],
): string {
  const make = `git worktree add .otea/worktrees/${id} -b <branch> ${guard.base ?? '<base>'}`;
  if (branch === '')
    return refuse(
      `${id} has no ${guard.name}, and Otea commits only in the item's own copy, never in the folder you are in: make its copy (${make}) and say its branch (--field "${guard.name}=<branch>").`,
    );
  if (guard.base !== undefined && branch === guard.base)
    return refuse(
      `${branch} is the base the board protects: Otea never commits on it. Work on a branch of the item's own, in its own copy (${make}).`,
    );
  const seen = copiesOf(cwd, branch);
  if (seen === undefined)
    return refuse(
      `git did not say where ${branch} is checked out in ${cwd}, so Otea committed nothing.`,
    );
  const yourself = `If the work in it is the item's, commit it yourself in that copy and hand in without --commit.`;
  if (seen.found.length === 0)
    return refuse(
      `no folder has ${branch} checked out, so there is no copy of ${id} to commit in: git worktree add .otea/worktrees/${id} ${branch} (or git switch ${branch} in the copy, if it is on a detached head), then run the same command from there.`,
    );
  if (seen.found.length > 1)
    return refuse(
      `${branch} is checked out in ${seen.found.length} folders (${seen.found.join(', ')}), so Otea cannot tell which is the copy of ${id} and committed nothing. ${yourself}`,
    );
  const found = seen.found[0] as string;
  const main = seen.main;
  if (main === undefined)
    return refuse(
      `this is a bare repository: it has no main checkout, so no folder is known to be the copy of ${id}, and Otea committed nothing in ${found}. ${yourself}`,
    );
  if (samePlace(found, main))
    return refuse(
      `${branch} is checked out in the main checkout (${found}), the person's own folder, and Otea never commits there: work in a copy of its own (git switch to another branch there, then git worktree add .otea/worktrees/${id} ${branch}).`,
    );
  const why = notItsOwn(found, main, id);
  if (why !== undefined)
    return refuse(
      `${branch} is checked out in ${found}, which is not known to be the copy of ${id} (${why}): Otea commits only in .otea/worktrees/${id} of the main checkout, with no link on the way, and committed nothing. ${yourself}`,
    );
  if (namedBy.length > 0)
    return refuse(
      `${namedBy.join(', ')} also name${namedBy.length === 1 ? 's' : ''} ${branch} as their branch, so what is in ${found} may be theirs, and Otea committed nothing. ${yourself}`,
    );
  return found;
}

// The other open items of the project that name `branch` as their branch.
function othersNaming(project: Project, id: string, branch: string): string[] {
  const boards = new Map<string, string | undefined>();
  const fieldOf = (collection: string): string | undefined => {
    if (!boards.has(collection)) {
      const board = liveBoardOf(project, collection);
      boards.set(collection, board && guardedBranch(board.def)?.id);
    }
    return boards.get(collection);
  };
  return selectItems(project.db, {}).flatMap((other) => {
    if (other.id === id || isClosed(positionOf(other.state))) return [];
    const field = fieldOf(other.collection);
    return field !== undefined && String(other.fields[field] ?? '').trim() === branch
      ? [other.id]
      : [];
  });
}

// A merge, a rebase, a cherry-pick or a revert half done in the copy: what is in it is not work to
// commit yet.
function halfDone(copy: string): string | undefined {
  for (const [name, what] of [
    ['MERGE_HEAD', 'a merge'],
    ['rebase-merge', 'a rebase'],
    ['rebase-apply', 'a rebase'],
    ['CHERRY_PICK_HEAD', 'a cherry-pick'],
    ['REVERT_HEAD', 'a revert'],
  ] as const) {
    try {
      const at = git(copy, 'rev-parse', '--git-path', name).trim();
      if (existsSync(path.resolve(copy, at))) return what;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export type Paperwork = {
  lines: string[];
  committed?: string;
  tip?: string;
  copy?: string;
  // The folder that has the item's branch checked out when it is not Otea's copy of the item (an agent
  // in a worktree of its harness): its commit is checked in a copy of Otea's, and nothing is written
  // in this folder.
  via?: string;
  // The files --attach and --shot named, by their number in the item (one attached before included).
  files?: number[];
};

// The one folder that has `branch` checked out, when the agent hands in the plain way from a folder
// that is not the item's copy: Otea only reads it (that it holds no work nobody committed, and the
// commit it is at), never commits there.
function elsewhereOf(cwd: string, branch: string): string | undefined {
  if (branch === '') return undefined;
  const seen = copiesOf(cwd, branch);
  return seen?.found.length === 1 ? seen.found[0] : undefined;
}

// What was already done when something refused after it, said at the end of the refusal: a commit, a
// push and the rest stay, and the same command, run again, does not do them twice.
export const alreadyDone = (lines: readonly string[]): string =>
  `Already done, and kept: ${lines.join(' ')}`;

// The paperwork of the handoff, before the handoff itself. It writes what the handoff needs (the
// fields, the files and the answers, which can be refused for what the board or the notes say, then
// the commit and the push, then the diff) and says what it did. A refusal after something was written
// says what was written.
export async function doPaperwork(
  project: Project,
  one: OneCommand,
  who: { id: string; actor: Actor; channel: 'cli' | 'mcp'; cwd: string },
): Promise<Paperwork> {
  const lines: string[] = [];
  try {
    return await paperwork(project, one, who, lines);
  } catch (error) {
    if (error instanceof OteaError && lines.length > 0)
      throw new OteaError(error.code, `${error.message}\n${alreadyDone(lines)}`, error.details);
    throw error;
  }
}

async function paperwork(
  project: Project,
  one: OneCommand,
  who: { id: string; actor: Actor; channel: 'cli' | 'mcp'; cwd: string },
  lines: string[],
): Promise<Paperwork> {
  const { id, actor, channel, cwd } = who;
  const item = getItem(project, id);
  const board = liveBoardOf(project, item.collection);
  const guard = board && guardedBranch(board.def);
  const root = checkoutRoot(cwd) ?? cwd;
  const fields = { ...one.fields };
  const branch = guard ? String(item.fields[guard.id] ?? '').trim() : '';
  const given = guard ? (fields[guard.name]?.trim() ?? '') : '';
  if (guard && branch !== '' && given !== '' && given !== branch)
    refuse(
      `The ${guard.name} of ${id} is ${branch}: this command cannot change it to ${given}. Work in the copy of ${branch}, or change it first with otea update.`,
    );

  // Everything asked is checked before anything is written: a refusal leaves the copy as it was.
  // The folder Otea works in is the item's own copy, found by its branch, or none.
  const base = guard?.guard.base;
  let via: string | undefined;
  let copy: string | undefined;
  if ((one.commit !== undefined || one.stage === 'commit') && guard) {
    const named = branch === '' ? given : branch;
    try {
      copy = itsCopy(id, { name: guard.name, base }, named, cwd, othersNaming(project, id, named));
    } catch (error) {
      // An agent that committed in a folder of its own (a worktree of its harness) and hands in the
      // plain way: Otea commits nowhere but in the item's copy, and still checks that commit, in a copy
      // of its own. Only for a handoff that asks Otea to commit nothing.
      const folder =
        one.commit === undefined && one.stage === 'commit' && error instanceof OteaError
          ? elsewhereOf(cwd, named)
          : undefined;
      if (folder === undefined) throw error;
      via = folder;
    }
  }
  const work = copy ?? root;
  const scratch = join(work, '.otea', 'tmp', id);
  const homes = [root, ...(copy === undefined ? [] : [copy])];
  const files = [...one.attach.map(({ file }) => file), ...one.shots.map(({ file }) => file)].map(
    (file) => insideTheCopy(project, homes, file, cwd, mainCheckout(cwd)),
  );
  // The folder of a Width Lens run is held to the same rule as a file: in the copy or in .otea/tmp/.
  const responsiveFolder =
    one.responsive === undefined
      ? undefined
      : insideTheCopy(project, homes, one.responsive, cwd, mainCheckout(cwd));
  const named = (names: string[], value: string | undefined, what: string) => {
    if (value === undefined) return;
    const part = Object.values(board?.def.parts ?? {}).find((each) =>
      names.includes(each.name.trim().toLowerCase()),
    );
    if (!part) return refuse(`This board has no ${what} to fill.`);
    fields[part.name] = value;
  };
  named(['effort', 'esfuerzo'], one.effort, 'Effort');
  named(['impact', 'impacto'], one.impact, 'Impact');

  // What only writes in the record of the item, and is refused for what the board or the notes say
  // (a field it has not, a part that takes no such file, a note that is not there), goes before the
  // commit and the push: a refusal there leaves the copy and the remote as they were. Each of these
  // can be run again: a field set again changes nothing, a file attached twice is kept once, a note
  // answered stays answered.
  const as = { actor, channel } as const;
  const attached: string[] = [];
  // The refusal of an attach says --module; in this command the part is named in --attach.
  const done = (
    file: string,
    extra: { module?: string; role?: EvidenceRole; caption?: string },
  ) => {
    try {
      const kept = attachEvidence(project, { id, path: file, ...as, ...extra });
      if (kept.looksNote) lines.push(kept.looksNote);
      if (kept.marksNote) lines.push(kept.marksNote);
      return kept;
    } catch (error) {
      if (!(error instanceof OteaError)) throw error;
      throw new OteaError(
        error.code,
        error.message.replaceAll(
          /pass --module ("[^"]+")( or --module ("[^"]+"))?/g,
          (_, a, __, b) =>
            b === undefined
              ? `name the part in --attach: --attach ${a.slice(0, -1)}=<file>"`
              : `name the part in --attach: --attach ${a.slice(0, -1)}=<file>" or --attach ${b.slice(0, -1)}=<file>"`,
        ),
        error.details,
      );
    }
  };
  // Before anything else is written: a report the person's accepted check refuses (it has faults)
  // hands nothing in.
  if (responsiveFolder !== undefined) {
    const kept = attachResponsive(project, { id, folder: responsiveFolder, actor, channel });
    if (!kept.duplicate) lines.push(responsiveLine(kept));
  }
  if (Object.keys(fields).length > 0) {
    updateItem(project, { id, fields, actor });
    lines.push(`Set ${Object.keys(fields).join(', ')}.`);
  }
  let next = 0;
  const numbers: number[] = [];
  for (const { module, caption } of one.attach) {
    const file = files[next++] as string;
    const result = done(file, {
      ...(module === undefined ? {} : { module }),
      ...(caption === undefined ? {} : { caption }),
    });
    numbers.push(result.id);
    if (!result.duplicate) attached.push(module ?? 'a file');
  }
  for (const { role } of one.shots) {
    const file = files[next++] as string;
    const result = done(file, role === undefined ? {} : { role });
    numbers.push(result.id);
    if (!result.duplicate) attached.push(role ? `the ${role} picture` : 'a picture');
  }
  if (attached.length > 0) lines.push(`Attached ${attached.join(', ')}.`);
  // A note answered in an earlier try of the same command stays answered, and is said so: never
  // «answered» of an answer this command did not give.
  const given_: number[] = [];
  const already: number[] = [];
  for (const { note, text } of one.replies) {
    try {
      replyNote(project, { id, note, text, actor, channel });
      given_.push(note);
    } catch (error) {
      if (!(error instanceof OteaError) || !/already answered/.test(error.message)) throw error;
      already.push(note);
    }
  }
  if (given_.length > 0)
    lines.push(`Answered note${given_.length === 1 ? '' : 's'} ${given_.join(', ')}.`);
  if (already.length > 0)
    lines.push(
      `Note${already.length === 1 ? '' : 's'} ${already.join(', ')} ${already.length === 1 ? 'was' : 'were'} already answered.`,
    );

  // The commit: what is in the copy, never `.otea/`, never a new file that looks like a secret, never
  // a link; the project's own hooks run (never --no-verify), and a hook that refuses refuses the
  // handoff. Said in the lines: what it committed or that there was nothing new, what the hooks
  // printed, what was already pushed.
  let committed: string | undefined;
  if (one.commit !== undefined) {
    if (!guard) lines.push('This board has no branch: nothing was committed.');
    else if (copy !== undefined) {
      const name = branch === '' ? given : branch;
      const pending = halfDone(copy);
      const { changed, unmerged, links, submodules } = changesOf(copy);
      if (pending !== undefined || unmerged.length > 0)
        refuse(
          `${pending === undefined ? 'A merge' : `${pending[0]?.toUpperCase()}${pending.slice(1)}`} is half done in ${copy}${unmerged.length > 0 ? ` (${unmerged.slice(0, 5).join(', ')} still ${unmerged.length === 1 ? 'has' : 'have'} a conflict to resolve)` : ''}, and what is in it is not work to commit yet: finish it (resolve the conflicts and commit) or abort it, then run the same command again.`,
        );
      const secret = changed.filter(({ path: file, fresh }) => fresh && secretFile(file));
      if (secret.length > 0)
        refuse(
          `${secret.map(({ path: file }) => file).join(', ')} looks like a secret and is not in git, so Otea does not commit it: remove it, or add it to .gitignore.`,
        );
      if (changed.length > 0) {
        // Only what git listed outside `.otea/`, named one by one: a pathspec that excludes an
        // ignored folder makes git refuse the whole `add`.
        try {
          run(copy, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], {
            input: changed.map(({ path: file }) => file).join('\0'),
            limit: limitOf(COMMIT_LIMIT_MS),
            literal: true,
          });
        } catch (error) {
          if (!(error instanceof GitSaid)) throw error;
          refuse(`Otea could not stage the work:\n${error.said}\n`);
        }
        const staged = git(copy, 'diff', '--cached', '--name-only', '-z')
          .split('\0')
          .filter((file) => file !== '');
        // What the commit would take must hold no secret either, whatever the file is called: a private
        // key, a token of a service. The index is put back as it was and nothing is committed.
        const leaked = secretsAdded(copy);
        if (leaked.length > 0) {
          try {
            git(copy, 'reset', '-q');
          } catch {
            // The index is Otea's own to put back; a failure is said below all the same.
          }
          refuse(
            `${leaked.join(', ')} holds what looks like a secret (a key or a token) in the lines it adds, so Otea does not commit it: take it out, or keep the file out of git.`,
          );
        }
        if (staged.length > 0) {
          const message = one.commit === '' ? item.title : one.commit;
          let printed = '';
          try {
            printed = await runHooked(copy, ['commit', '-q', '-m', message], {
              limit: limitOf(COMMIT_LIMIT_MS),
            });
          } catch (error) {
            if (!(error instanceof GitSaid)) throw error;
            // A computer with no git identity: git cannot sign the commit, and its own words say it in
            // a way only a git user reads. Said plainly, with the two commands that settle it (the
            // person's, in their repository: Otea never signs a commit as them without it).
            // (asked of git, never read from its words: it says them in the language of the computer)
            if (
              /author identity unknown|empty ident name|unable to auto-detect email|please tell me who you are/i.test(
                error.said,
              ) ||
              identityMissing(copy)
            )
              refuse(
                `git has no name and email to sign the commit with in ${copy}. Set them once, for this repository or for all of them (git config user.name "<your name>" and git config user.email "<your email>"), then run the same command again: the work stays in the copy.\n`,
              );
            refuse(
              error.late
                ? `The commit ${error.said} (the project's own hooks?).`
                : `The commit was refused (git, or the project's own hooks):\n${error.said}\n`,
            );
          }
          committed = git(copy, 'rev-parse', '--short', 'HEAD').trim();
          const shown = staged.slice(0, 8).join(', ');
          const more = staged.length > 8 ? ` and ${staged.length - 8} more` : '';
          lines.push(
            `Committed ${staged.length} file${staged.length === 1 ? '' : 's'} as ${committed} (${shown}${more}); .otea/ is never committed.`,
          );
          if (printed.trim() !== '') lines.push(`The project's hooks said:\n${first(printed, 20)}`);
        }
      }
      if (links.length > 0)
        lines.push(`Left out, as links git does not track: ${links.join(', ')}.`);
      if (submodules.length > 0)
        lines.push(
          `Left out, as ${submodules.length === 1 ? 'a submodule or nested repository' : 'submodules or nested repositories'} of their own: ${submodules.join(', ')}. Otea stages no pointer to a commit of another repository: commit it in its own repository, stage the pointer yourself, and hand in without --commit if it is part of this work.`,
        );
      if (committed === undefined) {
        const tip = commitOf(copy, `refs/heads/${name}`);
        lines.push(
          `Nothing new to commit: ${name} already holds the work${tip === undefined ? '' : ` (${tip.slice(0, 7)})`}.`,
        );
      }
      // Pushed only when the agent said so: the step that hands the branch freezes it for the
      // review, and a branch the remote never got is refused. The project's own pre-push hook runs.
      if (one.push) {
        const state = pushState(copy, name);
        if (state?.kind === 'ahead' || state?.kind === 'unpushed') {
          try {
            await runHooked(copy, ['push', '-q', '-u', state.push, name], {
              limit: limitOf(PUSH_LIMIT_MS),
            });
          } catch (error) {
            if (!(error instanceof GitSaid)) throw error;
            refuse(
              error.late
                ? `The push of ${name} ${error.said}.`
                : `The push of ${name} was refused:\n${error.said}\n`,
            );
          }
          lines.push(`Pushed ${name} to ${state.push}.`);
        } else if (state?.kind === 'pushed') lines.push(`${name} is already pushed.`);
      }
    }
  }

  // A handoff that asked for no commit, in a project where Otea runs the checks: they run on what the
  // branch holds, and only a commit is checked, so work nobody committed is no tip to check.
  const holder = copy ?? via;
  if (one.stage === 'commit' && one.commit === undefined && holder !== undefined) {
    const { changed, unmerged } = changesOf(holder);
    const open = [...changed.map(({ path: file }) => file), ...unmerged];
    if (open.length > 0)
      refuse(
        `${holder} holds work that is not committed (${open.slice(0, 5).join(', ')}${open.length > 5 ? ' and more' : ''}), and Otea runs the project's checks on a commit, never on files: commit it${via === undefined ? ', or hand in with --commit and Otea does' : ''}.`,
      );
  }

  if (one.stage === 'commit') {
    // The commit is made in the item's own copy: that is where its tip is, and where the checks run.
    // Where it is in a folder that is not the copy, only its tip is read, and the checks run in a
    // copy of Otea's made at it.
    const tip = guard && holder ? git(holder, 'rev-parse', 'HEAD').trim() : undefined;
    return {
      lines,
      ...(committed ? { committed } : {}),
      ...(tip && copy ? { tip, copy } : {}),
      ...(tip && via ? { tip, via } : {}),
      files: numbers,
    };
  }

  // The diff of what is handed in, as git computes it from the base: attached before the handoff,
  // so a step that asks for it finds it. One diff stands: an earlier one of this command, from a run
  // that stopped before the handoff, is taken away once the new one is in, and also when the new one
  // is already there (a run killed between the two left both: the next run finds the same bytes).
  if (guard && copy !== undefined) {
    const name = branch === '' ? given : branch;
    // Measured as the review's own diff is (`nearestBase`), so a base merged into the branch since is
    // not in the diff and the two are the same bytes; but only when that base holds none of the
    // branch's own commits. One it does (round 1 merged into the local base to try it, a ref moved)
    // would leave them out of both diffs, which would agree: then from the commit the copy began at,
    // so the two differ and the page warns. A copy with no such note: from the remote's base.
    const began = readCopyMark(copy)?.baseCommit;
    const near = began && base && name !== '' ? await nearestBase(copy, name, base) : undefined;
    // The commits of the branch's own line, since its copy began, that `from` does not hold.
    const own = (from?: string) =>
      git(
        copy,
        'rev-list',
        '--count',
        '--first-parent',
        name,
        `^${began}`,
        ...(from ? [`^${from}`] : []),
      ).trim();
    const bases = [
      ...(began ? [began] : []),
      ...(base ? [`origin/${base}`, base] : []),
      'origin/HEAD',
      'main',
      'master',
    ];
    const over =
      near && near.count > 0 && own(near.base) === own()
        ? near
        : name === ''
          ? undefined
          : commitsOver(copy, name, bases);
    if (over && over.count > 0) {
      let file = '';
      const shown = /^[0-9a-f]{40}$/.test(over.base) ? over.base.slice(0, 12) : over.base;
      const caption = `git diff ${shown}...${name}, as Otea computed it`;
      const earlier = selectEvidence(project.db, id).filter(
        (each) =>
          each.actor.kind === actor.kind &&
          each.actor.name === actor.name &&
          each.caption?.startsWith('git diff ') &&
          each.caption.endsWith(', as Otea computed it'),
      );
      try {
        mkdirSync(scratch, { recursive: true });
        // Only its own file goes afterwards: the folder holds what the agent keeps there too. Git
        // writes it straight to the file: a diff of many megabytes is no string held in memory.
        file = join(scratch, 'changes.diff');
        const out = openSync(file, 'w');
        try {
          execFileSync('git', patchArgs([`${over.base}...${name}`], 3), {
            cwd: copy,
            windowsHide: true,
            stdio: ['ignore', out, 'pipe'],
          });
        } finally {
          closeSync(out);
        }
        try {
          const kept = attachEvidence(project, { id, path: file, ...as, caption });
          if (!kept.duplicate) lines.push('Attached the diff.');
          for (const old of earlier) {
            if (old.id === kept.id) continue;
            try {
              detachEvidence(project, { id, evidence: old.id, ...as });
            } catch (error) {
              // One of an earlier round stays in the record: the new one is the current.
              if (!(error instanceof OteaError)) throw error;
            }
          }
        } catch (error) {
          // A board with no place for a diff, or one already attached: the handoff says the rest.
          if (!(error instanceof OteaError)) throw error;
        }
      } catch (error) {
        if (error instanceof OteaError) throw error;
        refuse(
          `Otea could not compute the diff:\n${first(String((error as { stderr?: string }).stderr || error))}\n`,
        );
      } finally {
        if (file !== '') rmSync(file, { force: true });
      }
    }
  }

  // What Otea's checks printed, once they passed on the tip handed in: kept as evidence under Otea's
  // name, with the caption that says who ran it and on what. Where the board has no part that takes
  // it, the review says so in a line, and the run stays in the record.
  const checked = one.checked;
  let ranAttached = false;
  if (checked) {
    const text = checked.results
      .map(
        ({ name, run, seconds, cached, output }) =>
          `$ ${run}  (${name}: passed${cached ? ', as on this commit before' : `, ${seconds} s`})\n${output}`,
      )
      .join('\n\n');
    let path = '';
    try {
      mkdirSync(scratch, { recursive: true });
      path = join(scratch, 'checks-by-otea.txt');
      writeFileSync(path, `${text}\n`);
      const caption = `run by Otea on the commit handed in (${checked.tip.slice(0, 7)})`;
      const placed = (module?: string) =>
        attachEvidence(project, {
          id,
          path,
          actor: OTEA_ACTOR,
          channel,
          caption,
          ...(module === undefined ? {} : { module }),
        });
      try {
        const result = placed();
        if (!result.duplicate) ranAttached = true;
      } catch (error) {
        if (!(error instanceof OteaError)) throw error;
        // Several parts take a text: the one that says it is a test's output, when there is one.
        const layout = typeOfItem(project, getItem(project, id)).layout;
        const part = evidenceModules(layout).find(({ id: key, label }) =>
          /test|prueba|output|salida|check/i.test(`${key} ${label ?? ''}`),
        );
        if (part) {
          const result = placed(part.id);
          if (!result.duplicate) ranAttached = true;
        } else
          lines.push('This board has no part for the checks Otea ran: they are in its record.');
      }
    } finally {
      if (path !== '') rmSync(path, { force: true });
    }
    if (ranAttached) lines.push('Attached the checks Otea ran.');
  }

  return { lines, ...(committed ? { committed } : {}), files: numbers };
}
