// otea as the person's terminal runs it, for the tests that start it as a process and are not about
// who runs it (a command killed half way, a server that outlives its starter): the processes above
// it are given (testing-table.ts), so they pass when an agent runs the suite too. It is in test/,
// which neither the package nor the desktop app carries.
import '../src/cli/started-by.ts';
import '../src/cli/quiet-warnings.ts';
import { run } from '../src/cli/run.ts';
import { assertOwnHome } from './own-home.ts';
import { personsTerminal } from './testing-table.ts';

assertOwnHome();
const interrupt = new AbortController();
process.once('SIGINT', () => interrupt.abort());

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  stdout: process.stdout,
  stderr: process.stderr,
  signal: interrupt.signal,
  openUrl: async () => {},
  listing: personsTerminal,
});
