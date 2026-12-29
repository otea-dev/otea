import { describe, expect, it } from 'vitest';
import type { MessageFile } from '../core/conversation.ts';
import { fileLine } from './conversation.ts';

// A long text the person sends stays in the assistant's context once it reads it: the line that
// gives its path says to let the harness's cheap helper read it, where the harness has one.
const file = (kind: MessageFile['kind'], size: number): MessageFile => ({
  id: 1,
  name: 'run.log',
  contentType: 'text/plain',
  kind,
  size,
  sha256: 'x',
});
const read = (entry: MessageFile) => fileLine(entry, new Map([[1, 'C:/files/run.log']]), new Map());

describe("a long file of the person's", () => {
  it('is left to a helper, with the path still given', () => {
    const line = read(file('log', 400_000));
    expect(line).toContain('C:/files/run.log');
    expect(line).toContain('cheap subagent');
  });

  it('is not said of a short text, a picture or a file with no path', () => {
    expect(read(file('log', 2_000))).not.toContain('subagent');
    expect(read(file('image', 400_000))).not.toContain('subagent');
    expect(fileLine(file('log', 400_000), new Map(), new Map())).not.toContain('subagent');
  });
});
