import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { attachEvidence } from '../app/evidence.ts';
import { getItem, updateItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { replyNote } from '../app/notes.ts';
import type { Project } from '../app/project.ts';
import { guardedBranch } from '../core/board/model.ts';
import { OteaError } from '../core/errors.ts';
import type { EvidenceRole } from '../core/evidence.ts';
import type { Actor } from '../core/item.ts';
import { checkoutRoot, commitsOver, currentBranch, mainCheckout, pushState } from './gitrepo.ts';
import { userPath } from './user-path.ts';

// `otea handoff` as one command (--commit, --attach, --shot, --field, --effort, --impact, --reply):
// what the agent does around a handoff, Otea does in the one command, and anything it cannot do
// hands nothing in and says why, with the same command to run again. Every step can be run again:
// a commit of a clean copy adds none, a file attached twice is kept once, a note answered stays
// answered. An agent that still works the old way (its own commit, attach and update, then the
// plain handoff) never reaches this: with none of these options the handoff is what it was.

export type OneCommand = {
  // The commit message, '' for the default (the item's title); undefined: no commit asked.
  commit?: string;
  // Push the branch too, when the step that hands it needs it pushed.
  push?: boolean;
  attach: { file: string; module?: string }[];
  shots: { file: string; role?: EvidenceRole }[];
  fields: Record<string, string>;
  // The fields asked by their usual names: Effort and Impact, resolved against the board's parts.
  effort?: string;
  impact?: string;
  replies: { note: number; text: string }[];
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

// The options of the one command, or undefined when the agent used none of them: the handoff is then
// exactly the one that was.
export function oneCommandOf(input: Reader): OneCommand | undefined {
  const asked = input.flag('commit');
  if (input.option('message') !== undefined && !asked)
    refuse('--message is the commit message: it goes with --commit.');
  const attach = input.options('attach').map((value) => {
    const named = /^([^=\\/:]+)=(.+)$/.exec(value);
    return named ? { module: named[1] as string, file: named[2] as string } : { file: value };
  });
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
  if (input.flag('push') && !asked)
    refuse('--push goes with --commit: it pushes what Otea committed.');
  const used =
    asked ||
    attach.length > 0 ||
    shots.length > 0 ||
    Object.keys(fields).length > 0 ||
    replies.length > 0 ||
    effort !== undefined ||
    impact !== undefined;
  if (!used) return undefined;
  return {
    ...(asked ? { commit: input.option('message') ?? '' } : {}),
    ...(input.flag('push') ? { push: true } : {}),
    attach,
    shots,
    fields,
    ...(effort === undefined ? {} : { effort }),
    ...(impact === undefined ? {} : { impact }),
    replies,
  };
}

// A new file Otea does not commit: it looks like a secret (a key, a certificate, an environment
// file with values). `.env.example` and its kind are code, not secrets.
const SECRET =
  /(^|\/)(\.env(\.(?!example$|sample$|template$|dist$).+)?|\.netrc|\.npmrc|credentials(\.json)?|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|p12|pfx|jks|keystore|ppk))$/i;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

// What git printed when it failed, its first lines.
function said(error: unknown): string {
  const text = String(
    (error as { stderr?: string }).stderr || (error as { stdout?: string }).stdout || error,
  );
  return text.trim().split(/\r?\n/).slice(0, 12).join('\n');
}

type Changed = { path: string; fresh: boolean };

// The files the copy holds changes of, except what Otea keeps under `.otea/`: tracked ones changed
// and new ones git does not ignore.
function changesOf(root: string): Changed[] {
  const out = git(root, 'status', '--porcelain=v1', '-z', '--untracked-files=all');
  const entries = out.split('\0').filter((entry) => entry !== '');
  const changed: Changed[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] as string;
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    // A rename lists the old name next.
    if (code.includes('R') || code.includes('C')) i++;
    if (path === '.otea' || path.startsWith('.otea/')) continue;
    changed.push({ path, fresh: code === '??' || code.includes('A') });
  }
  return changed;
}

// A file the agent names must be in its own copy, or in the scratch folder of the project: never a
// link to somewhere else (a link resolves to what the agent could not have read from there).
function insideTheCopy(project: Project, root: string, file: string, cwd: string): string {
  const path = userPath(cwd, file);
  let real: string;
  try {
    if (lstatSync(path).isSymbolicLink()) refuse(`${file} is a link, and Otea attaches no link.`);
    real = realpathSync(path);
  } catch (error) {
    if (error instanceof OteaError) throw error;
    return refuse(`${file} is not there.`);
  }
  const homes = [root, join(mainCheckout(cwd) ?? root, '.otea'), join(project.root, '.otea')];
  const ok = homes.some((home) => {
    try {
      const inside = relative(realpathSync(home), real);
      return inside !== '' && !inside.startsWith('..') && !inside.includes(`..${sep}`);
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

export type Paperwork = { lines: string[]; committed?: string };

// The paperwork of the handoff, before the handoff itself. It writes what the handoff needs (the
// commit, the diff and the files attached, the fields, the answers) and says what it did.
export function doPaperwork(
  project: Project,
  one: OneCommand,
  who: { id: string; actor: Actor; channel: 'cli' | 'mcp'; cwd: string },
): Paperwork {
  const { id, actor, channel, cwd } = who;
  const lines: string[] = [];
  const item = getItem(project, id);
  const board = liveBoardOf(project, item.collection);
  const guard = board && guardedBranch(board.def);
  const root = checkoutRoot(cwd) ?? cwd;
  const scratch = join(root, '.otea', 'tmp', id);

  // Everything asked is checked before anything is written: a refusal leaves the copy as it was.
  const files = [...one.attach.map(({ file }) => file), ...one.shots.map(({ file }) => file)].map(
    (file) => insideTheCopy(project, root, file, cwd),
  );
  const fields = { ...one.fields };
  const named = (names: string[], given: string | undefined, what: string) => {
    if (given === undefined) return;
    const part = Object.values(board?.def.parts ?? {}).find((each) =>
      names.includes(each.name.trim().toLowerCase()),
    );
    if (!part) return refuse(`This board has no ${what} to fill.`);
    fields[part.name] = given;
  };
  named(['effort', 'esfuerzo'], one.effort, 'Effort');
  named(['impact', 'impacto'], one.impact, 'Impact');

  // The commit: what is in the copy, never `.otea/`, never a new file that looks like a secret; the
  // project's own hooks run (never --no-verify), and a hook that refuses refuses the handoff.
  let committed: string | undefined;
  const branch = guard ? String(item.fields[guard.id] ?? '').trim() : '';
  if (one.commit !== undefined) {
    if (!guard) lines.push('This board has no branch: nothing was committed.');
    else {
      const here = currentBranch(root);
      const base = guard.guard.base;
      if (branch !== '' && branch !== here)
        refuse(
          `The ${guard.name} of ${id} is ${branch}, but this folder is on ${here}: run it from the copy of ${branch}.`,
        );
      if (branch === '' && (here === base || here === ''))
        refuse(
          `${id} has no ${guard.name} and this folder is on ${base ?? 'the base'}: work on a branch of its own.`,
        );
      const changed = changesOf(root);
      const secret = changed.filter(({ path, fresh }) => fresh && SECRET.test(path));
      if (secret.length > 0)
        refuse(
          `${secret.map(({ path }) => path).join(', ')} looks like a secret and is not in git, so Otea does not commit it: remove it, or add it to .gitignore.`,
        );
      if (changed.length > 0) {
        // Only what git listed outside `.otea/`, named one by one: a pathspec that excludes an
        // ignored folder makes git refuse the whole `add`.
        execFileSync('git', ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], {
          cwd: root,
          input: changed.map(({ path }) => path).join('\0'),
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        const staged = git(root, 'diff', '--cached', '--name-only', '-z')
          .split('\0')
          .filter((path) => path !== '');
        if (staged.length > 0) {
          const message = one.commit === '' ? item.title : one.commit;
          try {
            git(root, 'commit', '-q', '-m', message);
          } catch (error) {
            refuse(`The commit was refused (git, or the project's own hooks):\n${said(error)}\n`);
          }
          committed = git(root, 'rev-parse', '--short', 'HEAD').trim();
          const shown = staged.slice(0, 8).join(', ');
          const more = staged.length > 8 ? ` and ${staged.length - 8} more` : '';
          lines.push(
            `Committed ${staged.length} file${staged.length === 1 ? '' : 's'} as ${committed} (${shown}${more}); .otea/ is never committed.`,
          );
        }
      }
      // The branch it stands on is the item's, when the item named none yet.
      if (branch === '') fields[guard.name] = here;
      // Pushed only when the agent said so: the step that hands the branch freezes it for the
      // review, and a branch the remote never got is refused. The project's own pre-push hook runs.
      if (one.push) {
        const state = pushState(root, here);
        if (state?.kind === 'ahead' || state?.kind === 'unpushed') {
          try {
            git(root, 'push', '-q', '-u', state.push, here);
          } catch (error) {
            refuse(`The push of ${here} was refused:\n${said(error)}\n`);
          }
          lines.push(`Pushed ${here} to ${state.push}.`);
        }
      }
    }
  }

  // The diff of what is handed in, as git computes it from the base: attached before the handoff,
  // so a step that asks for it finds it.
  const attached: string[] = [];
  const as = { actor, channel } as const;
  if (guard && one.commit !== undefined) {
    const name = branch === '' ? (fields[guard.name] ?? '') : branch;
    const base = guard.guard.base;
    const bases = [...(base ? [base, `origin/${base}`] : []), 'origin/HEAD', 'main', 'master'];
    const over = name === '' ? undefined : commitsOver(root, name, bases);
    if (over && over.count > 0) {
      let path = '';
      try {
        const diff = git(root, 'diff', '--no-color', `${over.base}...${name}`);
        mkdirSync(scratch, { recursive: true });
        // Only its own file goes afterwards: the folder holds what the agent keeps there too.
        path = join(scratch, 'changes.diff');
        writeFileSync(path, diff);
        try {
          const done = attachEvidence(project, {
            id,
            path,
            ...as,
            caption: `git diff ${over.base}...${name}, as Otea computed it`,
          });
          if (!done.duplicate) attached.push('the diff');
        } catch (error) {
          // A board with no place for a diff, or one already attached: the handoff says the rest.
          if (!(error instanceof OteaError)) throw error;
        }
      } catch (error) {
        if (error instanceof OteaError) throw error;
        refuse(`Otea could not compute the diff:\n${said(error)}\n`);
      } finally {
        if (path !== '') rmSync(path, { force: true });
      }
    }
  }

  // The refusal of an attach says --module; in this command the part is named in --attach.
  const done = (file: string, extra: { module?: string; role?: EvidenceRole }) => {
    try {
      return attachEvidence(project, { id, path: file, ...as, ...extra });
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
  let next = 0;
  for (const { module } of one.attach) {
    const file = files[next++] as string;
    const result = done(file, module === undefined ? {} : { module });
    if (!result.duplicate) attached.push(module ?? 'a file');
  }
  for (const { role } of one.shots) {
    const file = files[next++] as string;
    const result = done(file, role === undefined ? {} : { role });
    if (!result.duplicate) attached.push(role ? `the ${role} picture` : 'a picture');
  }
  if (attached.length > 0) lines.push(`Attached ${attached.join(', ')}.`);

  if (Object.keys(fields).length > 0) {
    updateItem(project, { id, fields, actor });
    lines.push(`Set ${Object.keys(fields).join(', ')}.`);
  }
  for (const { note, text } of one.replies) {
    try {
      replyNote(project, { id, note, text, actor, channel });
    } catch (error) {
      // An answer given in an earlier try of the same command stays given.
      if (!(error instanceof OteaError) || !/already answered/.test(error.message)) throw error;
    }
  }
  if (one.replies.length > 0)
    lines.push(
      `Answered note${one.replies.length === 1 ? '' : 's'} ${one.replies.map(({ note }) => note).join(', ')}.`,
    );
  return { lines, ...(committed ? { committed } : {}) };
}
