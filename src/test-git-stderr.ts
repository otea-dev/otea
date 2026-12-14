import { createRequire, syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';

// A git call a test makes with its stderr thrown away (`stdio: 'ignore'`) that fails says only
// «Command failed: git init --quiet»: CI failed that way in a Windows run, and nobody could tell why.
// Every git call of a test through execFileSync keeps its stderr, so its error message carries what
// git said. Nothing else changes: the exit status, the output and what is thrown stay as they were.
const childProcess = createRequire(import.meta.url)(
  'node:child_process',
) as typeof import('node:child_process');

type Options = { stdio?: unknown } & Record<string, unknown>;

const isOptions = (value: unknown): value is Options =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The stdio with its stderr piped where it was thrown away; the same one otherwise.
function keepingStderr(stdio: unknown): unknown {
  if (stdio === 'ignore') return ['ignore', 'ignore', 'pipe'];
  if (Array.isArray(stdio) && stdio[2] === 'ignore') return [stdio[0], stdio[1], 'pipe'];
  return stdio;
}

const original = childProcess.execFileSync;

function keepingGitStderr(this: unknown, ...args: unknown[]) {
  const [file] = args;
  if (typeof file === 'string' && basename(file).replace(/\.exe$/i, '') === 'git') {
    const at = args.findIndex((arg, index) => index > 0 && isOptions(arg));
    if (at > 0) {
      const options = args[at] as Options;
      if ('stdio' in options) args[at] = { ...options, stdio: keepingStderr(options.stdio) };
    }
  }
  return (original as unknown as (...rest: unknown[]) => unknown).apply(this, args);
}

Object.defineProperties(keepingGitStderr, Object.getOwnPropertyDescriptors(original));
(childProcess as Record<string, unknown>).execFileSync = keepingGitStderr;
syncBuiltinESMExports();
