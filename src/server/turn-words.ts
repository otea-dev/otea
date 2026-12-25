// What the assistant writes in one turn of the direct way. A short line it says just before a command
// that opens as something it is about to do is no answer: a page shows it where the command would
// be, and it is part of the answer only when nothing comes after it. Everything else is the answer,
// and what a page shows of it is what is recorded.

import { OteaFilter } from './otea-lines.ts';

// Words lost are worse than a line too many: only what is surely such a line leaves the answer. In
// another language than these two, every line stays.
const ANNOUNCEMENT_CHARS = 240;
// How it opens: an intention, in Spanish or English.
const INTENDS =
  /^(?:(?:ahora|primero|antes|vale|bien|claro|ok|now|first|sure),? +)*(?:voy a|vamos a|(?:te )?lo (?:miro|reviso|busco|apunto|anoto|pongo)|miro|reviso|busco|leo|abro|veo (?:si|qué|cuál|cómo)|d[eé]jame|i['’]ll|i will|let me|i['’]m going to|checking|looking|now i (?:check|look|read|open))(?!\p{L})/iu;
// The openings among those that ask or promise something.
const NOT_NEXT = /^(?:let me know|d[eé]jame saber|i will (?:not|never)|i['’]ll (?:not|never))/iu;
// What says it is more than one line about what comes next: a question, a second sentence or line, a
// colon with more after it, a list, a heading, a quote or a table, code or a link.
const MORE = /[?¿`\n]|[.!…]["»”)\]]*\s+\S|:\s+\S|\]\(|^\s*(?:[-*+]\s|\d+[.)]\s|#|>|\|)/u;
// An item's id says more too, except where the line only goes to look at it, with no aside in it.
const ID = /\b[A-Z][A-Z0-9]*-\d+\b/;
const LOOKS =
  /^(?:(?:ahora|primero|now|first),? +)*(?:(?:voy|vamos) a (?:mirar|revisar|ver|leer|buscar|abrir|comprobar)|(?:let me|i['’]ll|i will|i['’]m going to) (?:look|check|read|see|find|open))(?!\p{L})[^,;()—–]*$/iu;
// Something told as done.
const DONE =
  /(?<!\p{L})(?:done|created|added|noted|saved|changed|launched|moved|sent|queued|wrote|listo|hecho|anoté|apunté|creé|agregué|añadí|guardé|cambié|lancé|mandé|envié|moví|dejé|puse|hice|quedó|quedaron)(?!\p{L})/iu;

export function announces(words: string): boolean {
  return (
    words.length <= ANNOUNCEMENT_CHARS &&
    INTENDS.test(words) &&
    !NOT_NEXT.test(words) &&
    !MORE.test(words) &&
    (!ID.test(words) || LOOKS.test(words)) &&
    !DONE.test(words)
  );
}

// Neither space nor the backticks of a fence.
const WORDS = /[^\s`]/;
const NOTHING = /^@otea\s+nothing$/;

const join = (before: string, after: string) => (before === '' ? after : `${before}\n\n${after}`);

export class TurnWords {
  // The blocks that are over, as shown.
  private kept = '';
  private block = '';
  private filter = new OteaFilter();
  // The lines for Otea after the last words; those a command followed are obeyed whatever comes next.
  private tail: string[] = [];
  private followed: string[] = [];
  // The line said before a command, while nothing has come in its place.
  line: string | undefined;
  heard = false;

  get shown(): string {
    return this.block === '' ? this.kept : join(this.kept, this.block);
  }

  // Both take and give what a page adds to what it shows.
  push(text: string): string {
    this.heard = true;
    return this.add(this.filter.push(text));
  }

  // A block is over: another follows, or a command starts. `aside`: the block said before that
  // command left what is shown, and is now `line`.
  close(command = false): { rest: string; aside: boolean } {
    const rest = this.add(this.filter.end());
    const { block } = this;
    const { found } = this.filter;
    this.block = '';
    this.filter = new OteaFilter();
    const aside = command && block !== '' && found.length === 0 && announces(block.trim());
    if (aside) this.line = block.trim();
    else if (block !== '') {
      this.kept = join(this.kept, block);
      // Words after them: those lines were quoted.
      if (WORDS.test(block)) this.tail = [];
    }
    this.tail.push(...found);
    if (command) {
      // The turn goes on, so «record nothing» was not its last word.
      this.followed.push(...this.tail.filter((line) => !NOTHING.test(line)));
      this.tail = [];
    }
    return { rest, aside };
  }

  // The turn is over. What is recorded: the words and the lines for Otea that are obeyed, apart
  // from `line`.
  end(): { rest: string; text: string } {
    const { rest } = this.close();
    const lines = [...this.followed, ...this.tail].join('\n');
    return { rest, text: lines === '' ? this.kept : join(this.kept, lines) };
  }

  // The line is given back to the words.
  restore(): void {
    if (this.line === undefined) return;
    this.kept = join(this.kept, this.line);
    this.line = undefined;
  }

  private add(shown: string): string {
    if (shown === '') return '';
    if (this.block !== '') {
      this.block += shown;
      return shown;
    }
    const first = shown.replace(/^\s*\n/, '');
    if (first.trim() === '') return '';
    this.line = undefined;
    this.block = first;
    return this.kept === '' ? first : `\n\n${first}`;
  }
}
