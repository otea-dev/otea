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
});
