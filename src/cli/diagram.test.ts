import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { exampleFile } from '../core/diagram-guide.ts';
import { type Cli, cliAt, tempGitRepo } from './testing.ts';

describe('otea diagram', () => {
  let dir: string;
  let cli: Cli;

  beforeAll(() => {
    ({ dir } = tempGitRepo());
    cli = cliAt(dir);
  });

  const write = (name: string, content: string) => writeFileSync(join(dir, name), content);

  it('prints the chooser, and an example of the form asked for', async () => {
    const chooser = await cli('diagram');
    expect(chooser.code).toBe(0);
    expect(chooser.out).toContain('what does the person have to understand');
    const compare = await cli('diagram', 'compare');
    expect(compare.out).toContain(exampleFile('compare'));
    expect((await cli('diagram', 'pie')).code).not.toBe(0);
  });

  it('says what stops a file or makes it hard to read, and never fails on either', async () => {
    write('ok.diagram.json', exampleFile('flow'));
    write('bad.diagram.json', '{"format":1,"nodes":[]}');
    write('quiet.mmd', 'sequenceDiagram\n  A->>B:\n');
    write('notes.txt', 'token=abc');

    const ok = await cli('diagram', 'check', 'ok.diagram.json');
    expect(ok).toMatchObject({ code: 0 });
    expect(ok.out).toContain('Nothing in it makes it hard to read');
    const bad = await cli('diagram', 'check', 'bad.diagram.json');
    expect(bad).toMatchObject({ code: 0 });
    expect(bad.out).toContain('cannot draw bad.diagram.json: it has no boxes');
    const quiet = await cli('diagram', 'check', 'quiet.mmd');
    expect(quiet).toMatchObject({ code: 0 });
    expect(quiet.out).toContain('no words');
    const other = await cli('diagram', 'check', 'notes.txt');
    expect(other.out).not.toContain('abc');
    expect((await cli('diagram', 'check', 'none.mmd')).code).not.toBe(0);
  });
});
