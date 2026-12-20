import { type Ran, runTree } from './run-tree.ts';

// Git as Otea runs it for the paperwork: never a prompt (a credential question is no question there:
// it is a refusal that says so), a time limit that ends the whole tree (a hook is a child of the
// push), a neutral language so its words can be read, and an identity of Otea's own for the commits
// it makes (a merge in a copy needs one, whatever the person's git is set to).

const IDENTITY = {
  GIT_AUTHOR_NAME: 'otea',
  GIT_AUTHOR_EMAIL: 'otea@localhost',
  GIT_COMMITTER_NAME: 'otea',
  GIT_COMMITTER_EMAIL: 'otea@localhost',
};

export const gitRun = (
  cwd: string,
  args: readonly string[],
  { timeoutMs = 60_000, identity = false }: { timeoutMs?: number; identity?: boolean } = {},
): Promise<Ran> =>
  runTree('git', args, {
    cwd,
    timeoutMs,
    env: {
      ...process.env,
      LC_ALL: 'C',
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
      ...(identity ? IDENTITY : {}),
    },
    head: 40,
    tail: 40,
  });

// The first lines of what git printed, for a reason a person reads.
export const firstLines = (text: string, lines = 4): string =>
  text
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .slice(0, lines)
    .join(' ')
    .slice(0, 400);

// Whether a git command ended 0 (and started at all).
export const succeeded = (ran: Ran): boolean => ran.started && ran.code === 0 && !ran.timedOut;
