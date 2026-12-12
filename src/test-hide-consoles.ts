import { createRequire, syncBuiltinESMExports } from 'node:module';

// On Windows a child started by a process with no console (an agent's harness, a service) opens a
// console window of its own unless it is asked not to, and a test run starts hundreds of them. Every
// child a test starts in this process hides its window unless the test asks otherwise
// (`windowsHide: false`). Only this process: a script a test generates says it in its own spawn.
const childProcess = createRequire(import.meta.url)(
  'node:child_process',
) as typeof import('node:child_process');

const NAMES = [
  'spawn',
  'spawnSync',
  'exec',
  'execSync',
  'execFile',
  'execFileSync',
  'fork',
] as const;

const isOptions = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function hiding<T extends (...args: never[]) => unknown>(original: T): T {
  const wrapped = function (this: unknown, ...args: unknown[]) {
    const at = args.findIndex((arg, index) => index > 0 && isOptions(arg));
    if (at > 0) args[at] = { windowsHide: true, ...(args[at] as object) };
    else args.splice(Array.isArray(args[1]) ? 2 : 1, 0, { windowsHide: true });
    return (original as unknown as (...rest: unknown[]) => unknown).apply(this, args);
  };
  // Keeps what promisify reads (util.promisify.custom) and the name.
  Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(original));
  return wrapped as unknown as T;
}

if (process.platform === 'win32') {
  for (const name of NAMES) {
    (childProcess as Record<string, unknown>)[name] = hiding(childProcess[name]);
  }
  syncBuiltinESMExports();
}
