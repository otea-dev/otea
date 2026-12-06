import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CheckCause,
  CheckEvidence,
  CheckOther,
  MergeCheck,
} from '../core/board/merge-check.ts';
import type { Actor } from '../core/item.ts';
import { insertCheckChange, selectMergeCheck, updateMergeCheck } from '../store/queries.ts';
import { mergeRoundAt, remoteBaseTip } from './branch-files.ts';
import type { Project } from './project.ts';

// An approval carries over a merge of main only when Otea itself checked the combined result
// (docs/specs/2026-12-06-approval-carries-over-merge.md): the item's own change is the one the person
// approved, and the project's check command passes on the merged tree. «No variation» is both at
// once; anything else is a warning with its cause and evidence. Nothing here takes the agent's word:
// the base is asked of the remote, the round is read from git, and the command runs in a worktree
// of its own, never in the person's checkout.

// The project's check: the command and how long it may run. Set by the person only (a command an
// agent could set would be a way to carry anything over), read by Otea when it checks a merge.
export const DEFAULT_CHECK_TIMEOUT_MS = 10 * 60_000;

export type MergeCheckSetting = { command: string; timeoutMs: number };

export function mergeCheckSetting(db: DatabaseSync): MergeCheckSetting | undefined {
  const found = selectMergeCheck(db);
  return (
    found && { command: found.command, timeoutMs: found.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS }
  );
}

// Only the person at the desk sets it (server: POST /project/check, from this computer's signed-in
// browser); there is no command-line way to, so nothing an agent runs can. Each change is kept signed
// by the person that made it (`check_changes`).
export function setMergeCheck(
  db: DatabaseSync,
  check: { command: string; timeoutMs?: number | null } | null,
  by: Actor,
  at: string = new Date().toISOString(),
): MergeCheckSetting | undefined {
  if (by.kind !== 'human') throw new Error('The project check is set by the person at the desk');
  const command = check?.command.trim();
  const timeoutMs = command ? (check?.timeoutMs ?? null) : null;
  updateMergeCheck(db, command ? { command, timeoutMs } : null);
  insertCheckChange(db, { at, actor: by, command: command || null, timeoutMs });
  return mergeCheckSetting(db);
}

const GIT_MS = 60_000;
const TAIL_LINES = 40;
const TAIL_CHARS = 4000;
const KEPT_OTHERS = 5;

// Git's own answer, undefined when it failed.
function git(cwd: string, args: readonly string[], input?: string): string | undefined {
  try {
    return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: GIT_MS,
      maxBuffer: 64 * 1024 * 1024,
      ...(input === undefined ? {} : { input }),
      env: {
        ...process.env,
        LC_ALL: 'C',
        GIT_TERMINAL_PROMPT: '0',
        GIT_AUTHOR_NAME: 'otea',
        GIT_AUTHOR_EMAIL: 'otea@localhost',
        GIT_COMMITTER_NAME: 'otea',
        GIT_COMMITTER_EMAIL: 'otea@localhost',
      },
    });
  } catch (error) {
    // A merge with conflicts exits 1 and still says so on stdout.
    const { status, stdout } = error as { status?: number | null; stdout?: unknown };
    return status === 1 && typeof stdout === 'string' && args[0] === 'merge-tree'
      ? stdout
      : undefined;
  }
}

const lines = (text: string | undefined): string[] =>
  (text ?? '').split(/\r?\n/).filter((line) => line !== '');

// What a diff does, whatever the lines around it: git's patch id of the diff with no context, so a
// change that moved (main added lines above it) has the same id, and one that changed has another.
export function patchId(root: string, from: string, to: string, file?: string): string | undefined {
  const diff = git(root, [
    'diff',
    '-U0',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '--binary',
    '--full-index',
    from,
    to,
    ...(file === undefined ? [] : ['--', file]),
  ]);
  if (diff === undefined) return undefined;
  if (diff.trim() === '') return '';
  return git(root, ['patch-id', '--verbatim'], diff)?.split(/\s+/)[0] ?? undefined;
}

const filesOf = (root: string, from: string, to: string): string[] =>
  lines(git(root, ['diff', '--no-ext-diff', '--no-renames', '--name-only', from, to]));

// The files whose change is not the same in the approved work (over the base it left) as in the
// combined result (over the base now).
function changedFiles(root: string, was: [string, string], now: [string, string]): string[] {
  const all = new Set([...filesOf(root, ...was), ...filesOf(root, ...now)]);
  return [...all]
    .filter((file) => patchId(root, ...was, file) !== patchId(root, ...now, file))
    .sort();
}

// The commits main brought in since the work was approved, newest first, the ones touching `files`
// when it names some.
function othersOf(
  root: string,
  from: string,
  onto: string,
  files: readonly string[],
): CheckOther[] {
  const out = git(root, [
    'log',
    `-n${KEPT_OTHERS}`,
    '--no-merges',
    '--format=%H%x09%s',
    `${from}..${onto}`,
    ...(files.length > 0 ? ['--', ...files] : []),
  ]);
  return lines(out).flatMap((line) => {
    const [commit, ...subject] = line.split('\t');
    return commit ? [{ commit, subject: subject.join('\t') }] : [];
  });
}

const isAncestor = (root: string, older: string, newer: string): boolean =>
  spawnSync('git', ['merge-base', '--is-ancestor', older, newer], {
    cwd: root,
    windowsHide: true,
    timeout: GIT_MS,
  }).status === 0;

// The commit that lands: the tip itself when it holds main as it is now, else the tip merged into
// main as the push gate lands it (app/gates.ts: an approved tip lands as a merge of it into the base).
// Undefined with the files that clash when they do not merge.
function combinedOf(
  root: string,
  tip: string,
  onto: string,
): { commit: string } | { conflict: string[] } | undefined {
  if (isAncestor(root, onto, tip)) return { commit: tip };
  // `--name-only`: the tree, then the files that clash (when any), a blank line, git's messages.
  const made = spawnSync('git', ['merge-tree', '--write-tree', '--name-only', onto, tip], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: GIT_MS,
  });
  if (made.status !== 0 && made.status !== 1) return undefined;
  const [tree = '', ...rest] = (made.stdout ?? '').split(/\r?\n/);
  if (made.status === 1) {
    const clash = rest.slice(0, Math.max(0, rest.indexOf('')));
    return { conflict: clash.length > 0 ? clash : [tree] };
  }
  const commit = git(root, ['commit-tree', tree, '-p', onto, '-p', tip, '-m', 'otea check']);
  return commit ? { commit: commit.trim() } : undefined;
}

type Ran = { exit: number | null; timedOut: boolean; tail: string; ms: number };

// Kills the command and whatever it started (a shell runs it, and a test run starts more).
function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

// The command runs with an environment of its own, never the one of whoever started the server or of
// an agent: only what a shell and a toolchain need to find themselves (the PATH and the system's own
// folders, the home and temp folders, the language), nothing that names a credential or changes how
// node, npm or git behave (tokens and API keys, NODE_OPTIONS, npm_config_*, GIT_*, OTEA_*).
const KEPT_VARIABLES =
  /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|USER|USERNAME|LOGNAME|SHELL|TERM|LANG|LC_[A-Z]+|TZ|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES(\(X86\))?|PROGRAMW6432|COMMONPROGRAMFILES(\(X86\))?|NUMBER_OF_PROCESSORS|PROCESSOR_[A-Z]+|OS)$/i;
const SECRET_VARIABLES = /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|API_?KEY|PRIVATE)/i;

export function cleanEnvironment(source: NodeJS.ProcessEnv, hooks: string): Record<string, string> {
  const kept = Object.entries(source).flatMap(([name, value]) =>
    value !== undefined && KEPT_VARIABLES.test(name) && !SECRET_VARIABLES.test(name)
      ? [[name, value] as const]
      : [],
  );
  return {
    ...Object.fromEntries(kept),
    CI: '1',
    OTEA_MERGE_CHECK: '1',
    // A git the command runs finds none of the repository's hooks either.
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: hooks,
  };
}

function runCommand(command: string, cwd: string, hooks: string, timeoutMs: number): Promise<Ran> {
  const env = cleanEnvironment(process.env, hooks);
  const began = Date.now();
  return new Promise((resolve) => {
    let text = '';
    let timedOut = false;
    const child = spawn(command, {
      shell: true,
      cwd,
      env: { ...env, CI: '1', OTEA_MERGE_CHECK: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    const keep = (chunk: Buffer) => {
      text = (text + chunk.toString('utf8')).slice(-4 * TAIL_CHARS);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    let done = false;
    const finish = (exit: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(patience);
      const tail = text.split(/\r?\n/).slice(-TAIL_LINES).join('\n').trim().slice(-TAIL_CHARS);
      resolve({ exit, timedOut, tail, ms: Date.now() - began });
    };
    let patience: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      // The pipes close with the processes; if something holds them, the answer does not wait.
      patience = setTimeout(() => finish(null), 5000);
    }, timeoutMs);
    child.on('error', () => finish(null));
    child.on('close', (code) => finish(code));
  });
}

// Runs the command on `commit` checked out in a worktree of its own, in a folder made for this run
// alone in the system's temp folder, outside the project: node cannot resolve a package of the
// person's node_modules from there, and two runs (of the same item too) never share or remove each
// other's copy. The repository's hooks do not run, for the checkout or for a git the command starts
// (an empty folder is the hooks path). Taken away afterwards whatever happened.
async function checkedOut(
  root: string,
  commit: string,
  command: string,
  timeoutMs: number,
): Promise<Ran | undefined> {
  const folder = mkdtempSync(join(tmpdir(), 'otea-check-'));
  const tree = join(folder, 'tree');
  const hooks = join(folder, 'no-hooks');
  mkdirSync(hooks);
  try {
    if (
      git(root, ['-c', `core.hooksPath=${hooks}`, 'worktree', 'add', '--detach', tree, commit]) ===
      undefined
    )
      return undefined;
    try {
      return await runCommand(command, tree, hooks, timeoutMs);
    } finally {
      git(root, ['worktree', 'remove', '--force', tree]);
      git(root, ['worktree', 'prune']);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

export type MergeCheckInput = {
  // The item, for the folder its worktree uses.
  id: string;
  // The commit the person approved, and the commit handed off now (the agent's merge of main).
  since: string;
  tip: string;
  // The branch the board protects.
  base: string;
};

const warn = (cause: CheckCause, evidence: CheckEvidence): MergeCheck => ({
  carried: false,
  cause,
  evidence,
});

// Whether the approval of `since` carries over the merge handed off as `tip`. It does when all of
// this holds, each read by Otea itself:
//   1. the round only merges main into the approved work and changed nothing by hand
//      (mergeRoundAt: no commit of its own, nothing the automatic merge does not give);
//   2. the item's own change over main is the one approved (the same patch id, over the base it
//      left then and the base now), so another item's work did not alter what was approved;
//   3. the project's check command, run on the combined result in a worktree of its own, exits 0
//      in time.
// Otherwise the cause, the files, the commits main brought in and the end of the command's output.
export async function checkMergeRound(
  project: Project,
  { since, tip, base }: MergeCheckInput,
): Promise<MergeCheck> {
  const { root } = project;
  const evidence: CheckEvidence = { since, tip };
  const onto = remoteBaseTip(root, base);
  const round = onto === undefined ? undefined : mergeRoundAt(root, since, tip, base);
  if (onto === undefined || round === undefined) return warn('unchecked', evidence);
  Object.assign(evidence, { joined: round.joined, onto });
  const oldBase = (git(root, ['merge-base', since, onto]) ?? '').trim();
  if (oldBase === '') return warn('unchecked', evidence);
  const others = (files: readonly string[]) => ({ others: othersOf(root, oldBase, onto, files) });

  if (round.files.length > 0)
    return warn('changed', { ...evidence, files: round.files, ...others(round.files) });

  const combined = combinedOf(root, tip, onto);
  if (combined === undefined) return warn('unchecked', evidence);
  if ('conflict' in combined)
    return warn('conflict', {
      ...evidence,
      files: combined.conflict,
      ...others(combined.conflict),
    });

  const before = patchId(root, oldBase, since);
  const now = patchId(root, onto, combined.commit);
  if (before === undefined || now === undefined) return warn('unchecked', evidence);
  if (before !== now) {
    const files = changedFiles(root, [oldBase, since], [onto, combined.commit]);
    return warn('variation', { ...evidence, files, ...others(files) });
  }

  return runOnCombined(project, evidence, combined.commit, others([]));
}

// The project's check command on the combined result, in a copy of its own: passes when it exits 0 in
// time. The evidence names the tree it ran on, the only tree an approval it carried may land.
async function runOnCombined(
  project: Project,
  evidence: CheckEvidence,
  commit: string,
  others: { others: CheckOther[] },
): Promise<MergeCheck> {
  const { root } = project;
  const setting = mergeCheckSetting(project.db);
  if (!setting) return warn('unconfigured', { ...evidence, ...others });
  const tree = (git(root, ['rev-parse', `${commit}^{tree}`]) ?? '').trim();
  if (tree === '') return warn('unchecked', evidence);
  const ran = await checkedOut(root, commit, setting.command, setting.timeoutMs);
  if (ran === undefined) return warn('unchecked', evidence);
  const result: CheckEvidence = {
    ...evidence,
    tree,
    command: setting.command,
    exit: ran.exit,
    ms: ran.ms,
    tail: ran.tail,
    ...(ran.timedOut ? { timeoutMs: setting.timeoutMs } : {}),
  };
  if (ran.timedOut) return warn('timeout', { ...result, ...others });
  if (ran.exit !== 0) return warn('failed', { ...result, ...others });
  return { carried: true, evidence: result };
}

// An approved item that is on its way to land while main moved ahead of the branch since the person
// approved it (it never came back to merge): the project's check, on `tip` merged into main as the
// remote has it now, so what lands has been checked together with what other items brought in. The
// item's own change is not compared (nothing was merged by anyone: the push gate lands this very
// merge). The tree it checked is the tree the gate then holds the landing to.
export async function checkLanding(
  project: Project,
  { tip, base }: { tip: string; base: string },
): Promise<MergeCheck> {
  const { root } = project;
  const evidence: CheckEvidence = { since: tip, tip };
  const onto = remoteBaseTip(root, base);
  if (onto === undefined) return warn('unchecked', evidence);
  evidence.onto = onto;
  const oldBase = (git(root, ['merge-base', tip, onto]) ?? '').trim();
  const others = { others: oldBase === '' ? [] : othersOf(root, oldBase, onto, []) };
  const combined = combinedOf(root, tip, onto);
  if (combined === undefined) return warn('unchecked', evidence);
  if ('conflict' in combined)
    return warn('conflict', { ...evidence, files: combined.conflict, ...others });
  return runOnCombined(project, evidence, combined.commit, others);
}
