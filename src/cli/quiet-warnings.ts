// Node warns that node:sqlite (and, on some versions, type stripping) is experimental on every run
// of a command, as `ExperimentalWarning: SQLite is an experimental feature`. What `otea` prints is
// read by people and agents, so that notice stays out of it, however the entry was started: the npm
// bin file (bin/otea.mjs), a path to main.js in an MCP config or a script, or main.ts of a checkout.
// It is the same as running node with --disable-warning=ExperimentalWarning; any other warning
// still shows. main.ts imports this before it loads the commands, which are what load node:sqlite.
const emitWarning = process.emitWarning.bind(process);

process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const [options] = rest;
  const type =
    typeof options === 'string' ? options : (options as { type?: string } | undefined)?.type;
  const name = warning instanceof Error ? warning.name : type;
  if (name === 'ExperimentalWarning') return;
  (emitWarning as (...args: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;
