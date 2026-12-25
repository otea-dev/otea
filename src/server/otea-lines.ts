// The lines of an answer that are for Otea, never shown: they begin with `@otea ` (src/core/
// agent-prompts.ts says which). Read as the words arrive, so a line is held back only until it is
// known not to be one. Only those after the last line of words are obeyed: one in the middle is
// quoted from somewhere (a page, a file, an agent) and does nothing.

export type OteaLines = {
  links: string[];
  kind?: 'request' | 'consultation';
  topics: string[];
  newTopics: string[];
  options: string[];
  // It asked to record nothing.
  nothing: boolean;
  // It asked Otea to hand it the start of an agent for these items; with none named, for those the
  // answer links.
  start?: string[];
  // Lines it got wrong: dropped, and told back to it.
  dropped: string[];
};

const MARK = '@otea';
const ITEM = /^[A-Z][A-Z0-9]*-\d+$/;

// A line without what a model may wrap it in (spaces, the backticks of the instructions' examples).
const bare = (line: string): string =>
  line
    .trim()
    .replace(/^`+|`+$/g, '')
    .trim();

// Whether a line that began this way may still be one for Otea: true, false, or not known yet.
function isMarked(start: string): boolean | undefined {
  const head = start.trimStart().replace(/^`+/, '');
  if (head.length <= MARK.length) return MARK.startsWith(head) ? undefined : false;
  return head.startsWith(MARK) && /[\s`]/.test(head.charAt(MARK.length));
}

// Neither space nor the backticks of a fence, which a model may put around its lines.
const WORDS = /[^\s`]/;

export class OteaFilter {
  private line = '';
  // Whether the line being read is shown; undefined while it may still be either.
  private marked: boolean | undefined;
  // The lines for Otea after the last line of words so far.
  readonly found: string[] = [];

  // What of this piece can be shown now.
  push(text: string): string {
    let out = '';
    for (const char of text) {
      if (char === '\n') {
        out += this.close('\n');
        continue;
      }
      if (this.marked === false) {
        out += this.words(char);
        continue;
      }
      this.line += char;
      if (this.marked === true) continue;
      this.marked = isMarked(this.line);
      if (this.marked === false) {
        out += this.words(this.line);
        this.line = '';
      }
    }
    return out;
  }

  // The words are over: what was held and is no line for Otea.
  end(): string {
    return this.close('');
  }

  private close(eol: string): string {
    const { line, marked } = this;
    this.line = '';
    this.marked = undefined;
    if (marked === false) return eol;
    if (marked === true || (bare(line) === MARK && line !== '')) {
      this.found.push(bare(line));
      return '';
    }
    return this.words(line) + eol;
  }

  // What is shown: what came for Otea before it was no line of its last ones.
  private words(shown: string): string {
    if (WORDS.test(shown)) this.found.splice(0);
    return shown;
  }
}

// An answer as it is kept: without the lines for Otea, nor the blank lines they leave at its end.
export function splitAnswer(text: string): { shown: string; lines: OteaLines } {
  const filter = new OteaFilter();
  const shown = `${filter.push(text)}${filter.end()}`;
  return {
    shown: shown.replace(/\n{3,}/g, '\n\n').trim(),
    lines: readLines(filter.found),
  };
}

export function readLines(found: readonly string[]): OteaLines {
  const read: OteaLines = {
    links: [],
    topics: [],
    newTopics: [],
    options: [],
    nothing: false,
    dropped: [],
  };
  for (const line of found) {
    const [, word = '', rest = ''] = /^@otea\s*(\S*)\s*(.*)$/.exec(line) ?? [];
    const value = rest.trim();
    if (word === 'nothing' && value === '') read.nothing = true;
    else if ((word === 'request' || word === 'consultation') && value === '') read.kind = word;
    else if (word === 'links' || word === 'start') {
      const ids = value.split(/[\s,]+/).filter((id) => id !== '');
      if ((word === 'links' && ids.length === 0) || !ids.every((id) => ITEM.test(id)))
        read.dropped.push(line);
      else if (word === 'links') read.links.push(...ids);
      else read.start = [...(read.start ?? []), ...ids];
    } else if (word === 'topic') {
      const named = /^new:\s*(.+)$/.exec(value)?.[1];
      if (named !== undefined) read.newTopics.push(named.trim());
      else if (/^t\d+$/.test(value)) read.topics.push(value);
      else read.dropped.push(line);
    } else if (word === 'option' && value !== '') read.options.push(value);
    else read.dropped.push(line);
  }
  return read;
}
