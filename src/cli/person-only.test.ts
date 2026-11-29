import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type Cli,
  cliAt,
  type Harness,
  oteaLine,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// Field study rc10, U8 (D-015902): `OTEA_AGENT=intruso otea open --no-open` printed a single-use
// link that signs a browser in AS THE PERSON. A sign-in (or a pairing code) is the person's act: no
// agent gets it from Otea, whatever it is called, and neither does a process that runs under an
// agent's harness without giving a name.
describe('a sign-in link is the person’s, never an agent’s', () => {
  let repo: TempRepo;
  let interrupt: AbortController;
  let person: Cli;
  const harnesses: Harness[] = [];

  beforeEach(async () => {
    repo = tempGitRepo();
    interrupt = new AbortController();
    person = cliAt(repo.dir, {}, interrupt.signal);
    await person('init', '--local');
    const served = await person('serve', '--port', '0', '--no-open');
    expect(served.out).toContain('Sign a browser in at ');
  }, 60_000);

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) harness.remove();
    interrupt.abort();
    await removeOnceReleased(repo.dir);
  });

  const LINK = /\/auth\?token=/;

  it('prints the person a link, as before', async () => {
    const { code, out } = await person('open', '--no-open');

    expect(code).toBe(0);
    expect(out).toMatch(LINK);
  });

  it.each([
    ['--as', (otea: Cli, args: string[]) => otea(...args, '--as', 'intruso')],
    [
      'OTEA_AGENT',
      (_otea: Cli, args: string[]) => cliAt(repo.dir, { OTEA_AGENT: 'intruso' })(...args),
    ],
  ])('refuses a name given with %s the link of open, serve and serve start', async (_how, as) => {
    for (const args of [
      ['open', '--no-open'],
      ['open'],
      ['serve', '--no-open'],
      ['serve', 'start', '--no-open'],
    ]) {
      const { code, out, err } = await as(person, args);

      expect({ args, code }).toEqual({ args, code: 7 });
      expect(err).toContain("the person's");
      expect(out + err).not.toMatch(LINK);
    }
  });

  // The attack as the study ran it: a process of an agent's session, with no name given at all.
  it('refuses a command that runs under an agent’s harness, whatever it says it is', async () => {
    const harness = startHarness(repo.dir, [
      oteaLine('open', '--no-open'),
      oteaLine('serve', 'start', '--no-open'),
    ]);
    harnesses.push(harness);

    await until(() => harness.result(1) !== undefined, 90_000);

    const [open, serveStart] = [harness.result(0), harness.result(1)];
    expect(open?.code).toBe(7);
    expect(open?.err).toContain("the person's");
    expect(serveStart?.code).toBe(7);
  }, 120_000);
});
