import { existsSync } from 'node:fs';
import { systemTurns } from '../app/turns-computer.ts';
import { run } from './run.ts';

// A process of the tests of otea run: the command as it is, on the real processes, with the
// computer's size and load given by the test so that no test depends on what else this one is doing.
// TURNS_TEST_STOP_WHEN: a file whose appearance stops it, as Ctrl+C does (Windows cannot send one).

const computer = { cores: 8, ramGb: 16 };

const stop = new AbortController();
const trigger = process.env.TURNS_TEST_STOP_WHEN;
if (trigger) {
  setInterval(() => {
    if (existsSync(trigger)) stop.abort();
  }, 50).unref();
}

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  stdout: process.stdout,
  stderr: process.stderr,
  signal: stop.signal,
  openUrl: async () => {},
  turns: {
    ...systemTurns(),
    computer: () => computer,
    load: async () => ({ cpuBusy: 0, ramFreeGb: computer.ramGb }),
    committable: async () => undefined,
  },
});
