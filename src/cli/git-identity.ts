import { execFileSync } from 'node:child_process';

// Whether git cannot tell who would sign a commit made in `cwd`: no name or email set, and nothing it may
// work out by itself (`user.useConfigOnly`, a computer with no real user or host). Asked of git itself,
// `git var GIT_AUTHOR_IDENT` and `GIT_COMMITTER_IDENT`, which end with a fatal error (128) exactly when a
// commit would not be signed: never read from the words of a failed commit, which git says in the
// language of the computer (the Spanish of a Mac runner is no «Author identity unknown»).
export function identityMissing(cwd: string): boolean {
  for (const which of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
    try {
      execFileSync('git', ['var', which], {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 20_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      const status = (error as { status?: number | null }).status;
      if (status === 128) return true;
    }
  }
  return false;
}
