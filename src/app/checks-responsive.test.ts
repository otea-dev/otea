import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isResponsiveCheck, responsiveCheck } from '../core/width-lens.ts';
import {
  acceptProposal,
  checksFor,
  openProposals,
  suggestChecks,
  suggestedBy,
  webProjectAt,
} from './checks.ts';
import { memoryContext } from './testing.ts';

// The Responsive check (Width Lens) is offered to a web project, and only offered: it is a manual
// check, so even accepted Otea never runs it (src/app/checks-run.ts leaves `manual` to the agent).

describe('the Responsive check for a web project', () => {
  let tree: string;
  const write = (file: string, text: string) => {
    mkdirSync(join(tree, file, '..'), { recursive: true });
    writeFileSync(join(tree, file), text);
  };
  const manifest = (body: Record<string, unknown>) => write('package.json', JSON.stringify(body));

  beforeEach(() => {
    tree = mkdtempSync(join(tmpdir(), 'otea-web-'));
  });
  afterEach(() => rmSync(tree, { recursive: true, force: true, maxRetries: 10 }));

  it('knows a web project by its files: a framework, a dev server command, or a page', () => {
    manifest({ devDependencies: { vite: '^7' } });
    expect(webProjectAt(tree)).toBe(true);
    manifest({ dependencies: { next: '16' } });
    expect(webProjectAt(tree)).toBe(true);
    manifest({ scripts: { dev: 'astro dev' } });
    expect(webProjectAt(tree)).toBe(true);
    manifest({ name: 'plain' });
    write('public/index.html', '<html></html>');
    expect(webProjectAt(tree)).toBe(true);
  });

  it('does not take a library, a command-line tool or an empty folder for one', () => {
    expect(webProjectAt(tree)).toBe(false);
    manifest({
      name: 'cli',
      scripts: { test: 'vitest run', build: 'tsc' },
      dependencies: { commander: '1' },
    });
    expect(webProjectAt(tree)).toBe(false);
    // A package that only mentions a framework in a script's words is not serving pages.
    manifest({ scripts: { lint: 'echo vite is not here' } });
    expect(webProjectAt(tree)).toBe(false);
  });

  it('is part of what a web project is suggested, as a manual check, after its own', () => {
    manifest({ scripts: { test: 'vitest run', dev: 'vite' }, devDependencies: { vite: '^7' } });
    const config = suggestedBy(tree);
    expect(config?.checks.map(({ name, when }) => [name, when])).toEqual([
      ['tests', undefined],
      ['Responsive', 'manual'],
    ]);
    expect(config?.checks.some((check) => isResponsiveCheck(check))).toBe(true);
  });

  it('is not suggested to a project with no page, nor alone when there is nothing else to check', () => {
    manifest({ scripts: { test: 'vitest run' } });
    expect(suggestedBy(tree)?.checks.map(({ name }) => name)).toEqual(['tests']);
    const bare = mkdtempSync(join(tmpdir(), 'otea-bare-'));
    try {
      writeFileSync(join(bare, 'index.html'), '<html></html>');
      expect(suggestedBy(bare)).toBeUndefined();
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });

  it("only becomes the person's once they accept it, as the exact words they saw", () => {
    manifest({ scripts: { test: 'vitest run' }, devDependencies: { vite: '^7' } });
    const ctx = memoryContext();
    const proposal = suggestChecks(ctx, '*', tree);
    expect(proposal).toBeDefined();
    expect(checksFor(ctx, '*')).toBeUndefined();
    const [open] = openProposals(ctx);
    expect(open?.config.checks.find(isResponsiveCheck)).toEqual(responsiveCheck());
    const done = acceptProposal(ctx, open?.id ?? 0, open?.hash ?? '', {
      kind: 'human',
      name: 'human',
    });
    expect(done.config.checks.find(isResponsiveCheck)?.run).toBe(responsiveCheck().run);
  });
});
