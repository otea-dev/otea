import { describe, expect, it } from 'vitest';
import { highlightLines, LANGUAGES, languageOf } from './highlight.ts';

const marks = (path: string, lines: string[]) =>
  highlightLines(languageOf(path), lines).map((spans, i) =>
    spans.map((s) => `${s.k}:${lines[i]?.slice(s.from, s.to)}`),
  );

describe('colouring code', () => {
  it('knows about ten common languages by the name of the file', () => {
    const names = [
      'a.ts',
      'a.py',
      'a.go',
      'a.rs',
      'A.java',
      'a.cpp',
      'a.css',
      'a.html',
      'a.json',
      'a.yaml',
      'a.sh',
      'a.sql',
    ];
    expect(new Set(names.map(languageOf)).size).toBe(names.length);
    expect(LANGUAGES.length).toBeGreaterThanOrEqual(10);
    expect(languageOf('notes.txt')).toBeUndefined();
  });

  it('says keywords, strings, numbers and comments', () => {
    expect(marks('a.ts', ['const a = "x // no" + 12; // yes'])[0]).toEqual([
      'kw:const',
      'str:"x // no"',
      'num:12',
      'com:// yes',
    ]);
  });

  it('carries a comment and a template across lines, and nothing else', () => {
    const out = marks('a.js', ['/* one', 'two */ let x', "const y = 'open", 'let z = 1']);
    expect(out[0]).toEqual(['com:/* one']);
    expect(out[1]).toEqual(['com:two */', 'kw:let']);
    // A quote left open ends with its line: the next one is read as code again.
    expect(out[3]).toEqual(['kw:let', 'num:1']);
  });

  it('reads a regular expression as one, so its quote opens no string', () => {
    expect(marks('a.js', ["const re = /'/g; return x / 2"])[0]).toEqual([
      'kw:const',
      "str:/'/g",
      'kw:return',
      'num:2',
    ]);
  });

  it('colours a key of JSON and of YAML apart from its value', () => {
    expect(marks('a.json', ['{"a": "b", "n": true}'])[0]).toEqual([
      'key:"a"',
      'str:"b"',
      'key:"n"',
      'kw:true',
    ]);
    expect(marks('a.yml', ['name: otea # it'])[0]).toEqual(['key:name', 'com:# it']);
  });

  it('colours the tags and attributes of markup', () => {
    expect(marks('a.html', ['<a href="x">if</a>'])[0]).toEqual([
      'kw:<a',
      'key:href',
      'str:"x"',
      'kw:>',
      'kw:</a',
      'kw:>',
    ]);
  });

  it('leaves a line of thousands of characters alone', () => {
    expect(highlightLines('js', [`x = ${'"a",'.repeat(2000)}`])).toEqual([[]]);
  });
});
