// A look inside one `otea` process, for scripts/measure/assistant-turn.mjs --trace: run as
//   node --import scripts/measure/trace.mjs bin/otea.mjs <command>   with OTEA_TRACE_FILE=<file>
// It writes one JSON line when the process ends: when (ms since the process started) the command's
// first module loaded, each database was opened, each child process ran (what, for how long), the
// first byte reached stdout and the process ended. It changes nothing the command does: it only
// wraps the Node functions that start processes and open a database, and it is never part of the
// package.
import { appendFileSync } from 'node:fs';
import module, { syncBuiltinESMExports } from 'node:module';

const events = [];
const now = () => Math.round(performance.now() * 10) / 10;
const note = (what, extra = {}) => events.push({ at: now(), what, ...extra });
note('preload');

// Files the loader reads, and when the first and the last came.
let loaded = 0;
let firstLoad;
let lastLoad;
module.registerHooks?.({
  load(url, context, next) {
    if (!url.startsWith('node:')) {
      loaded++;
      firstLoad ??= now();
      lastLoad = now();
    }
    return next(url, context);
  },
});

const cp = process.getBuiltinModule('node:child_process');
for (const name of ['spawn', 'execFile', 'spawnSync', 'execFileSync', 'exec']) {
  const real = cp[name];
  cp[name] = function (...args) {
    const began = now();
    const what = `${name} ${String(args[0]).split(/[\\/]/).pop()} ${Array.isArray(args[1]) ? String(args[1][0] ?? '').slice(0, 60) : ''}`;
    const result = real.apply(this, args);
    if (name.endsWith('Sync')) {
      events.push({ at: began, what, ms: Math.round((now() - began) * 10) / 10 });
    } else if (result && typeof result.once === 'function') {
      result.once('close', () =>
        events.push({ at: began, what, ms: Math.round((now() - began) * 10) / 10 }),
      );
    }
    return result;
  };
}
syncBuiltinESMExports();

const sqlite = process.getBuiltinModule('node:sqlite');
const Real = sqlite.DatabaseSync;
sqlite.DatabaseSync = class extends Real {
  constructor(...args) {
    const began = now();
    super(...args);
    events.push({ at: began, what: 'open database', ms: Math.round((now() - began) * 10) / 10 });
  }
};
syncBuiltinESMExports();

let wrote = false;
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (...args) => {
  if (!wrote) {
    wrote = true;
    note('first stdout');
  }
  return write(...args);
};

process.once('exit', () => {
  note('exit');
  if (!process.env.OTEA_TRACE_FILE) return;
  appendFileSync(
    process.env.OTEA_TRACE_FILE,
    `${JSON.stringify({ argv: process.argv.slice(3), modules: loaded, firstLoad, lastLoad, events })}\n`,
  );
});
