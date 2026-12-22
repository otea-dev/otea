// TEMPORARY, removed before this branch lands: what the window would list as closed by an update.
const { listRuns, lines } = await import(new URL('../../desktop/src/cut.ts', import.meta.url));
const runs = await listRuns({ script: process.argv[2], windows: true });
console.log(
  JSON.stringify({ pids: (runs?.runs ?? []).map((run) => run.pid), lines: lines(runs?.runs ?? []) }),
);
