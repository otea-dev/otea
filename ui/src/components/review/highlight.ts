// Code coloured line by line, Otea's own and with no dependency: comments, strings, numbers, keywords,
// and the keys and tags of data and markup. It colours only what it can tell from the text of the
// lines it is given, never a tree: a mistake costs a colour, never a character, because it answers
// with ranges over the line and the view draws the line itself.

export type Span = { from: number; to: number; k: 'com' | 'str' | 'num' | 'kw' | 'key' };

type Lang = {
  // Comments to the end of the line, and ones that open and close.
  line?: string[];
  block?: [string, string][];
  // Quotes that close on their line, and ones that may run over several.
  quotes: string;
  long?: string[];
  words?: Set<string>;
  // Keywords whatever their case (SQL).
  anyCase?: boolean;
  // A slash where a value may start opens a regular expression.
  regex?: boolean;
  // Data: a string or a bare word followed by «:» is a key.
  keys?: 'json' | 'yaml' | 'css';
  markup?: boolean;
};

const words = (list: string) => new Set(list.split(' '));

const C_WORDS =
  'break case catch class const continue default do else enum extends false finally for if new null return static super switch this throw true try void while';

const JS: Lang = {
  line: ['//'],
  block: [['/*', '*/']],
  quotes: '"\'',
  long: ['`'],
  regex: true,
  words: words(
    `${C_WORDS} async await declare delete export from function get implements import in instanceof interface let namespace of private protected public readonly set type typeof undefined var yield as satisfies keyof never unknown any string number boolean object symbol bigint`,
  ),
};

const LANGS: Record<string, Lang> = {
  js: JS,
  python: {
    line: ['#'],
    quotes: '"\'',
    long: ['"""', "'''"],
    words: words(
      'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self match case',
    ),
  },
  go: {
    line: ['//'],
    block: [['/*', '*/']],
    quotes: '"\'',
    long: ['`'],
    words: words(
      'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false iota string int int64 int32 uint byte rune bool error float64 any',
    ),
  },
  rust: {
    line: ['//'],
    block: [['/*', '*/']],
    // A single quote is a lifetime as often as a character.
    quotes: '"',
    words: words(
      'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while i32 i64 u8 u32 u64 usize f64 bool str String Vec Option Result Some None Ok Err',
    ),
  },
  java: {
    line: ['//'],
    block: [['/*', '*/']],
    quotes: '"\'',
    long: ['"""'],
    words: words(
      `${C_WORDS} abstract assert boolean byte char double final float implements import instanceof int interface long native package private protected public short synchronized throws transient volatile var record sealed fun val when object override companion data internal using namespace string decimal`,
    ),
  },
  c: {
    line: ['//'],
    block: [['/*', '*/']],
    quotes: '"\'',
    words: words(
      `${C_WORDS} auto char double extern float goto inline int long register restrict short signed sizeof struct typedef union unsigned volatile bool namespace template typename public private protected virtual override nullptr using constexpr delete operator friend mutable explicit include define ifdef ifndef endif pragma`,
    ),
  },
  css: {
    block: [['/*', '*/']],
    line: [],
    quotes: '"\'',
    keys: 'css',
    words: words('important media supports keyframes import from to and not only layer container'),
  },
  markup: { block: [['<!--', '-->']], quotes: '"\'', markup: true },
  json: { line: ['//'], quotes: '"', keys: 'json', words: words('true false null') },
  yaml: {
    line: ['#'],
    quotes: '"\'',
    keys: 'yaml',
    words: words('true false null yes no on off'),
  },
  shell: {
    line: ['#'],
    quotes: '"\'',
    words: words(
      'case do done elif else esac export fi for function if in local readonly return set shift source then until while echo exit cd test trap unset param begin process end foreach',
    ),
  },
  sql: {
    line: ['--'],
    block: [['/*', '*/']],
    quotes: '\'"',
    anyCase: true,
    words: words(
      'select from where insert into values update set delete create table alter drop index view join left right inner outer full cross on group by order having limit offset union all distinct as and or not null is in exists between like case when then else end primary key foreign references default unique check constraint begin commit rollback with returning integer text real blob boolean varchar timestamp',
    ),
  },
};

export const LANGUAGES = Object.keys(LANGS);

const BY_EXTENSION: Record<string, string> = {
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'js',
  ts: 'js',
  mts: 'js',
  cts: 'js',
  tsx: 'js',
  py: 'python',
  pyi: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'java',
  cs: 'java',
  swift: 'java',
  c: 'c',
  h: 'c',
  cpp: 'c',
  cc: 'c',
  hpp: 'c',
  css: 'css',
  scss: 'css',
  less: 'css',
  html: 'markup',
  htm: 'markup',
  xml: 'markup',
  svg: 'markup',
  vue: 'markup',
  svelte: 'markup',
  astro: 'markup',
  json: 'json',
  jsonl: 'json',
  jsonc: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'yaml',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  ps1: 'shell',
  sql: 'sql',
};

export function languageOf(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  return BY_EXTENSION[name.slice(name.lastIndexOf('.') + 1)];
}

// A longer line is minified or data: colouring it costs more than it says.
const MAX_LINE = 2000;

const WORD = /[A-Za-z_$@][A-Za-z0-9_$]*/y;
const NUMBER = /(?:0[xXbBoO][0-9a-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)[a-z%]*/y;
// What may stand before a slash that opens a regular expression.
const BEFORE_REGEX = /(?:^|[=([{,;:!&|?+\-*%<>~^]|\breturn|\btypeof|\bcase)\s*$/;
const REGEX = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[])+\/[a-z]*/y;

const at = (re: RegExp, text: string, from: number): string | undefined => {
  re.lastIndex = from;
  return re.exec(text)?.[0];
};

// What the line before left open: a comment or a long string, or a tag of markup.
type Open = { close: string; k: 'com' | 'str' } | 'tag' | undefined;

// The end of a quoted run from `from` (its quote's own place), or the line's end when left open.
function closing(line: string, from: number, quote: string): number {
  for (let i = from + quote.length; i < line.length; i++) {
    if (line[i] === '\\') i++;
    else if (line.startsWith(quote, i)) return i + quote.length;
  }
  return -1;
}

function scan(line: string, lang: Lang, open: Open): { spans: Span[]; open: Open } {
  const spans: Span[] = [];
  const add = (from: number, to: number, k: Span['k']) => {
    if (to > from) spans.push({ from, to, k });
  };
  let i = 0;
  let inTag = open === 'tag';
  if (open && open !== 'tag') {
    const end = line.indexOf(open.close);
    if (end < 0) {
      add(0, line.length, open.k);
      return { spans, open };
    }
    i = end + open.close.length;
    add(0, i, open.k);
  }
  let colon = false;
  while (i < line.length) {
    const ch = line[i] as string;
    if (lang.markup) {
      const comment = line.startsWith('<!--', i);
      if (!comment) {
        if (!inTag) {
          const tag = ch === '<' ? /<\/?[A-Za-z][\w:.-]*/y : undefined;
          const found = tag ? at(tag, line, i) : undefined;
          if (found) {
            add(i, i + found.length, 'kw');
            i += found.length;
            inTag = true;
          } else i++;
          continue;
        }
        if (ch === '>' || line.startsWith('/>', i)) {
          const to = i + (ch === '>' ? 1 : 2);
          add(i, to, 'kw');
          i = to;
          inTag = false;
          continue;
        }
        if (ch === '"' || ch === "'") {
          const end = closing(line, i, ch);
          const to = end < 0 ? line.length : end;
          add(i, to, 'str');
          i = to;
          continue;
        }
        const name = at(/[A-Za-z_:@#[\]().*-][\w:.@#[\]()*-]*/y, line, i);
        if (name) add(i, i + name.length, 'key');
        i += name?.length ?? 1;
        continue;
      }
    }
    const block = lang.block?.find(([start]) => line.startsWith(start, i));
    if (block) {
      const end = line.indexOf(block[1], i + block[0].length);
      if (end < 0) {
        add(i, line.length, 'com');
        return { spans, open: { close: block[1], k: 'com' } };
      }
      add(i, end + block[1].length, 'com');
      i = end + block[1].length;
      continue;
    }
    // A «#» starts a comment in a shell or YAML only at a word's start.
    const comment = lang.line?.find(
      (start) =>
        line.startsWith(start, i) && (start !== '#' || i === 0 || /\s/.test(line[i - 1] as string)),
    );
    if (comment) {
      add(i, line.length, 'com');
      break;
    }
    const long = lang.long?.find((quote) => line.startsWith(quote, i));
    if (long) {
      const end = closing(line, i, long);
      if (end < 0) {
        add(i, line.length, 'str');
        return { spans, open: { close: long, k: 'str' } };
      }
      add(i, end, 'str');
      i = end;
      continue;
    }
    if (lang.quotes.includes(ch)) {
      const end = closing(line, i, ch);
      const to = end < 0 ? line.length : end;
      const key = lang.keys === 'json' && /^\s*:/.test(line.slice(to));
      add(i, to, key ? 'key' : 'str');
      i = to;
      continue;
    }
    if (lang.regex && ch === '/' && BEFORE_REGEX.test(line.slice(0, i))) {
      const found = at(REGEX, line, i);
      if (found) {
        add(i, i + found.length, 'str');
        i += found.length;
        continue;
      }
    }
    if (lang.keys === 'yaml' && !colon) {
      const name = at(/[A-Za-z_][\w.-]*(?=\s*[:=](\s|$))/y, line, i);
      if (name && /^[\s-]*$/.test(line.slice(0, i))) {
        add(i, i + name.length, 'key');
        i += name.length;
        colon = true;
        continue;
      }
    }
    if (lang.keys === 'css') {
      const name = at(/-{0,2}[A-Za-z][\w-]*(?=\s*:(?!:)[^{]*(;|$|\}))/y, line, i);
      if (name && /(^|[{;])\s*$/.test(line.slice(0, i))) {
        add(i, i + name.length, 'key');
        i += name.length;
        continue;
      }
    }
    const word = at(WORD, line, i);
    if (word) {
      if (lang.words?.has(lang.anyCase ? word.toLowerCase() : word)) add(i, i + word.length, 'kw');
      i += word.length;
      // A run of CSS names («border-radius») is one word.
      if (lang.keys === 'css') i += at(/[\w-]*/y, line, i)?.length ?? 0;
      continue;
    }
    const number = at(NUMBER, line, i);
    if (number) {
      add(i, i + number.length, 'num');
      i += number.length;
      continue;
    }
    i++;
  }
  return { spans, open: inTag ? 'tag' : undefined };
}

// The colours of consecutive lines of one side of a file: what one leaves open goes on in the next.
export function highlightLines(language: string | undefined, lines: readonly string[]): Span[][] {
  const lang = language === undefined ? undefined : LANGS[language];
  let open: Open;
  return lines.map((line) => {
    if (!lang || line.length > MAX_LINE) return [];
    const read = scan(line, lang, open);
    open = read.open;
    return read.spans;
  });
}
