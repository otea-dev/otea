import { describe, expect, it } from 'vitest';
import { type Built, diagramOnly, precacheList, versionOf } from './sw-build.ts';

describe('diagramOnly', () => {
  const chunk = (
    imports: string[] = [],
    dynamicImports: string[] = [],
    moduleIds: string[] = [],
    isEntry = false,
  ) => ({ type: 'chunk' as const, isEntry, imports, dynamicImports, moduleIds });

  it("leaves out the diagram library's chunks and keeps what the app shares with them", () => {
    const bundle: Built = {
      'index.js': chunk(['shared.js'], ['pdf.js', 'mermaid.js'], [], true),
      'shared.js': chunk(),
      'pdf.js': chunk(['shared.js']),
      'mermaid.js': chunk(
        ['shared.js', 'parser.js'],
        ['flow.js'],
        ['/x/node_modules/mermaid/dist/mermaid.core.mjs'],
      ),
      'parser.js': chunk(),
      'flow.js': chunk(['parser.js']),
      'index.css': { type: 'asset' },
    };

    expect([...diagramOnly(bundle)].sort()).toEqual(['flow.js', 'mermaid.js', 'parser.js']);
  });
});

describe('precacheList', () => {
  it('keeps the page, its built files, icons and manifest; never maps or the worker', () => {
    const list = precacheList(
      [
        'index.html',
        'assets/index-abc.js',
        'assets/index-abc.js.map',
        'assets/index-d.css',
        'assets/f.woff',
        'sw.js',
      ],
      ['icons/otea-192.png', 'manifest.webmanifest', 'otea-idle.svg'],
    );

    expect(list).toEqual([
      '/index.html',
      '/assets/index-abc.js',
      '/assets/index-d.css',
      '/icons/otea-192.png',
      '/manifest.webmanifest',
      '/otea-idle.svg',
    ]);
  });
});

describe('versionOf', () => {
  it('changes with any file and stays with the same files', () => {
    const a = versionOf(['/', '/assets/index-abc.js']);

    expect(versionOf(['/', '/assets/index-abc.js'])).toBe(a);
    expect(versionOf(['/', '/assets/index-abd.js'])).not.toBe(a);
    expect(versionOf(['/', '/assets/index-abc.js'], 'worker code')).not.toBe(a);
  });
});
