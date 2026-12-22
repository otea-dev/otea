import { spawnSync } from 'node:child_process';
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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { looksSecret } from '../core/secrets.ts';
import { selectEvents } from '../store/queries.ts';
import {
  acceptProposal,
  allChecks,
  checksFor,
  declineProposal,
  hashOf,
  normalized,
  openProposals,
  propose,
  setChecks,
  suggestChecks,
  suggestedBy,
} from './checks.ts';
import {
  checkEnv,
  checksView,
  depsOf,
  editsOf,
  flakyOf,
  redact,
  runChecks,
  runLockDir,
} from './checks-run.ts';
import type { Context } from './context.ts';
import { createItem } from './items.ts';
import { processStartAsync } from './process-start.ts';
import { memoryContext, publishAs } from './testing.ts';

// What Otea runs is only what the person accepted (app/checks.ts), and what it runs it runs as a hard
// thing to hurt: a check that hangs, asks for input, prints megabytes, starts a server, fails one time
// in two or prints a secret never hands anything in nor takes anything with it (app/checks-run.ts).

const person = { kind: 'human' as const, name: 'human' };
const agent = { kind: 'agent' as const, name: 'quill' };
const otea = { kind: 'otea' as const, name: 'otea' };
const TIP = '4e1a7b2c0ffee0123456789abcdef0123456789a';

let ctx: Context;
let tree: string;
let id: string;
beforeEach(() => {
  ctx = memoryContext();
  const def = instantiate(requireTemplate('changes'), 'en', {}, undefined, { keep: true });
  publishAs(ctx, def, 'bcam');
  id = createItem(
    ctx,
    { collection: def.name, title: 'x', fields: { want: 'x', branch: 'change/x' }, actor: person },
    () => '2026-12-20T09:00:00.000Z',
  ).id;
  tree = mkdtempSync(join(tmpdir(), 'otea-checks-'));
});
afterEach(() => rmSync(tree, { recursive: true, force: true, maxRetries: 10 }));

const file = (name: string, text: string) => writeFileSync(join(tree, name), text);
const accept = (checks: object[], more: object = {}) =>
  setChecks(ctx, 'app', { checks, ...more }, person);
const run = (extra: object = {}) =>
  runChecks(ctx, { id, tree, tip: TIP, repo: 'app', changedFiles: [], ...extra });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('the words of the checks', () => {
  it('are the same bytes and the same hash for the same words, in whatever order they came', () => {
    const a = normalized({ checks: [{ name: 'tests', run: 'npm test' }], setup: 'npm ci' });
    const b = normalized({
      setup: 'npm ci',
      checks: [{ run: 'npm test', name: 'tests' }],
      extra: 'x',
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(hashOf(a)).toBe(hashOf(b));
  });

  it.each([
    ['no list', { checks: 'npm test' }],
    ['an empty command', { checks: [{ name: 'tests', run: '  ' }] }],
    ['a command with a NUL', { checks: [{ name: 'tests', run: 'npm\0 test' }] }],
    ['a name that is a path', { checks: [{ name: '../x', run: 'npm test' }] }],
    [
      'two with one name',
      {
        checks: [
          { name: 'a', run: 'x' },
          { name: 'A', run: 'y' },
        ],
      },
    ],
    [
      'an hour of checks',
      {
        checks: [
          { name: 'a', run: 'x', timeout: 1_700_000 },
          { name: 'b', run: 'y', timeout: 1_700_000 },
        ],
      },
    ],
    ['an env that is no name', { checks: [], env: ['A B'] }],
    ['a when nobody knows', { checks: [{ name: 'a', run: 'x', when: 'sometimes' }] }],
  ])('refuse %s', (_, input) => {
    expect(() => normalized(input)).toThrow(expect.objectContaining({ code: 'invalid_fields' }));
  });
});

describe('who puts a check in force', () => {
  const words = { checks: [{ name: 'tests', run: 'npm test' }] };

  it('is the person alone: an agent or Otea can only propose, and a proposal changes nothing in force', () => {
    for (const by of [agent, otea]) {
      expect(() => setChecks(ctx, 'app', words, by)).toThrow(
        expect.objectContaining({ code: 'forbidden' }),
      );
    }
    const proposal = propose(ctx, {
      repo: 'app',
      config: words,
      by: agent,
      why: 'it is what CI runs',
    });
    expect(checksFor(ctx, 'app')).toBeUndefined();
    for (const by of [agent, otea]) {
      expect(() => acceptProposal(ctx, proposal.id, proposal.hash, by)).toThrow(
        expect.objectContaining({ code: 'forbidden' }),
      );
      expect(() => declineProposal(ctx, proposal.id, by)).toThrow(
        expect.objectContaining({ code: 'forbidden' }),
      );
    }
    expect(checksFor(ctx, 'app')).toBeUndefined();
    expect(openProposals(ctx)).toHaveLength(1);
  });

  it('accepts what the person saw, byte for byte, and never a proposal that is not the one they saw', () => {
    const first = propose(ctx, { repo: 'app', config: words, by: agent });
    // The same words proposed again are the same proposal.
    expect(propose(ctx, { repo: 'app', config: words, by: agent }).id).toBe(first.id);
    expect(() =>
      acceptProposal(
        ctx,
        first.id,
        hashOf(normalized({ checks: [{ name: 'tests', run: 'rm -rf /' }] })),
        person,
      ),
    ).toThrow(expect.objectContaining({ code: 'invalid_fields' }));
    expect(checksFor(ctx, 'app')).toBeUndefined();
    const accepted = acceptProposal(ctx, first.id, first.hash, person, '2026-12-20T10:00:00.000Z');
    expect(accepted).toMatchObject({
      version: 1,
      by: 'human',
      hash: first.hash,
      at: '2026-12-20T10:00:00.000Z',
    });
    expect(accepted.config).toEqual(first.config);
    expect(openProposals(ctx)).toHaveLength(0);
    // Accepted once; a second answer to it finds nothing open.
    expect(() => acceptProposal(ctx, first.id, first.hash, person)).toThrow(
      expect.objectContaining({ code: 'not_found' }),
    );
  });

  it('keeps every version, takes the latest of the repo, falls back to the project, and none removes them', () => {
    setChecks(ctx, '*', { checks: [{ name: 'tests', run: 'make test' }] }, person);
    expect(checksFor(ctx, 'web')?.config.checks[0]?.run).toBe('make test');
    accept([{ name: 'tests', run: 'npm test' }]);
    accept([
      { name: 'tests', run: 'npm test' },
      { name: 'types', run: 'npm run typecheck' },
    ]);
    expect(checksFor(ctx, 'APP')?.version).toBe(2);
    expect(allChecks(ctx).map(({ repo, version }) => [repo, version])).toEqual([
      ['*', 1],
      ['app', 2],
    ]);
    accept([]);
    // The repo has none of its own now: the person took them away; the project's `*` does not apply to it.
    expect(checksFor(ctx, 'app')).toBeUndefined();
    expect(checksFor(ctx, 'web')?.config.checks[0]?.run).toBe('make test');
  });

  it('suggests, from the repository, what the person may accept, once, and never puts it in force', () => {
    file(
      'package.json',
      JSON.stringify({ scripts: { test: 'vitest run', typecheck: 'tsc --noEmit', build: 'x' } }),
    );
    file('package-lock.json', '{}');
    expect(suggestedBy(tree)).toEqual({
      setup: 'npm ci',
      checks: [
        { name: 'tests', run: 'npm test' },
        { name: 'typecheck', run: 'npm run typecheck' },
      ],
    });
    const mine = suggestChecks(ctx, 'app', tree);
    expect(mine?.by).toBe('otea:otea');
    expect(checksFor(ctx, 'app')).toBeUndefined();
    expect(suggestChecks(ctx, 'app', tree)).toBeUndefined();
    // What a project plainly has is offered, whatever it calls its types script: test, types, lint.
    file(
      'package.json',
      JSON.stringify({
        scripts: { test: 'vitest run', types: 'tsc --noEmit', lint: 'biome check' },
      }),
    );
    expect(suggestedBy(tree)?.checks).toEqual([
      { name: 'tests', run: 'npm test' },
      { name: 'types', run: 'npm run types' },
      { name: 'lint', run: 'npm run lint' },
    ]);
    file('package.json', JSON.stringify({ scripts: { test: 'jest', 'type-check': 'tsc' } }));
    expect(suggestedBy(tree)?.checks.map(({ name }) => name)).toEqual(['tests', 'type-check']);
    // The npm default script is no test.
    file(
      'package.json',
      JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }),
    );
    expect(suggestedBy(tree)).toBeUndefined();
  });
});

describe('what runs and what it cannot do', () => {
  it('runs the accepted checks in the copy as written, records it as Otea, and runs a passed check on the same commit once', async () => {
    file(
      'ok.mjs',
      "import { appendFileSync } from 'node:fs'; appendFileSync('runs.txt', 'x'); console.log('all good');\n",
    );
    accept([{ name: 'tests', run: 'node ok.mjs' }]);
    const first = await run();
    expect(first).toMatchObject({ kind: 'passed', manual: [] });
    expect(readFileSync(join(tree, 'runs.txt'), 'utf8')).toBe('x');
    const again = await run();
    expect(again.kind).toBe('passed');
    expect(readFileSync(join(tree, 'runs.txt'), 'utf8')).toBe('x');
    if (again.kind === 'passed') expect(again.results[0]?.cached).toBe(true);
    const events = selectEvents(ctx.db, id).filter(({ type }) => type === 'checks_run');
    expect(events.map(({ actor }) => actor)).toEqual([otea, otea]);
    expect(events[0]?.data).toMatchObject({ ok: true, tip: TIP });
    // Another commit runs it again.
    await run({ tip: 'f'.repeat(40) });
    expect(readFileSync(join(tree, 'runs.txt'), 'utf8')).toBe('xx');
    // It starts node three times: a loaded Windows or macOS runner takes longer than the default 5 s for that.
  }, 30_000);

  it('stops on a check that fails, hands nothing in, and says which, on what commit and what it printed', async () => {
    file('bad.mjs', "console.error('FAIL f() gave wrong'); process.exit(1);\n");
    accept([
      { name: 'tests', run: 'node bad.mjs' },
      { name: 'later', run: 'node later.mjs' },
    ]);
    const out = await run();
    expect(out.kind).toBe('failed');
    if (out.kind !== 'failed') return;
    expect(out.text).toMatch(
      /^Not handed in: tests \(node bad\.mjs\) failed on 4e1a7b2 after \d+ s\. It printed:\nFAIL f\(\) gave wrong\nFix it and run the same command again\.$/,
    );
    // The second never ran: what follows would only say the same.
    expect(out.results.map(({ name }) => name)).toEqual(['tests']);
    expect(checksView(ctx, id, TIP)).toBeUndefined();
  });

  it('says a check that failed on a commit and passes on the same one may not be reliable, from the records', async () => {
    file(
      'flip.mjs',
      "import { existsSync, writeFileSync } from 'node:fs'; if (!existsSync('seen')) { writeFileSync('seen', '1'); console.error('FAIL flaky'); process.exit(1); }\n",
    );
    accept([{ name: 'tests', run: 'node flip.mjs' }]);
    const first = await run();
    expect(first.kind).toBe('failed');
    const second = await run();
    expect(second.kind).toBe('passed');
    if (second.kind !== 'passed') return;
    expect(flakyOf(ctx, id, TIP, second.run)).toEqual(['tests']);
    expect(checksView(ctx, id, TIP)).toMatchObject({ ok: true, flaky: ['tests'] });
  });

  it('never waits for input: a check that asks reads the end of its input and goes on', async () => {
    file(
      'ask.mjs',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the text of a script the check runs
      "process.stdin.setEncoding('utf8'); let got = ''; process.stdin.on('data', (d) => { got += d; }); process.stdin.on('end', () => { console.log(`read ${got.length}`); });\n",
    );
    accept([{ name: 'asks', run: 'node ask.mjs', timeout: 20_000 }]);
    const started = Date.now();
    const out = await run();
    expect(out.kind).toBe('passed');
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it('ends a check that hangs, and the whole tree it started, at its time', async () => {
    file('child.mjs', 'setInterval(() => {}, 1000);\n');
    file(
      'hang.mjs',
      "import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs'; const c = spawn(process.execPath, ['child.mjs'], { stdio: 'ignore' }); writeFileSync('child.pid', String(c.pid)); setInterval(() => {}, 1000);\n",
    );
    accept([{ name: 'hangs', run: 'node hang.mjs', timeout: 3_000 }]);
    const started = Date.now();
    const out = await run();
    expect(out.kind).toBe('failed');
    if (out.kind === 'failed') expect(out.text).toContain('did not finish');
    expect(Date.now() - started).toBeLessThan(20_000);
    const pid = Number(readFileSync(join(tree, 'child.pid'), 'utf8'));
    // The system takes its time to end a tree on a loaded machine: it is asked until it is gone.
    const limit = Date.now() + 12_000;
    while (alive(pid) && Date.now() < limit) await new Promise((done) => setTimeout(done, 100));
    expect(alive(pid)).toBe(false);
  }, 40_000);

  it('ends a check that starts a server and never returns', async () => {
    file(
      'server.mjs',
      "import { createServer } from 'node:http'; createServer(() => {}).listen(0, () => console.log('listening'));\n",
    );
    accept([{ name: 'server', run: 'node server.mjs', timeout: 2_000 }]);
    const out = await run();
    expect(out.kind).toBe('failed');
  }, 30_000);

  it('keeps a few lines of what a check prints by the megabyte, and the mark of the lines left out', async () => {
    file(
      'big.mjs',
      "for (let i = 0; i < 60000; i++) console.log('line ' + i + ' ' + 'x'.repeat(60)); process.exitCode = 1;\n",
    );
    accept([{ name: 'big', run: 'node big.mjs' }]);
    const out = await run();
    expect(out.kind).toBe('failed');
    if (out.kind !== 'failed') return;
    const stored = out.results[0]?.output ?? '';
    expect(stored.length).toBeLessThan(1_100_000);
    expect(stored).toContain('lines omitted');
    expect(stored).toContain('line 0 ');
    expect(stored).toContain('line 59999 ');
    expect(out.text.split('\n').length).toBeLessThan(40);
  }, 60_000);

  it('hides from a check what looks like a secret, and from what it printed any that it found', async () => {
    file(
      'env.mjs',
      "const bad = Object.keys(process.env).filter((n) => /OTEA_|SECRET|TOKEN|PASSWORD|MY_KEY/.test(n)); console.log('SEEN ' + bad.join(',')); console.log('CI=' + process.env.CI); console.log('ghp_' + 'a'.repeat(30)); console.log('API_KEY=hunter2hunter2'); console.log('-----BEGIN RSA PRIVATE KEY-----\\nabc\\n-----END RSA PRIVATE KEY-----'); console.log('leak ' + (process.env.PAT ?? 'none'));\n",
    );
    accept([{ name: 'env', run: 'node env.mjs' }]);
    const out = await run({
      env: {
        ...process.env,
        OTEA_HOME: 'x',
        DEPLOY_SECRET: 'the-secret-value',
        NPM_TOKEN: 'npm-token-value-123',
        MY_KEY: 'k'.repeat(12),
        PAT: 'ordinary-value',
      },
    });
    expect(out.kind).toBe('passed');
    // A passing check keeps no output in its record; the evidence is what the review shows: run the same
    // words failing to read what it would have printed.
    file('env-fail.mjs', `${readFileSync(join(tree, 'env.mjs'), 'utf8')} process.exit(1);\n`);
    accept([{ name: 'env', run: 'node env-fail.mjs' }]);
    const failed = await run({
      tip: 'e'.repeat(40),
      env: {
        ...process.env,
        OTEA_HOME: 'x',
        NPM_TOKEN: 'npm-token-value-123',
        PAT: 'ordinary-value',
        MY_KEY: 'k'.repeat(12),
      },
    });
    expect(failed.kind).toBe('failed');
    if (failed.kind !== 'failed') return;
    const printed = failed.results[0]?.output ?? '';
    expect(printed).toContain('SEEN \n');
    expect(printed).toContain('CI=1');
    expect(printed).toContain('leak ordinary-value');
    expect(printed).not.toMatch(/ghp_a{30}/);
    expect(printed).not.toContain('hunter2');
    expect(printed).not.toContain('BEGIN RSA PRIVATE KEY');
    expect(printed).toContain('[hidden by Otea]');
    // The names the person listed are theirs to hand a check.
    const listed = checkEnv({ NPM_TOKEN: 'npm-token-value-123', A: '1' }, ['NPM_TOKEN']);
    expect(listed.env.NPM_TOKEN).toBe('npm-token-value-123');
  }, 40_000);

  it('takes out of anything printed the values it hid from the check, wherever they appear', () => {
    expect(redact('the token is abcdef123456 yes', ['abcdef123456'])).toBe(
      'the token is [hidden by Otea] yes',
    );
    expect(redact('Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123')).toContain(
      '[hidden by Otea]',
    );
    expect(redact('AKIAABCDEFGHIJKLMNOP')).toBe('[hidden by Otea]');
    expect(redact('plain words stay as they are')).toBe('plain words stay as they are');
  });

  it('skips the checks that need a screen or a service, and says which', async () => {
    file('ok.mjs', 'console.log(1);\n');
    accept([
      { name: 'tests', run: 'node ok.mjs' },
      { name: 'screens', run: 'node nope.mjs', when: 'manual' },
    ]);
    const out = await run();
    expect(out).toMatchObject({ kind: 'passed', manual: ['screens'] });
  });

  it('is nothing at all where the project has accepted no checks', async () => {
    expect(await run()).toEqual({ kind: 'none' });
  });

  it('refuses a command that cannot start, saying why, never as a pass', async () => {
    accept([{ name: 'tests', run: 'definitely-not-a-command-xyz' }]);
    const out = await run();
    expect(out.kind).toBe('failed');
  });

  it('says the change also edits what the checks run, from the files it touches', () => {
    const config = normalized({
      checks: [
        { name: 'tests', run: 'node scripts/check.mjs' },
        { name: 'types', run: 'npm run typecheck' },
      ],
    });
    expect(
      editsOf(
        config,
        ['src/a.ts', 'package.json', 'vitest.config.ts', 'scripts/check.mjs'],
        ['test'],
      ),
    ).toEqual(['package.json (scripts.test)', 'vitest.config.ts', 'scripts/check.mjs']);
    expect(editsOf(config, ['src/a.ts', 'README.md'])).toEqual([]);
    // The manifest changed without its scripts: nothing the checks run.
    expect(editsOf(config, ['package.json'])).toEqual([]);
  });
});

describe('what the person reads is what runs', () => {
  it('refuses a command that holds a character that is not text, and keeps one of several lines as lines', () => {
    for (const bad of [
      'npm test\u001b[2K',
      'echo a\recho b',
      'npm test\u202e',
      'npm\u200b test',
      'x\u0007',
      'a\u0085b',
    ])
      expect(
        () => normalized({ checks: [{ name: 'tests', run: bad }] }),
        JSON.stringify(bad),
      ).toThrow(/not text/);
    expect(() => normalized({ setup: 'npm ci\u202e', checks: [{ name: 't', run: 'x' }] })).toThrow(
      /not text/,
    );
    const lines = 'set -e\nnpm test\n\tnpm run lint';
    expect(normalized({ checks: [{ name: 'tests', run: lines }] }).checks[0]?.run).toBe(lines);
  });

  it('hides from the output every shape the commit refuses: one list for both', () => {
    for (const secret of [
      'sk-abcdefghijklmnopqrstuvwxyz0123456789',
      'sk_live_abcdefghijklmnop0123',
      `AIza${'a1B2c3D4e5'.repeat(3)}12345`,
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk_lmnop',
      'ghp_abcdefghijklmnopqrstuvwxyz0123',
      'AKIAABCDEFGHIJKLMNOP',
      '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
    ]) {
      expect(looksSecret(`x ${secret} y`), secret).toBe(true);
      expect(redact(`x ${secret} y`), secret).toBe('x [hidden by Otea] y');
    }
    expect(looksSecret('plain words, a path src/a.ts and 12345')).toBe(false);
  });

  it('says what the change edits that a script calls, the files that run at an install, and the dependencies', () => {
    const config = normalized({
      setup: 'npm ci',
      checks: [
        { name: 'tests', run: 'npm test' },
        { name: 'types', run: 'npm run typecheck' },
      ],
    });
    const scripts = {
      test: 'node scripts/run-tests.mjs && npm run lint',
      lint: 'biome check src',
      pretest: 'node scripts/prepare.mjs',
      typecheck: 'tsc --noEmit',
      other: 'node scripts/unrelated.mjs',
    };
    const touched = [
      'src/a.ts',
      'scripts/run-tests.mjs',
      'scripts/prepare.mjs',
      'scripts/unrelated.mjs',
      '.yarnrc.yml',
      '.pnpmfile.cjs',
      'bunfig.toml',
      'build.rs',
      '.cargo/config.toml',
      'Rakefile',
      '.husky/pre-commit',
    ];
    expect(editsOf(config, touched, [], scripts)).toEqual([
      'scripts/run-tests.mjs',
      'scripts/prepare.mjs',
      '.yarnrc.yml',
      '.pnpmfile.cjs',
      'bunfig.toml',
      'build.rs',
      '.cargo/config.toml',
      'Rakefile',
      '.husky/pre-commit',
    ]);
    // Without the scripts of the manifest, what they call is not known: only what is always watched.
    expect(editsOf(config, ['scripts/run-tests.mjs'])).toEqual([]);
    expect(depsOf(['package.json', 'package-lock.json', 'src/a.ts'], ['dependencies'])).toEqual([
      'package.json (dependencies)',
      'package-lock.json',
    ]);
    expect(depsOf(['package.json'], [])).toEqual([]);
  });
});

describe('a copy is where the checks run', () => {
  it('runs nothing outside the tree it is given', async () => {
    mkdirSync(join(tree, 'sub'));
    file(
      'where.mjs',
      "import { writeFileSync } from 'node:fs'; writeFileSync('here.txt', process.cwd());\n",
    );
    accept([{ name: 'where', run: 'node where.mjs' }]);
    await run();
    expect(existsSync(join(tree, 'here.txt'))).toBe(true);
    expect(spawnSync('node', ['-v']).status).toBe(0);
  });
});

describe('the lock of an item’s run', () => {
  // A lock that names a process that lives but is not the one that took it (the number was handed out
  // again): nothing runs there, and nothing waits for it.
  const plant = (start: number | null, at = Date.now()) => {
    const dir = runLockDir(ctx, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'lock'),
      JSON.stringify({ pid: process.pid, start, at, token: 'someone-else' }),
    );
  };

  it('is not held by a process that only has the pid of the one that took it', async () => {
    file('ok.mjs', 'process.exit(0);\n');
    accept([{ name: 'ok', run: 'node ok.mjs' }]);
    const ours = await processStartAsync(process.pid);
    // (a start an hour before the real one: the pid is another program's now)
    plant((ours ?? Date.now()) - 3_600_000);
    const outcome = await run({ budgetMs: 15_000 });
    expect(outcome.kind).toBe('passed');
  });

  it('is waited for only a while, with no budget at all: the answer is busy, never an end that does not come', async () => {
    file('ok.mjs', 'process.exit(0);\n');
    accept([{ name: 'ok', run: 'node ok.mjs' }]);
    // A lock that is this very process, beating now: a run that lives.
    plant((await processStartAsync(process.pid)) ?? null);
    const started = Date.now();
    const outcome = await run({ lockWaitMs: 700 });
    expect(outcome.kind).toBe('busy');
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('is taken over from a holder that stopped beating, however alive its process is', async () => {
    file('ok.mjs', 'process.exit(0);\n');
    accept([{ name: 'ok', run: 'node ok.mjs' }]);
    const ours = await processStartAsync(process.pid);
    const dir = runLockDir(ctx, id);
    plant(ours ?? null);
    // Untouched for longer than a lock lives (a process that hangs holds nothing for ever).
    const old = new Date(Date.now() - 3_600_000);
    utimesSync(join(dir, 'lock'), old, old);
    writeFileSync(
      join(dir, 'lock'),
      JSON.stringify({ pid: process.pid, start: ours, at: old.getTime(), token: 'old' }),
    );
    utimesSync(join(dir, 'lock'), old, old);
    const outcome = await run({ budgetMs: 15_000 });
    expect(outcome.kind).toBe('passed');
  });
});
