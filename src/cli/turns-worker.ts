import { existsSync } from 'node:fs';
import { systemTurns } from '../app/turns-computer.ts';
import { run } from './run.ts';

// A process of the tests of otea run: the command as it is, on the real processes, with the
// computer's size and load given by the test so that no test depends on what else this one is doing.
// TURNS_TEST_STOP_WHEN: a file whose appearance stops it as Ctrl+C stops the real program (Windows
// cannot send one): the program's signal is aborted and the process hears SIGINT.
// TURNS_TEST_GRACE_MS: how long a command that was stopped has to end by itself.

const computer = { cores: 8, ramGb: 16 };

const stop = new AbortController();
const trigger = process.env.TURNS_TEST_STOP_WHEN;
if (trigger) {
  const look = setInterval(() => {
    if (!existsSync(trigger)) return;
    clearInterval(look);
    stop.abort();
    process.emit('SIGINT', 'SIGINT');
  }, 50);
  look.unref();
}
const grace = process.env.TURNS_TEST_GRACE_MS;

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
    ...(grace ? { graceMs: Number(grace) } : {}),
  },
});
