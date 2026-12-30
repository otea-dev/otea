import { describe, expect, it } from 'vitest';
import { COMMANDS } from './commands.ts';
import { VALUE_OPTIONS } from './value-options.ts';

// The desktop app reads a running command's words with this list (desktop/src/cut.ts): one missing
// makes it take that option's value for the command.
describe('the options that take a value', () => {
  it('are those of every command, and --as', () => {
    const taken = COMMANDS.flatMap((command) =>
      Object.entries(command.options).flatMap(([name, spec]) => (spec.flag ? [] : [name])),
    );
    expect([...VALUE_OPTIONS].sort()).toEqual([...new Set(['as', ...taken])].sort());
  });

  // Every command's options are parsed by name (run.ts): a name that is a flag in one command and
  // takes a value in another is read one way for both.
  it('are never a flag in another command', () => {
    const kinds = new Map<string, Set<string>>();
    for (const { options } of COMMANDS)
      for (const [name, spec] of Object.entries(options))
        kinds.set(name, (kinds.get(name) ?? new Set()).add(spec.flag ? 'flag' : 'value'));
    expect([...kinds].flatMap(([name, kind]) => (kind.size > 1 ? [name] : []))).toEqual([]);
  });
});
