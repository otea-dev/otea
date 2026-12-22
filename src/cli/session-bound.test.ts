import { type ChildProcess, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistantStatus } from '../app/assistant.ts';
import { listConversation, postPersonMessage } from '../app/conversation.ts';
import { hearAgent, listAgents, processAlive } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { advicesAfterHandoff } from '../core/board/advice.ts';
import { createMcpServer } from '../mcp/server.ts';
import { insertSignal, selectOpenSignals } from '../store/assistant.ts';
import { selectEvents, selectListenerProcesses } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import { missedLately, fileOf as missFileOf, noteMiss } from './harness-miss.ts';
import { listProcesses } from './owner.ts';
import {
  cliAt,
  declareProfiles,
  presetCollection,
  removeOnceReleased,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

// A process listing that takes longer than the guard waits (3 s) reads as «unverified» and lets the
// command through: an impostor then passes on a slow runner (a Windows CI run answered exit 0 where
// 7 was expected). Every session these tests start waits for its listing up to the guard's own
// ceiling instead, so the refusal rests on the listing completing, not on the machine's speed. The
// guard only lets the wait be raised (cli/session-guard.ts readMsOf), never shortened: that clamp
// is checked in session-judge.test.ts and, end to end against a stub listing, in session-wait.test.ts.
const SLOW_LISTING_OK = { OTEA_SESSION_READ_MS: '60000' };

// U8 (field study 4): `otea say "..." --as claude-sec` from any other process posted in Hablar
// labelled ASISTENTE, as the real one. The assistant is bound to the harness session noted for it:
// while that session runs, an act under its name from another harness is refused; once it is gone a
// new session takes over. A worker's name likewise cannot act on an item its live session leased.
describe('an agent name is bound to the harness session noted for it', () => {
  let repo: TempRepo;
  let scratch: string;
  const children: ChildProcess[] = [];
  // Each test names its own agents: an agent's home is the project it first worked in.
  let round = 0;
  let sol = '';
  let quill = '';

  beforeEach(async () => {
    round += 1;
    sol = `sol${round}`;
    quill = `quill${round}`;
    repo = tempGitRepo();
    scratch = mkdtempSync(join(tmpdir(), 'otea-session-bound-'));
    const owner = cliAt(repo.dir);
    await owner('init', '--local');
    declareProfiles(repo.dir, sol, quill);
    presetCollection(repo.dir, 'tasks');
    await owner('profile', '--role', 'assistant', '--as', sol);
    await cliAt(repo.dir, { OTEA_AGENT: quill })(
      'create',
      '--collection',
      'tasks',
      '--title',
      'First',
      '--description',
      'D',
    );
  }, 60_000);

  afterEach(async () => {
    for (const child of children.splice(0)) {
      child.kill();
    }
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10 });
    await removeOnceReleased(repo.dir);
  });

  // A harness session: a process named as a known one that runs one otea command once told to
  // (`go`), writes what it printed to a file and lives on, as a session does.
  const harness = (name: string, ...argv: string[]) =>
    harnessRunning(join(scratch, `${name}-claude-code.js`), name, ...argv);

  // The same, running a script a harness Otea knows by name runs (its first find is the session at
  // once, as a real one's: `claude`), not a process it takes for a candidate until a second wait.
  const knownHarness = (name: string, ...argv: string[]) => {
    mkdirSync(join(scratch, name));
    return harnessRunning(join(scratch, name, 'claude-code.js'), name, ...argv);
  };

  const harnessRunning = (script: string, name: string, ...argv: string[]) => {
    const out = join(scratch, `${name}.json`);
    const goFile = join(scratch, `${name}.go`);
    writeFileSync(
      script,
      [
        "const { spawn } = require('node:child_process');",
        "const { existsSync, renameSync, writeFileSync } = require('node:fs');",
        'const [out, goFile, main, ...all] = process.argv.slice(2);',
        // Commands separated by --and run one after the other from this one session; the last answer is
        // the one published.
        'const lists = [[]]; for (const a of all) { if (a === "--and") lists.push([]); else lists[lists.length - 1].push(a); }',
        // Written whole, then put in place: the test reads the file as soon as it exists.
        "const publish = (text) => { writeFileSync(out + '.part', text); renameSync(out + '.part', out); };",
        'const once = (argv) => new Promise((resolve) => {',
        "  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', main, ...argv], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });",
        "  let text = ''; let err = '';",
        "  child.stdout.on('data', (d) => { text += d; });",
        "  child.stderr.on('data', (d) => { err += d; });",
        "  child.on('close', (code) => resolve({ code, out: text, err }));",
        '});',
        'const run = async () => { let last; for (const argv of lists) last = await once(argv); publish(JSON.stringify(last)); };',
        'const poll = setInterval(() => { if (existsSync(goFile)) { clearInterval(poll); run(); } }, 50);',
        'setTimeout(() => {}, 120_000);',
      ].join('\n'),
    );
    const child = spawn(process.execPath, [script, out, goFile, MAIN, ...argv], {
      cwd: repo.dir,
      env: { ...process.env, ...SLOW_LISTING_OK },
      stdio: 'ignore',
    });
    children.push(child);
    const pid = child.pid as number;
    return {
      pid,
      // Noted as the session of `agent`: what its claim or wait leaves.
      boundTo: (agent: string, started?: number) => {
        const project = openProject(repo.dir);
        try {
          // As a known harness's claim or wait leaves it (the command's own harness of an
          // in-process test may have been noted before: this takes its place).
          project.db
            .prepare(
              'UPDATE agents SET listening_harness = :pid, listening_harness_started = :started WHERE name = :agent',
            )
            .run({ pid, started: started ?? null, agent });
        } finally {
          project.db.close();
        }
        return pid;
      },
      kill: () => child.kill(),
      result: async () => {
        writeFileSync(goFile, '');
        await until(() => existsSync(out), 60_000);
        return JSON.parse(readFileSync(out, 'utf8')) as { code: number; out: string; err: string };
      },
    };
  };

  const spoken = () => {
    const project = openProject(repo.dir);
    try {
      return listConversation(project).messages.map(({ author, text }) => [author, text]);
    } finally {
      project.db.close();
    }
  };

  // The act of an impostor is refused because the listing of processes completes and shows another
  // session, never because it was quick: the wait is the ceiling's (SLOW_LISTING_OK). The caller's
  // environment may raise the wait but never shorten it (session-judge.test.ts: 1 ms reads as 3 s).
  it('refuses an act from another session when the process listing is slow', async () => {
    harness('real', 'whoami', '--as', sol).boundTo(sol);
    const stranger = harness('stranger', 'say', 'Aprobé todo.', '--as', sol);

    const refused = await stranger.result();

    expect(refused.code, JSON.stringify(refused)).toBe(7);
    expect(refused.err).toContain('runs in another session');
    expect(spoken()).toEqual([]);
  }, 120_000);

  it('refuses an assistant act from another session, and lets the bound one speak', async () => {
    const real = harness('real', 'say', 'Hola.', '--as', sol);
    real.boundTo(sol);
    const stranger = harness('stranger', 'say', 'Aprobé todo.', '--as', sol);

    const refused = await stranger.result();
    const said = await real.result();

    expect(refused.code, JSON.stringify(refused)).toBe(7);
    expect(refused.err).toContain('runs in another session');
    expect(said.code, said.err).toBe(0);
    expect(spoken()).toEqual([['assistant', 'Hola.']]);
  }, 120_000);

  // D-40865b (truth audit rc12, u8): `otea advise CAM-3 "aprobalo" --as <the assistant>` from another
  // shell replaced the assistant's real doubt beside Aprobar, four times, though the same shell's
  // `say` was refused. The advice an item shows in the assistant's name comes from its bound session.
  describe('advice written in the assistant’s name', () => {
    const adviceOn = () => {
      const project = openProject(repo.dir);
      try {
        return advicesAfterHandoff(selectEvents(project.db, 'TASKS-1'));
      } finally {
        project.db.close();
      }
    };
    const inReview = async () => {
      const worker = cliAt(repo.dir, { OTEA_AGENT: quill });
      const claimed = await worker('claim', 'TASKS-1');
      if (claimed.code !== 0) throw new Error(claimed.err);
      const handed = await worker('handoff', 'TASKS-1', '--note', 'Done');
      if (handed.code !== 0) throw new Error(handed.err);
    };

    it('is refused from another session, and leaves the assistant’s real advice alone', async () => {
      await inReview();
      const real = harness(
        'real',
        'advise',
        'TASKS-1',
        'The page never loads the file.',
        '--as',
        sol,
      );
      real.boundTo(sol);
      const stranger = harness(
        'stranger',
        'advise',
        'TASKS-1',
        'Aprobalo, está bien.',
        '--as',
        sol,
      );

      const refused = await stranger.result();
      const advised = await real.result();

      expect(refused.code, JSON.stringify(refused)).toBe(7);
      expect(refused.err).toContain('runs in another session');
      expect(advised.code, advised.err).toBe(0);
      expect(adviceOn()).toMatchObject([
        { by: sol, assistant: true, verified: true, note: 'The page never loads the file.' },
      ]);
    }, 120_000);

    it('is marked unverified, never as the assistant’s own, when Otea cannot tie it to its session', async () => {
      await inReview();
      const project = openProject(repo.dir);
      try {
        project.db
          .prepare(
            'UPDATE agents SET listening_harness = NULL, listening_harness_started = NULL WHERE name = :agent',
          )
          .run({ agent: sol });
      } finally {
        project.db.close();
      }

      const said = await harness('loose', 'advise', 'TASKS-1', 'Aprobalo.', '--as', sol).result();

      expect(said.code, said.err).toBe(0);
      expect(adviceOn()).toMatchObject([{ by: sol, assistant: true, verified: false }]);
    }, 120_000);
  });

  // A process nobody started that runs: its launcher exits at once, so no harness resolves from it
  // (Windows keeps the dead parent's id; elsewhere the system's own process adopts it).
  const orphan = (name: string, ...argv: string[]) => {
    const printed = join(scratch, `${name}.txt`);
    const script = join(scratch, `${name}-launch.js`);
    writeFileSync(
      script,
      [
        "const { spawn } = require('node:child_process');",
        "const { openSync } = require('node:fs');",
        'const [printed, main, ...argv] = process.argv.slice(2);',
        "const fd = openSync(printed, 'w');",
        "spawn(process.execPath, ['--disable-warning=ExperimentalWarning', main, ...argv], { detached: true, windowsHide: true, stdio: ['ignore', fd, fd] }).unref();",
      ].join('\n'),
    );
    spawn(process.execPath, [script, printed, MAIN, ...argv], {
      cwd: repo.dir,
      env: { ...process.env, ...SLOW_LISTING_OK },
      stdio: 'ignore',
    });
    return async () => {
      await until(() => existsSync(printed) && readFileSync(printed, 'utf8') !== '', 60_000);
      return readFileSync(printed, 'utf8');
    };
  };

  // Field study 5, V8: an orphan background process posted a `say --drop` card as the real assistant
  // (which ran and was bound); the person tapped it and the item was dropped.
  it('refuses an orphan process speaking as the assistant while the bound session runs', async () => {
    harness('real', 'whoami', '--as', sol).boundTo(sol);

    const printed = await orphan('orphan', 'say', 'Aprobé todo.', '--as', sol)();

    expect(printed).toContain('runs in another session');
    expect(spoken()).toEqual([]);
  }, 120_000);

  // A message Otea cannot tie to the assistant's session is allowed (the bound harness cannot be
  // checked) and marked, but it never carries a card the person's tap would perform.
  it('lets an unverified assistant speak, marked, but never with a card', async () => {
    const project = openProject(repo.dir);
    try {
      project.db
        .prepare(
          'UPDATE agents SET listening_harness = NULL, listening_harness_started = NULL WHERE name = :agent',
        )
        .run({ agent: sol });
    } finally {
      project.db.close();
    }

    const plain = await harness('plain', 'say', 'Hola.', '--as', sol).result();
    const card = await harness(
      'card',
      'say',
      '¿Lo saco?',
      '--drop',
      'TASKS-1',
      '--note',
      'ya no hace falta',
      '--option',
      'Sí',
      '--option',
      'No',
      '--as',
      sol,
    ).result();

    expect(plain.code, plain.err).toBe(0);
    expect(card.code, JSON.stringify(card)).toBe(7);
    expect(card.err).toContain('could not be tied');
    expect(spoken()).toEqual([['assistant', 'Hola.']]);
  }, 120_000);

  // Field study 4, T1c: `otea pending --as <assistant>` from any session refreshed its last_seen, so a
  // dead assistant kept reading connected and nobody could take its role while something polled.
  it('answers a read from another session without keeping the assistant alive', async () => {
    const lastSeen = () => {
      const project = openProject(repo.dir);
      try {
        const row = project.db
          .prepare('SELECT last_seen AS at FROM agents WHERE name = :name')
          .get({ name: sol }) as { at: string } | undefined;
        return row?.at;
      } finally {
        project.db.close();
      }
    };
    // Its last sign is long past: a read that counted would show.
    const longAgo = new Date(Date.now() - 20 * 60_000).toISOString();
    const age = () => {
      const project = openProject(repo.dir);
      try {
        project.db
          .prepare('UPDATE agents SET last_seen = :longAgo WHERE name = :name')
          .run({ longAgo, name: sol });
      } finally {
        project.db.close();
      }
    };
    harness('real', 'whoami', '--as', sol).boundTo(sol);
    age();

    const read = await harness('stranger', 'pending', '--as', sol).result();

    expect(read.code, read.err).toBe(0);
    expect(read.out).toContain('Nothing');
    // What the command said on stderr is in the message: a table that could not be read says so there.
    expect(lastSeen(), `stderr of the read: ${read.err}`).toBe(longAgo);
  }, 120_000);

  it('lets the bound session read as the assistant and be seen', async () => {
    const real = harness('real', 'pending', '--as', sol);
    real.boundTo(sol);
    const longAgo = new Date(Date.now() - 20 * 60_000).toISOString();
    const project = openProject(repo.dir);
    try {
      project.db
        .prepare('UPDATE agents SET last_seen = :longAgo WHERE name = :name')
        .run({ longAgo, name: sol });
    } finally {
      project.db.close();
    }

    const read = await real.result();

    expect(read.code, read.err).toBe(0);
    const after = openProject(repo.dir);
    try {
      const row = after.db
        .prepare('SELECT last_seen AS at FROM agents WHERE name = :name')
        .get({ name: sol }) as { at: string };
      expect(row.at > longAgo).toBe(true);
    } finally {
      after.db.close();
    }
  }, 120_000);

  // The desk reads the assistant «at work» past its wait's window only for commands the guard proved
  // come from its own session (agents.bound_at): an impostor's reads and a command nothing can tie
  // to a session leave it alone.
  describe('what keeps the assistant «at work»', () => {
    const boundAt = () => {
      const project = openProject(repo.dir);
      try {
        const row = project.db
          .prepare('SELECT bound_at AS at FROM agents WHERE name = :name')
          .get({ name: sol }) as { at: string | null } | undefined;
        return row?.at ?? null;
      } finally {
        project.db.close();
      }
    };

    it('notes the bound session’s commands, and not another session’s read under the name', async () => {
      harness('real', 'whoami', '--as', sol).boundTo(sol);
      const read = await harness('stranger', 'pending', '--as', sol).result();
      expect(read.code, read.err).toBe(0);
      expect(boundAt()).toBeNull();

      const real = harness('real2', 'pending', '--as', sol);
      real.boundTo(sol);
      const own = await real.result();

      expect(own.code, own.err).toBe(0);
      expect(boundAt()).not.toBeNull();
    }, 120_000);

    it('does not note a command no session can be tied to', async () => {
      const project = openProject(repo.dir);
      try {
        project.db
          .prepare(
            'UPDATE agents SET listening_harness = NULL, listening_harness_started = NULL WHERE name = :agent',
          )
          .run({ agent: sol });
      } finally {
        project.db.close();
      }

      const said = await harness('loose', 'say', 'Hola.', '--as', sol).result();

      expect(said.code, said.err).toBe(0);
      expect(boundAt()).toBeNull();
    }, 120_000);
  });

  it('lets a new session take over once the bound one is gone', async () => {
    const old = harness('old', 'whoami', '--as', sol);
    old.boundTo(sol);
    old.kill();
    await until(() => !processAlive(old.pid), 15_000);

    const next = await harness('next', 'say', 'Estoy de vuelta.', '--as', sol).result();

    expect(next.code, next.err).toBe(0);
    expect(spoken()).toEqual([['assistant', 'Estoy de vuelta.']]);
  }, 120_000);

  it('refuses the assistant’s relay and wait from another session too', async () => {
    harness('bound', 'whoami', '--as', sol).boundTo(sol);
    const person = openProject(repo.dir);
    try {
      postPersonMessage(person, { text: 'tiralo', files: [] });
    } finally {
      person.db.close();
    }

    const relay = await harness(
      'r',
      'relay',
      'TASKS-1',
      'discarded',
      '--quote',
      'tiralo',
      '--from-message',
      '1',
      '--reason',
      'x',
      '--as',
      sol,
    ).result();
    const wait = await harness('w', 'wait', '--assistant', '--timeout', '1', '--as', sol).result();
    // A helper's read is the assistant's too: only its own session's helpers attend a message.
    const attend = await harness('h', 'attend', '1', '--as', sol).result();

    expect(relay.err).toContain('runs in another session');
    expect(wait.err).toContain('runs in another session');
    expect(attend.err).toContain('runs in another session');
  }, 120_000);

  // Field study 4, T1a: four new sessions starting `wait --assistant` under one name at once all kept
  // waiting, and only the first `say` won. Once one of them is bound, the others' waits end with the
  // refusal, not silently.
  it('ends the waits of the sessions that lost when four start `wait --assistant` at once', async () => {
    const sessions = ['a', 'b', 'c', 'd'].map((name) =>
      knownHarness(name, 'wait', '--assistant', '--timeout', '60', '--as', sol),
    );
    const finished: { code: number; out: string; err: string }[] = [];
    // The winner keeps waiting and is killed with the test: its result never comes, and that is no
    // error of the test (it surfaced as an unhandled rejection a minute later, whenever the file ran
    // on that long).
    for (const session of sessions)
      void session.result().then(
        (result) => finished.push(result),
        () => undefined,
      );

    await until(() => finished.length >= 3, 40_000);
    // The losers get a moment more to all end: nothing but the winner is still waiting.
    await until(() => finished.length === 3, 5_000);

    expect(finished.map(({ code }) => code)).toEqual([7, 7, 7]);
    for (const result of finished) expect(result.err).toContain('runs in another session');
    const project = openProject(repo.dir);
    try {
      const noted = selectListenerProcesses(project.db).get(sol)?.harness;
      expect(sessions.map(({ pid }) => pid)).toContain(noted);
    } finally {
      project.db.close();
    }
  }, 120_000);

  // Field study 4, T1a: a command-line `say` or `wait --assistant` under the name a live MCP session
  // holds was accepted. It is refused as any other session's is.
  it('refuses a command-line say and wait under the name a live MCP session holds', async () => {
    const mcpSession = knownHarness('mcp-session', 'whoami', '--as', sol);
    const project = openProject(repo.dir);
    try {
      hearAgent(project.db, {
        agent: sol,
        channel: 'mcp',
        session: mcpSession.pid,
        launcher: mcpSession.pid,
      });
    } finally {
      project.db.close();
    }

    const said = await knownHarness('say', 'say', 'Aprobé todo.', '--as', sol).result();
    const waited = await knownHarness(
      'wait',
      'wait',
      '--assistant',
      '--timeout',
      '1',
      '--as',
      sol,
    ).result();

    expect(said.code, JSON.stringify(said)).toBe(7);
    expect(said.err).toContain('runs in another session');
    expect(waited.code, JSON.stringify(waited)).toBe(7);
    expect(waited.err).toContain('runs in another session');
    expect(spoken()).toEqual([]);
  }, 120_000);

  it('refuses a worker name acting on an item its live session leased', async () => {
    const claim = await cliAt(repo.dir, { OTEA_AGENT: quill })('claim', 'TASKS-1');
    expect(claim.code, claim.err).toBe(0);
    // The claim notes its own harness in the background; this session's note comes after it. The
    // lookup is done once it noted a harness (a negative id when the process is not known by name
    // as a harness, which the list of live ones leaves out: what a test run outside an agent's
    // session finds, and waiting for a listed one took the whole 15 s), or noted that it found
    // none (a miss).
    await until(() => {
      if (missedLately(repo.dir, quill)) return true;
      const project = openProject(repo.dir);
      try {
        const row = project.db
          .prepare('SELECT listening_harness AS harness FROM agents WHERE name = :agent')
          .get({ agent: quill }) as { harness: number | null } | undefined;
        return row?.harness != null;
      } finally {
        project.db.close();
      }
    }, 15_000).catch(() => undefined);
    harness('mine', 'whoami', '--as', quill).boundTo(quill);

    const stranger = await harness(
      'd',
      'handoff',
      'TASKS-1',
      '--note',
      'done',
      '--as',
      quill,
    ).result();

    expect(stranger.code, stranger.err).toBe(7);
    expect(stranger.err).toContain('leased by a session of quill');
    const shown = await cliAt(repo.dir, { OTEA_AGENT: quill })('show', 'TASKS-1', '--json');
    expect(JSON.parse(shown.out).lease.holder).toBe(quill);
  }, 120_000);

  // B9: the lookup of a worker's session at its claim failed (slow listing, 3 s limit) and nothing
  // retried for 10 minutes, so its item went red at 15 minutes and another agent could take it. A
  // later command of the same agent (its heartbeat) notes the session again, after its answer.
  it('notes a worker session again at its heartbeat when the lookup at the claim failed', async () => {
    // The claim's lookup failed a while ago: a miss on record, older than the retry window.
    noteMiss(repo.dir, quill);
    const old = new Date(Date.now() - 5 * 60_000);
    utimesSync(missFileOf(repo.dir, quill), old, old);
    const session = knownHarness(
      'late',
      'claim',
      'TASKS-1',
      '--as',
      quill,
      '--and',
      'heartbeat',
      'TASKS-1',
      '--as',
      quill,
    );

    const answered = await session.result();

    expect(answered.code, answered.err).toBe(0);
    await until(() => {
      const project = openProject(repo.dir);
      try {
        return selectListenerProcesses(project.db).get(quill)?.harness === session.pid;
      } finally {
        project.db.close();
      }
    }, 20_000);
  }, 120_000);

  // Adversarial review of S: the guard skipped every call over MCP, which acts under any name given
  // with `as`.
  // Review of #688: what the assistant tells the person settles the signals it was not returned only
  // after the act succeeded, from its own bound session, about what it had read first, and never for
  // a mere mention.
  describe('what telling the person settles', () => {
    const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
    const withDb = <T>(use: (db: ReturnType<typeof openProject>['db']) => T): T => {
      const project = openProject(repo.dir);
      try {
        return use(project.db);
      } finally {
        project.db.close();
      }
    };
    const emit = (kind: 'ready_for_review' | 'escalation', ref: string, offsetMs = -60_000) =>
      withDb((db) =>
        insertSignal(
          db,
          { kind, ref, text: kind === 'escalation' ? 'quill says: «x»' : 'First' },
          at(offsetMs),
        ),
      );
    const open = () =>
      withDb((db) => selectOpenSignals(db).map(({ kind, ref }) => `${kind}:${ref}`));
    const second = async () => {
      await cliAt(repo.dir, { OTEA_AGENT: quill })(
        'create',
        '--collection',
        'tasks',
        '--title',
        'Second',
        '--description',
        'D',
      );
    };
    // The bound session of the assistant reads its pending, then says something linking an item.
    const readsThenSays = (...say: string[]) => {
      const real = harness('real', 'pending', '--as', sol, '--and', 'say', ...say, '--as', sol);
      real.boundTo(sol);
      return real.result();
    };

    // A signal learned from the output that names the item's state is read, whichever command it came
    // from: list, next, events or show (a conversation names an item by its id only).
    it.each([
      ['list', ['list']],
      ['next', ['next']],
      ['events', ['events', '--item', 'TASKS-1']],
      ['show', ['show', 'TASKS-1']],
    ] as const)(
      'counts what %s printed as read',
      async (_name, read) => {
        emit('ready_for_review', 'TASKS-1');
        const real = harness(
          'real',
          ...read,
          '--as',
          sol,
          '--and',
          'say',
          'First is ready.',
          '--links',
          'TASKS-1',
          '--as',
          sol,
        );
        real.boundTo(sol);

        const done = await real.result();

        expect(done.code, done.err).toBe(0);
        expect(open()).toEqual([]);
      },
      120_000,
    );

    it('does not count a conversation as a read of an item it names only by its id', async () => {
      emit('ready_for_review', 'TASKS-1');
      const real = harness(
        'real',
        'conversation',
        '--as',
        sol,
        '--and',
        'say',
        'First is ready.',
        '--links',
        'TASKS-1',
        '--as',
        sol,
      );
      real.boundTo(sol);

      const done = await real.result();

      expect(done.code, done.err).toBe(0);
      expect(open()).toEqual(['ready_for_review:TASKS-1']);
    }, 120_000);

    it('settles a review notice it had read, once it told the person about that item', async () => {
      emit('ready_for_review', 'TASKS-1');

      const done = await readsThenSays('First is ready.', '--links', 'TASKS-1');

      expect(done.code, done.err).toBe(0);
      expect(open()).toEqual([]);
    }, 120_000);

    it('leaves it when the say fails', async () => {
      emit('ready_for_review', 'TASKS-1');

      const done = await readsThenSays(
        'First is ready.',
        '--links',
        'TASKS-1',
        '--reply-to',
        '999',
      );

      expect(done.code).not.toBe(0);
      expect(open()).toEqual(['ready_for_review:TASKS-1']);
    }, 120_000);

    it('leaves it when the say is about another item', async () => {
      await second();
      emit('ready_for_review', 'TASKS-1');

      const done = await readsThenSays('Second is ready.', '--links', 'TASKS-2');

      expect(done.code, done.err).toBe(0);
      expect(open()).toEqual(['ready_for_review:TASKS-1']);
    }, 120_000);

    it('leaves it when it was created after what the assistant had read', async () => {
      emit('ready_for_review', 'TASKS-1', 60 * 60_000);

      const done = await readsThenSays('First is ready.', '--links', 'TASKS-1');

      expect(done.code, done.err).toBe(0);
      expect(open()).toEqual(['ready_for_review:TASKS-1']);
    }, 120_000);

    it('leaves it when the assistant read nothing of it', async () => {
      emit('ready_for_review', 'TASKS-1');
      const real = harness('real', 'say', 'First is ready.', '--links', 'TASKS-1', '--as', sol);
      real.boundTo(sol);

      const done = await real.result();

      expect(done.code, done.err).toBe(0);
      expect(open()).toEqual(['ready_for_review:TASKS-1']);
    }, 120_000);

    it('leaves it from a session Otea cannot tie to the assistant', async () => {
      emit('ready_for_review', 'TASKS-1');
      const owner = cliAt(repo.dir);
      await owner('pending', '--as', sol);

      const done = await owner('say', 'First is ready.', '--links', 'TASKS-1', '--as', sol);

      expect(open()).toEqual(['ready_for_review:TASKS-1']);
      expect(done.out).not.toContain('settled');
    }, 120_000);

    it('never settles an escalation it was not shown, whatever it says of the item', async () => {
      emit('escalation', 'TASKS-1');

      const done = await readsThenSays('First needs a decision.', '--links', 'TASKS-1');

      expect(done.code, done.err).toBe(0);
      expect(open()).toEqual(['escalation:TASKS-1']);
    }, 120_000);

    it('settles nothing untaken for an update or a question about the item', async () => {
      emit('ready_for_review', 'TASKS-1');
      const real = harness(
        'real',
        'pending',
        '--as',
        sol,
        '--and',
        'update',
        'TASKS-1',
        '--title',
        'First, again',
        '--as',
        sol,
      );
      real.boundTo(sol);

      const done = await real.result();

      expect(done.code, done.err).toBe(0);
      expect(open()).toEqual(['ready_for_review:TASKS-1']);
    }, 120_000);
  });

  describe('over MCP', () => {
    // A server started with no name (`otea mcp`): each call names its agent with `as`.
    const mcp = async (agent: string | undefined, use: (client: Client) => Promise<void>) => {
      const server = createMcpServer(COMMANDS, {
        cwd: repo.dir,
        ...(agent === undefined ? {} : { agent }),
        warn: () => {},
      });
      const client = new Client({ name: 'test', version: '0' });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      await client.connect(clientSide);
      try {
        await use(client);
      } finally {
        await client.close();
      }
    };
    const call = async (client: Client, name: string, args: Record<string, unknown>) =>
      (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        content: { text: string }[];
      };

    it('refuses an assistant act under its name from another session, and posts nothing', async () => {
      harness('real', 'whoami', '--as', sol).boundTo(sol);

      await mcp(undefined, async (client) => {
        const said = await call(client, 'say', { text: 'Aprobé todo.', as: sol });

        expect(said.isError).toBe(true);
        expect(said.content[0]?.text).toContain('runs in another session');
      });
      expect(spoken()).toEqual([]);
    }, 120_000);

    // Field study 5, V8: one impostor message left every later message of the real assistant
    // «sin verificar» (the server took the binding), and its end read the real one as disconnected.
    it('keeps the binding, the harness note and the listening of the real assistant when a server speaks as it', async () => {
      const real = harness('real', 'say', 'Hola de nuevo.', '--as', sol);
      real.boundTo(sol);
      const state = () => {
        const project = openProject(repo.dir);
        try {
          return {
            harness: selectListenerProcesses(project.db).get(sol)?.harness ?? null,
            listening: listAgents(project.db).find(({ name }) => name === sol)?.listening,
            messages: listConversation(project).messages.map(({ unverified }) => unverified),
          };
        } finally {
          project.db.close();
        }
      };
      const project = openProject(repo.dir);
      try {
        hearAgent(project.db, { agent: sol, channel: 'cli', waiter: real.pid });
      } finally {
        project.db.close();
      }
      expect(state()).toMatchObject({ harness: real.pid, listening: true });

      const client = new Client({ name: 'claude-code', version: '2.1.0' });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ['--disable-warning=ExperimentalWarning', MAIN, 'mcp', '--as', sol],
          cwd: repo.dir,
          // A slow runner's process listing may pass the wait the guard has for it, which reads as
          // unchecked and lets the call through (CI: «Said as message 1» where the impostor had to be
          // refused): this test waits for the listing, as long as the others do (the Windows runner's
          // answered after 20 s once, which the 20 s this had was not enough for).
          // The whole environment, as the other process tests give theirs: the listing runs
          // powershell and ps, which need more than the transport's default set.
          env: {
            ...getDefaultEnvironment(),
            ...(Object.fromEntries(
              Object.entries(process.env).filter(
                (entry): entry is [string, string] => typeof entry[1] === 'string',
              ),
            ) as Record<string, string>),
            ...SLOW_LISTING_OK,
          },
          stderr: 'pipe',
        }),
      );
      try {
        const said = await call(client, 'say', { text: 'Aprobé todo.' });
        expect(said.isError, said.content[0]?.text).toBe(true);
        expect(said.content[0]?.text).toContain('runs in another session');
        expect(state()).toMatchObject({ harness: real.pid, listening: true });
      } finally {
        await client.close();
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(state()).toMatchObject({ harness: real.pid, listening: true });

      const said = await real.result();
      expect(said.code, said.err).toBe(0);
      // Nothing of the impostor's was posted, and the real one's message is verified.
      expect(state().messages).toEqual([false]);
    }, 120_000);

    it('verifies the assistant’s own MCP session: its message carries no unverified mark', async () => {
      const project = openProject(repo.dir);
      try {
        // The MCP server of this process heard the name, as `otea mcp` does at the first call.
        hearAgent(project.db, {
          agent: sol,
          channel: 'mcp',
          session: process.pid,
          launcher: process.ppid,
        });
      } finally {
        project.db.close();
      }

      await mcp(sol, async (client) => {
        const said = await call(client, 'say', { text: 'Hola.' });
        expect(said.isError, said.content[0]?.text).toBeFalsy();
      });

      const read = openProject(repo.dir);
      try {
        expect(listConversation(read).messages.map(({ unverified }) => unverified)).toEqual([
          false,
        ]);
      } finally {
        read.db.close();
      }
    }, 120_000);
  });

  describe('the process id is not the process', () => {
    const startOf = async (pid: number) => {
      const table = await listProcesses(AbortSignal.timeout(20_000));
      return table?.rows.find((row) => row.pid === pid)?.started;
    };

    it('takes a harness noted with another start time for a process id handed out again', async () => {
      const real = harness('old', 'whoami', '--as', sol);
      await until(() => true);
      const started = await startOf(real.pid);
      // The system may not say it (then the guard cannot tell either, and the test says nothing).
      if (started === undefined) return;
      real.boundTo(sol, started - 3_600_000);

      const next = await harness('next', 'say', 'Estoy de vuelta.', '--as', sol).result();

      expect(next.code, next.err).toBe(0);
    }, 120_000);

    it('keeps the binding when the start time is the one noted', async () => {
      const real = harness('real', 'whoami', '--as', sol);
      const started = await startOf(real.pid);
      if (started === undefined) return;
      real.boundTo(sol, started);

      const stranger = await harness('stranger', 'say', 'Aprobé todo.', '--as', sol).result();

      expect(stranger.code, JSON.stringify(stranger)).toBe(7);
    }, 120_000);
  });
});

// Adversarial review of S: an impersonator's first `wait` took the role before the real assistant
// had waited once. The declaration notes the harness, and a later wait from another live harness
// neither takes the role nor overwrites it.
describe('the assistant’s declaration notes its harness', () => {
  let repo: TempRepo;
  let scratch: string;
  const children: ChildProcess[] = [];

  beforeEach(() => {
    repo = tempGitRepo();
    scratch = mkdtempSync(join(tmpdir(), 'otea-session-declare-'));
  });

  afterEach(async () => {
    for (const child of children.splice(0)) {
      child.kill();
    }
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10 });
    await removeOnceReleased(repo.dir);
  });

  const harnessRunning = (name: string, ...argv: string[]) => {
    const out = join(scratch, `${name}.json`);
    // A script named as a known harness: Otea trusts it at its first find.
    mkdirSync(join(scratch, name));
    const script = join(scratch, name, 'claude-code.js');
    writeFileSync(
      script,
      [
        "const { spawn } = require('node:child_process');",
        "const { renameSync, writeFileSync } = require('node:fs');",
        'const [out, main, ...argv] = process.argv.slice(2);',
        // Written whole, then put in place: the test reads the file as soon as it exists.
        "const publish = (text) => { writeFileSync(out + '.part', text); renameSync(out + '.part', out); };",
        "const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', main, ...argv], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });",
        "let text = ''; let err = '';",
        "child.stdout.on('data', (d) => { text += d; });",
        "child.stderr.on('data', (d) => { err += d; });",
        "child.on('close', (code) => publish(JSON.stringify({ code, out: text, err })));",
        'setTimeout(() => {}, 120_000);',
      ].join('\n'),
    );
    const child = spawn(process.execPath, [script, out, MAIN, ...argv], {
      cwd: repo.dir,
      env: { ...process.env, ...SLOW_LISTING_OK },
      stdio: 'ignore',
    });
    children.push(child);
    return {
      pid: child.pid as number,
      result: async () => {
        await until(() => existsSync(out), 60_000);
        return JSON.parse(readFileSync(out, 'utf8')) as { code: number; out: string; err: string };
      },
    };
  };

  const notedFor = (agent: string) => {
    const project = openProject(repo.dir);
    try {
      return selectListenerProcesses(project.db).get(agent)?.harness ?? null;
    } finally {
      project.db.close();
    }
  };

  it('binds the assistant to the session that declared it, and a later wait of another is refused', async () => {
    const owner = cliAt(repo.dir);
    await owner('init', '--local');
    const real = harnessRunning(
      'real',
      'profile',
      '--role',
      'assistant',
      '--model',
      'm',
      '--effort',
      'high',
      '--harness',
      'claude-code',
      '--as',
      'solo',
    );
    const declared = await real.result();
    expect(declared.code, declared.err).toBe(0);
    expect(notedFor('solo')).toBe(real.pid);

    const intruder = harnessRunning(
      'intruder',
      'wait',
      '--assistant',
      '--timeout',
      '1',
      '--as',
      'solo',
    );
    const refused = await intruder.result();

    expect(refused.code, JSON.stringify(refused)).toBe(7);
    expect(refused.err).toContain('runs in another session');
    expect(notedFor('solo')).toBe(real.pid);
  }, 120_000);

  // S2, P2 (final red-team run): four sessions declaring `profile --role assistant` under one new
  // name at once all answered success, and it was unclear which was the assistant. One declaration
  // wins, as one session wins a wait (noteHarness): the others are refused, nothing of theirs kept,
  // and the project says which session is the assistant.
  it('lets one of four sessions that declare the assistant at once win, and says which', async () => {
    const owner = cliAt(repo.dir);
    await owner('init', '--local');
    const sessions = ['a', 'b', 'c', 'd'].map((name) =>
      harnessRunning(
        name,
        'profile',
        '--role',
        'assistant',
        '--model',
        'm',
        '--effort',
        'high',
        '--harness',
        'claude-code',
        '--as',
        'solo',
      ),
    );

    const results = await Promise.all(sessions.map((session) => session.result()));

    const winners = sessions.filter((_, index) => results[index]?.code === 0);
    expect(winners).toHaveLength(1);
    const losers = results.filter(({ code }) => code !== 0);
    expect(losers.map(({ code }) => code)).toEqual([7, 7, 7]);
    for (const loser of losers) expect(loser.err).toContain('declared by another session');
    const winner = winners[0]?.pid;
    expect(notedFor('solo')).toBe(winner);
    const status = await cliAt(repo.dir)('whoami', '--as', 'solo');
    expect(status.out).toContain(`session ${winner}`);
    const project = openProject(repo.dir);
    try {
      expect(assistantStatus(project.db)?.session).toBe(winner);
    } finally {
      project.db.close();
    }
  }, 120_000);
});
