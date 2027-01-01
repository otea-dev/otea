// Stands where Otea looks for `claude`: runs the real Claude Code with the bench's flags and keeps
// every line of the protocol in HARD_LOG (copied from scripts/measure/hard-042).
//   HARD_CLAUDE  the real program     HARD_LOG  where the lines go
//   HARD_FAKE    a script that stands for the program (the bench's proof): run with node, no model
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { FLAGS } from './flags.mjs';

const program = process.env.HARD_CLAUDE;
const given = process.argv.slice(2);
const asksVersion = given.includes('--version');
const args = asksVersion ? given : [...given, ...FLAGS];
const fake = process.env.HARD_FAKE;
const [command, ...first] = fake ? [process.execPath, fake] : [program];
const child = spawn(command, [...first, ...args], {
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true,
});

const log = asksVersion ? undefined : process.env.HARD_LOG;
const note = (entry) =>
  log &&
  appendFileSync(
    log,
    `${JSON.stringify({ at: (globalThis.hardRealNow ?? Date.now)(), ...entry })}\n`,
  );
const keeper = (dir) => {
  const text = new StringDecoder('utf8');
  let rest = '';
  return (data) => {
    const parts = `${rest}${text.write(data)}`.split('\n');
    rest = parts.pop() ?? '';
    for (const part of parts) {
      try {
        note({ dir, line: JSON.parse(part) });
      } catch {
        // Not a line of the protocol.
      }
    }
  };
};

note({ dir: 'args', args, pid: child.pid, shim: process.pid });
// The proof of the arm: the instructions Otea gave this session, and the PATH's first `otea` folder.
const at = args.indexOf('--append-system-prompt-file');
if (at >= 0) {
  const rules = readFileSync(args[at + 1], 'utf8');
  note({
    dir: 'rules',
    severalSearches: rules.includes('otea search "<direct>"'),
    sha: createHash('sha256').update(rules).digest('hex').slice(0, 16),
    path: (process.env.PATH ?? process.env.Path ?? '').split(';').slice(0, 3),
  });
}
const sent = keeper('in');
const got = keeper('out');
process.stdin.on('data', (data) => {
  sent(data);
  child.stdin.write(data);
});
process.stdin.on('end', () => child.stdin.end());
child.stdin.on('error', () => {});
child.stdout.on('data', (data) => {
  got(data);
  process.stdout.write(data);
});
child.stderr.on('data', (data) => process.stderr.write(data));
child.on('close', (code) => {
  note({ dir: 'closed', pid: child.pid, code });
  process.exit(code ?? 1);
});
