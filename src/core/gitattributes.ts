// The part of .gitattributes a review needs: whether a path is `linguist-generated`, as the repository
// itself says it. Patterns are read as git reads them (a name with no slash matches at any depth, a
// pattern with one is anchored to the folder of its file, `**` crosses folders), a deeper file wins over
// a shallower one and a later line over an earlier one. Nothing here runs git.

export type AttributesFile = {
  // The folder of the .gitattributes, relative to the repository's root with forward slashes ('' for the root).
  dir: string;
  text: string;
};

type Rule = { dir: string; match: RegExp; anchored: boolean; value: boolean | undefined };

const NAME = 'linguist-generated';

// A glob as a regular expression over a path relative to the file's folder.
function globToRegExp(pattern: string): RegExp {
  let out = '';
  for (let at = 0; at < pattern.length; at++) {
    const char = pattern[at] as string;
    if (char === '*') {
      if (pattern[at + 1] === '*') {
        const after = pattern[at + 2];
        if (after === '/') {
          out += '(?:.*/)?';
          at += 2;
        } else {
          out += '.*';
          at += 1;
        }
      } else out += '[^/]*';
    } else if (char === '?') out += '[^/]';
    else if (char === '[') {
      const close = pattern.indexOf(']', at + 2);
      if (close < 0) out += '\\[';
      else {
        const set = pattern
          .slice(at + 1, close)
          .replace(/^!/, '^')
          .replace(/\\/g, '\\\\');
        out += `[${set}]`;
        at = close;
      }
    } else if (char === '\\' && at + 1 < pattern.length) {
      at += 1;
      out += `\\${pattern[at]}`;
    } else out += char.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

// The words of a line, a pattern in quotes kept whole.
function wordsOf(line: string): string[] {
  const quoted = /^"((?:[^"\\]|\\.)*)"\s*(.*)$/.exec(line);
  if (quoted) {
    const pattern = (quoted[1] ?? '').replace(/\\(.)/g, '$1');
    return [pattern, ...(quoted[2] ?? '').split(/\s+/).filter(Boolean)];
  }
  return line.split(/\s+/).filter(Boolean);
}

function rulesOf({ dir, text }: AttributesFile): Rule[] {
  const rules: Rule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith('[attr]')) continue;
    const [pattern, ...attributes] = wordsOf(line);
    // A pattern ending in a slash, or a negated one, never matches in .gitattributes.
    if (!pattern || pattern.endsWith('/') || pattern.startsWith('!')) continue;
    let value: boolean | undefined;
    let said = false;
    for (const attribute of attributes) {
      if (attribute === NAME || attribute === `${NAME}=true`) {
        value = true;
        said = true;
      } else if (attribute === `-${NAME}` || attribute === `${NAME}=false`) {
        value = false;
        said = true;
      } else if (attribute === `!${NAME}`) {
        value = undefined;
        said = true;
      }
    }
    if (!said) continue;
    const anchored = pattern.includes('/');
    const bare = anchored ? pattern.replace(/^\//, '') : pattern;
    rules.push({ dir, match: globToRegExp(bare), anchored, value });
  }
  return rules;
}

export type Attributes = {
  // true: set; false: unset; undefined: the repository does not say.
  generated: (path: string) => boolean | undefined;
};

export function attributesOf(files: readonly AttributesFile[]): Attributes {
  // Shallow files first, so a deeper one is read later and wins.
  const ordered = [...files].sort((a, b) => a.dir.split('/').length - b.dir.split('/').length);
  const rules = ordered.flatMap(rulesOf);
  return {
    generated(path) {
      let result: boolean | undefined;
      for (const rule of rules) {
        if (rule.dir !== '' && !path.startsWith(`${rule.dir}/`)) continue;
        const inside = rule.dir === '' ? path : path.slice(rule.dir.length + 1);
        const subject = rule.anchored ? inside : (inside.split('/').at(-1) ?? inside);
        if (rule.match.test(subject)) result = rule.value;
      }
      return result;
    },
  };
}

// The folders whose .gitattributes can say something of these paths: the root and every folder above
// a path, each once.
export function foldersOf(paths: readonly string[]): string[] {
  const folders = new Set<string>(['']);
  for (const path of paths) {
    const parts = path.split('/').slice(0, -1);
    for (let n = 1; n <= parts.length; n++) folders.add(parts.slice(0, n).join('/'));
  }
  return [...folders];
}
