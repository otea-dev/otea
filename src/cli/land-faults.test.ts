import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getItem } from '../app/items.ts';
import { landingsDue, seams } from '../app/landing.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { pendingOf, pendingText } from '../app/pending.ts';
import { reasonText } from '../core/landing-reason.ts';
import { waitsForPerson } from '../core/waiting.ts';
import { selectEvents } from '../store/queries.ts';
import { landWorld, person, until, type World, wait } from './land-testing.ts';
import { cliAt } from './testing.ts';

// What Otea does when landing is not the plain case, on real git and a bare remote. Each says what the
// person reads at the end: nothing lands that they did not approve, nothing is said landed that is not.
// (a bare repository in the world's own scratch folder: it goes with the world, even when a test is cut)
const bare = (w: World): string => {
  const dir = w.scratch();
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', dir], { stdio: 'ignore' });
  return dir;
};
const said = (of: { reason?: Parameters<typeof reasonText>[0] } | undefined): string =>
  of?.reason === undefined ? '' : reasonText(of.reason);

const hook = (remote: string, name: string, body: string) =>
  writeFileSync(join(remote, 'hooks', name), `#!/bin/sh\n${body}`, { mode: 0o755 });

describe('a remote that is not called origin', () => {
  const w = landWorld({ remote: 'upstream' });

  it('lands in it, and the person’s folder follows what the remote holds', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' }, { mode: 'manual' });
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    await w.approve(id);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
    expect(w.remoteMain()).toBe(tip);
    expect(w.git('rev-parse', 'main')).toBe(tip);
  }, 240_000);
});

describe('the one remote there is, with main tracking nothing', () => {
  const w = landWorld({ remote: 'github', tracked: false });

  it('lands in it', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' }, { mode: 'manual' });
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    await w.approve(id);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
    expect(w.remoteMain()).toBe(tip);
  }, 240_000);
});

describe('two remotes and main tracking none', () => {
  const w = landWorld({ remote: 'upstream', tracked: false });

  it('stops and says which remotes there are: it never guesses where main goes', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' }, { mode: 'manual' });
    const other = bare(w);
    w.git('remote', 'add', 'mirror', other);
    const before = w.remoteMain();
    await w.approve(id);
    expect(w.done(id)).toBe(false);
    expect(w.remoteMain()).toBe(before);
    const view = w.view(id);
    expect(view).toMatchObject({ by: 'person', state: 'waiting-person' });
    expect(view?.reason?.key).toBe('remote_untracked');
    expect(said(view)).toContain('upstream');
    expect(said(view)).toContain('mirror');
    expect(() => execFileSync('git', ['rev-parse', 'refs/heads/main'], { cwd: other })).toThrow();
  }, 240_000);
});

describe('a remote the agent repointed after Otea knew the repository', () => {
  const w = landWorld();

  it('pushes nothing there: it stops and asks the person', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const attacker = bare(w);
    w.git('remote', 'set-url', 'origin', attacker);
    await w.approve(id);
    expect(w.done(id)).toBe(false);
    expect(() =>
      execFileSync('git', ['rev-parse', 'refs/heads/main'], { cwd: attacker }),
    ).toThrow();
    expect(() =>
      execFileSync('git', ['rev-parse', 'refs/heads/change'], { cwd: attacker }),
    ).toThrow();
    const view = w.view(id);
    expect(view).toMatchObject({ by: 'person', state: 'waiting-person' });
    expect(view?.reason?.key).toBe('repo_unknown');
    expect(said(view)).toContain('otea repos add');
  }, 240_000);
});

describe('no remote, main moved, other items open', () => {
  const w = landWorld({ noRemote: true });

  it('merges main in and lands each one, the gate asked about the local main', async () => {
    const first = await w.handedIn(1, 'First', { 'a.txt': 'a\n' });
    const second = await w.handedIn(2, 'Second', { 'b.txt': 'b\n' });
    writeFileSync(join(w.repo.dir, 'other.txt'), 'main moved\n');
    w.git('commit', '-q', '-am', 'main moves on');
    w.approveHeld(first);
    const one = await w.landHere(first);
    expect(one.kind, JSON.stringify(one)).toBe('landed');
    w.approveHeld(second);
    const two = await w.landHere(second);
    expect(two.kind, JSON.stringify(two)).toBe('landed');
    expect(w.git('show', 'main:a.txt')).toBe('a');
    expect(w.git('show', 'main:b.txt')).toBe('b');
    expect(w.git('show', 'main:other.txt')).toBe('main moved');
  }, 300_000);
});

describe('an approval of no change', () => {
  const w = landWorld();

  it('closes as nothing merged, never as landed, and pushes nothing', async () => {
    const id = await w.handedIn(1, 'Already fine', {}, { mode: 'nothing' });
    const before = w.remoteMain();
    await w.approve(id);
    expect(w.done(id)).toBe(true);
    expect(w.remoteMain()).toBe(before);
    w.project((p) => {
      const closing = selectEvents(p.db, id)
        .filter(({ type, data }) => type === 'transitioned' && String(data.to) === 'done')
        .at(-1);
      expect(closing?.data.nothingLanded).toBe(true);
    });
    const shown = await w.otea('show', id);
    expect(shown.out).not.toMatch(/landed by Otea|Commit.*[0-9a-f]{7}/);
  }, 240_000);
});

describe('a push that gets no answer, and a main that moved on after it', () => {
  const w = landWorld();

  it('a push the remote took but never answered is looked at, and closed as landed', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    hook(
      w.remote,
      'post-receive',
      'while read old new ref; do\n  if [ "$ref" = "refs/heads/main" ]; then sleep 20; fi\ndone\nexit 0\n',
    );
    w.approveHeld(id);
    // The limit ends the push while the hook holds the answer (20 s), and it must come after the
    // remote took the commit: at 2.5 s a loaded runner's push had not got there yet.
    const result = await w.landHere(id, { pushMs: 10_000 });
    expect(result.kind, JSON.stringify(result)).toBe('landed');
    expect(w.remoteMain()).toBe(tip);
    expect(w.closings(id)).toHaveLength(1);
  }, 240_000);

  it('a push that never reached the remote is said as unknown, not as refused, and looked at again', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    hook(
      w.remote,
      'pre-receive',
      'while read old new ref; do\n  if [ "$ref" = "refs/heads/main" ]; then sleep 20; fi\ndone\nexit 0\n',
    );
    const before = w.remoteMain();
    w.approveHeld(id);
    const result = await w.landHere(id, { pushMs: 1500 });
    expect(result).toMatchObject({ kind: 'stopped', state: 'waiting-remote' });
    if (result.kind === 'stopped')
      expect(['push_silent', 'push_silent_unknown']).toContain(result.reason.key);
    expect(w.remoteMain()).toBe(before);
    expect(w.view(id)).toMatchObject({ by: 'otea', state: 'waiting-remote' });
  }, 240_000);

  it('main moved on after the push: the landing is still closed as landed', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    hook(
      w.remote,
      'post-receive',
      'export GIT_AUTHOR_NAME=x GIT_AUTHOR_EMAIL=x@x GIT_COMMITTER_NAME=x GIT_COMMITTER_EMAIL=x@x\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/main" ]; then\n    tree=$(git rev-parse "refs/heads/main^{tree}")\n    next=$(git commit-tree "$tree" -p refs/heads/main -m "on top")\n    git update-ref refs/heads/main "$next"\n  fi\ndone\nexit 0\n',
    );
    w.approveHeld(id);
    const result = await w.landHere(id);
    expect(result.kind, JSON.stringify(result)).toBe('landed');
    expect(w.done(id)).toBe(true);
    expect(w.onRemote('show', 'main:shared.txt')).toBe('two');
  }, 240_000);
});

describe('what the state of a landing says', () => {
  const w = landWorld();

  it('an item already at its land step when the project turns to Otea is found and landed', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.project((p) => void setPaperwork(p, 'agent', person));
    w.approveHeld(id);
    w.project((p) => void setPaperwork(p, 'otea', person));
    expect(w.project((p) => landingsDue(p))).toEqual([id]);
    expect(await w.landDue()).toEqual([id]);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
  }, 240_000);

  it('a landing that throws ends in a true state with its reason, and a new approval gets a new try', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.approveHeld(id);
    seams.at = (step) => {
      if (step === 'checked') throw new Error('a test made it fail at checked');
    };
    try {
      await w.landHere(id).catch(() => undefined);
    } finally {
      seams.at = () => undefined;
    }
    const view = w.view(id);
    expect(view?.state).not.toBe('running');
    expect(said(view)).toContain('checked');
    expect(w.done(id)).toBe(false);
    // The same tip approved again: it is tried again, and the old reason is gone.
    w.project((p) => {
      const item = getItem(p, id);
      expect(item.lease === null || item.lease.holder === 'otea').toBe(true);
    });
    const again = await w.landHere(id);
    expect(again.kind, JSON.stringify(again)).toBe('landed');
  }, 240_000);

  it('a second landing of the same item in this process waits its turn and leaves the running one’s row alone', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.approveHeld(id);
    let second: Promise<{ kind: string }> | undefined;
    let firstDone = false;
    let atSecondsEnd: { firstDone: boolean; state: string | undefined } | undefined;
    seams.at = (step) => {
      // The first is running and holds the repository: the second asks for it and gives up at once.
      // At once is no wait at all: with 1 ms, a first look that took less slept a whole poll
      // (250 ms), and the first landing had finished by the next one.
      if (step === 'running')
        second = w.landHere(id, { waitMs: 0 }).finally(() => {
          // (the row as the second leaves it, while the first may still be going)
          atSecondsEnd = { firstDone, state: w.view(id)?.state };
        });
    };
    let first: { kind: string };
    try {
      first = await w.landHere(id);
      firstDone = true;
    } finally {
      seams.at = () => undefined;
    }
    expect(await second).toMatchObject({ kind: 'busy' });
    // While the first still ran, its row said so (a second one never wrote «pending» over it).
    if (atSecondsEnd?.firstDone === false) expect(atSecondsEnd.state).toBe('running');
    expect(first.kind).toBe('landed');
  }, 240_000);

  it('a git that does not answer is said as that, never as a branch that is gone', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.approveHeld(id);
    // The repository's configuration breaks as the landing starts: every git command ends 128, and none
    // of them is git's own «there is no such branch» (an exit 1 with nothing printed).
    const config = join(w.repo.dir, '.git', 'config');
    const kept = readFileSync(config);
    seams.at = (step) => {
      if (step === 'running') appendFileSync(config, '\n[broken\n');
    };
    try {
      await w.landHere(id).catch(() => undefined);
    } finally {
      seams.at = () => undefined;
      writeFileSync(config, kept);
    }
    expect(w.view(id)?.reason?.key).toBe('git_silent');
    expect(w.done(id)).toBe(false);
  }, 240_000);

  it('a stale failed reason does not survive a fresh approval of the same tip', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    writeFileSync(
      join(w.repo.dir, '.git', 'hooks', 'pre-push'),
      '#!/bin/sh\necho "lint: not today" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    await w.approve(id);
    expect(w.view(id)).toMatchObject({ by: 'agent', state: 'failed' });
    // An agent takes it back to the step it was done in; it is handed in again, the branch as it was.
    const agent = w.asAgent(id);
    expect((await agent('claim', id)).code).toBe(0);
    const back = await agent('handoff', id, '--way', 'Hacerlo', '--reason', 'try it again');
    expect(back.code, `${back.out}${back.err}`).toBe(0);
    expect((await agent('claim', id)).code).toBe(0);
    const again = await agent('handoff', id, '--commit', '--note', 'same branch, handed in again');
    expect(again.code, `${again.out}${again.err}`).toBe(0);
    rmSync(join(w.repo.dir, '.git', 'hooks', 'pre-push'));
    w.approveHeld(id);
    expect(w.view(id)).toEqual({ by: 'otea', state: 'pending' });
    w.project((p) => expect(getItem(p, id).lease?.holder).toBe('otea'));
  }, 300_000);
});

describe('what waits for the person, and what waits for the remote', () => {
  const w = landWorld({ noRemote: true });

  it('a folder with changes of its own is the person’s wait, counted once, and no agent is told it is theirs', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.approveHeld(id);
    writeFileSync(join(w.repo.dir, 'shared.txt'), 'mine, not committed\n');
    const result = await w.landHere(id);
    expect(result).toMatchObject({ kind: 'stopped', state: 'waiting-person' });
    expect(w.view(id)).toMatchObject({ by: 'person', state: 'waiting-person' });
    w.project((p) => {
      expect(waitsForPerson(getItem(p, id), Date.now())).toBe(true);
      const pending = pendingOf(p);
      expect(pending.entries.map(({ ref }) => ref)).toContain(id);
      expect(pending.count).toBe(1);
      // What `otea pending` tells the assistant says what to do.
      expect(pendingText(pending)).toContain(
        'Your folder has changes to tracked files (shared.txt)',
      );
    });
    // `otea show` says Otea has it, with the reason, and offers no claim.
    const shown = await w.otea('show', id);
    expect(shown.out).toContain('Approved: Otea lands it.');
    expect(shown.out).toContain('Your folder has changes to tracked files (shared.txt)');
    expect(shown.out).not.toContain('Claim it first');
    // No agent can take it, and the queue does not call for a worker.
    const taken = await w.asAgent(id)('claim', id);
    expect(taken.code).not.toBe(0);
    expect(`${taken.out}${taken.err}`).toMatch(/Otea|person/);
    const next = await w.otea('next', '--collection', 'Cambios', '--claim');
    expect(next.out).toContain('Nothing to do');
    w.project((p) => expect(getItem(p, id).lease).toBeNull());
    w.project((p) => {
      const pending = pendingOf(p);
      expect(pending.queues?.flatMap(({ waiting }) => waiting) ?? []).not.toContain(id);
    });
    // «I did it: try again»: they put it aside, and Otea lands it.
    w.git('checkout', '--', 'shared.txt');
    const again = await w.landHere(id);
    expect(again.kind, JSON.stringify(again)).toBe('landed');
  }, 300_000);
});

describe('a remote that waits', () => {
  const w = landWorld();

  it('is tried again by Otea and is nobody’s task meanwhile', async () => {
    writeFileSync(
      join(w.remote, 'hooks', 'pre-receive'),
      '#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/main" ] && [ -f "$GIT_DIR/closed" ]; then\n    echo "remote: error: GH006: Protected branch update failed for refs/heads/main." >&2\n    exit 1\n  fi\ndone\nexit 0\n',
      { mode: 0o755 },
    );
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    writeFileSync(join(w.remote, 'closed'), 'x');
    await w.approve(id);
    expect(w.view(id)).toMatchObject({ by: 'otea', state: 'waiting-remote' });
    const taken = await w.asAgent(id)('claim', id);
    expect(taken.code).not.toBe(0);
    // Nobody waits for the person on it.
    w.project((p) => {
      expect(waitsForPerson(getItem(p, id), Date.now())).toBe(false);
      expect(pendingOf(p).entries.map(({ ref }) => ref)).not.toContain(id);
    });
    const shown = await w.otea('show', id);
    expect(shown.out).toContain('It waits for the remote, which Otea asks again by itself.');
    expect(shown.out).not.toContain('Claim it first');
    // The remote opens: Otea looks again on its own.
    rmSync(join(w.remote, 'closed'));
    // Not yet: the remote was looked at a moment ago.
    expect(w.project((p) => landingsDue(p))).toEqual([]);
    expect(await w.landDue({ retryMs: 0 })).toEqual([id]);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
  }, 300_000);
});

describe('a hook of the person’s that hangs', () => {
  const w = landWorld();

  it('cannot stop the desk: the landing goes on, the event loop is never held, the hook is ended', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const marker = join(w.scratch(), 'hook-started').replace(/\\/g, '/');
    writeFileSync(
      join(w.repo.dir, '.git', 'hooks', 'post-merge'),
      `#!/bin/sh\necho x > "${marker}"\nsleep 120\n`,
      { mode: 0o755 },
    );
    w.approveHeld(id);
    let longest = 0;
    let last = Date.now();
    const tick = setInterval(() => {
      const now = Date.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 50);
    try {
      const started = Date.now();
      // The hook is ended after syncMs: a landing that waited for git synchronously would hold the loop for all
      // of it (16 s). Half of it is more than a busy machine keeps the loop from its turn (4 s was passed
      // with other suites running beside this one), and well under what that blocking git would.
      const result = await w.landHere(id, { syncMs: 16_000 });
      expect(result.kind, JSON.stringify(result)).toBe('landed');
      expect(Date.now() - started).toBeLessThan(60_000);
    } finally {
      clearInterval(tick);
    }
    expect(longest, 'the event loop was held by git').toBeLessThan(8000);
    expect(w.done(id)).toBe(true);
  }, 240_000);
});

describe('a merge that fails and is no conflict', () => {
  const w = landWorld();

  it('is said as what it is, the item stays where it is and the copy is clean', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.moveRemote({ 'other.txt': 'changed elsewhere\n' });
    writeFileSync(
      join(w.repo.dir, '.git', 'hooks', 'pre-merge-commit'),
      '#!/bin/sh\necho "no merges before lunch" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    const before = w.remoteMain();
    await w.approve(id);
    expect(w.done(id)).toBe(false);
    expect(w.remoteMain()).toBe(before);
    w.project((p) => expect(w.bounced(p, id)).toBe(false));
    const view = w.view(id);
    expect(view?.by).toBe('agent');
    expect(view?.reason?.key).toBe('merge_failed');
    expect(said(view)).toContain('no merges before lunch');
    expect(said(view)).not.toContain('conflicts with what you handed in');
    expect(w.git('-C', w.treeOf(id), 'status', '--porcelain')).toBe('');
  }, 240_000);
});

describe('the old text of an agent that waits, racing the hold', () => {
  const w = landWorld();

  it('is never given the item the person just approved while Otea lands it', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const stop = new AbortController();
    const waiting = cliAt(w.repo.dir, { OTEA_AGENT: 'quill', OTEA_HOME: w.home }, stop.signal)(
      'wait',
      '--turn',
      'agent',
      '--unclaimed',
      '--collection',
      'Cambios',
      '--timeout',
      '120s',
    );
    // The waiter is there (it says so in its presence) before the person approves.
    const listening = () =>
      w.project(
        (p) =>
          p.db
            .prepare("SELECT 1 AS x FROM agents WHERE name = 'quill' AND waiting_turn = 'agent'")
            .get() !== undefined,
      );
    expect(await until(listening, 30_000), 'the waiting agent never listened').toBe(true);
    await w.approve(id);
    expect(w.done(id)).toBe(true);
    // A waiter that would be woken by it is woken within a second of the change (its watch is the
    // database's own); a second without a word from it is the answer.
    await wait(1000);
    stop.abort();
    const heard = await waiting;
    expect(`${heard.out}${heard.err}`).not.toContain(id);
  }, 240_000);
});
