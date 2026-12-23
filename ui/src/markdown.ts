import { micromark, parse, postprocess, preprocess } from 'micromark';
import { gluePunctuation, piecesOf } from './conversation.ts';

const eventsOf = (source: string) =>
  postprocess(
    parse()
      .document()
      .write(preprocess()(source, undefined, true)),
  );

// Whether each ordered list of the source, in the order the HTML opens them, is numbered "1)"
// rather than "1.": CommonMark takes both as a list and the HTML keeps no trace of which it was.
function parenLists(source: string): boolean[] {
  return eventsOf(source).flatMap(([kind, token]) =>
    kind === 'enter' && token.type === 'listOrdered'
      ? [/^\d+\)/.test(source.slice(token.start.offset, token.end.offset).trimStart())]
      : [],
  );
}

// GFM tables, which CommonMark does not know: a header row, a delimiter row (---, :--, --:, :-:) and
// the rows under it, outside fenced code. Everything else is CommonMark.
const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

type Align = 'left' | 'right' | 'center' | undefined;

// A row's cells: split on pipes not escaped with a backslash, the outer pipes dropped.
function cells(line: string): string[] {
  const trimmed = line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '');
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

const alignOf = (cell: string): Align =>
  cell.startsWith(':') && cell.endsWith(':')
    ? 'center'
    : cell.endsWith(':')
      ? 'right'
      : cell.startsWith(':')
        ? 'left'
        : undefined;

// One cell's text as inline Markdown: micromark's paragraph without its <p>.
const inline = (text: string) =>
  micromark(guardNames(text))
    .trim()
    .replace(/^<p>([\s\S]*)<\/p>$/, '$1');

function tableHtml(head: string, delimiter: string, rows: string[]): string {
  const aligns = cells(delimiter).map(alignOf);
  const cell = (tag: 'th' | 'td', text: string, at: number) => {
    const align = aligns[at];
    return `<${tag}${align ? ` style="text-align:${align}"` : ''}>${inline(text)}</${tag}>`;
  };
  const row = (tag: 'th' | 'td', line: string) => {
    const read = cells(line);
    return `<tr>${aligns.map((_, at) => cell(tag, read[at] ?? '', at)).join('')}</tr>`;
  };
  const body = rows.length ? `<tbody>${rows.map((line) => row('td', line)).join('')}</tbody>` : '';
  return `<div class="md-table"><table><thead>${row('th', head)}</thead>${body}</table></div>\n`;
}

// The source cut into CommonMark runs and tables, in order.
function blocks(source: string): { table: boolean; text: string; html?: string }[] {
  const lines = source.split(/\r?\n/);
  const out: { table: boolean; text: string; html?: string }[] = [];
  let run: string[] = [];
  let fence: string | undefined;
  const flush = () => {
    if (run.length) out.push({ table: false, text: run.join('\n') });
    run = [];
  };
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? '';
    const opened = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (opened && opened[0] === fence[0] && opened.length >= fence.length) fence = undefined;
      run.push(line);
      continue;
    }
    if (opened) {
      fence = opened;
      run.push(line);
      continue;
    }
    const next = lines[at + 1] ?? '';
    const columns = cells(line).length;
    if (line.includes('|') && DELIMITER.test(next) && cells(next).length === columns) {
      let end = at + 2;
      while (
        end < lines.length &&
        (lines[end] ?? '').trim() !== '' &&
        (lines[end] ?? '').includes('|')
      )
        end += 1;
      flush();
      out.push({ table: true, text: '', html: tableHtml(line, next, lines.slice(at + 2, end)) });
      at = end - 1;
      continue;
    }
    run.push(line);
  }
  flush();
  return out;
}

// A file name or a path is no emphasis. Between a slash and a dot CommonMark reads «__» as strong
// emphasis, so a note naming «library/__init__.py» drew «library/init.py» with init in bold (s-real
// D-6f9caa). A token with an underscore and a «.» or «/» inside it, outside code, has its underscores
// escaped; code spans, fenced and indented code and autolinks are left as written, and so is
// emphasis that stands apart (`__bold__`, `_this_`).
const CODE_OR_AUTOLINK = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`+[^`\n]*`+|<[a-z][a-z0-9+.-]*:[^>\s]*>)/i;
const NAME_LIKE = /(?<![\\A-Za-z0-9_./-])[A-Za-z0-9_./-]*_[A-Za-z0-9_./-]*/g;
const INSIDE = /[A-Za-z0-9_][./][A-Za-z0-9_]/;

function guardNames(text: string): string {
  return text
    .split(CODE_OR_AUTOLINK)
    .map((part, at) =>
      at % 2 === 1
        ? part
        : part
            .split('\n')
            .map((line) =>
              /^(?: {4}|\t)/.test(line)
                ? line
                : line.replace(NAME_LIKE, (token) =>
                    INSIDE.test(token) ? token.replace(/[\\_]/g, '\\$&') : token,
                  ),
            )
            .join('\n'),
    )
    .join('');
}

function commonMark(raw: string): string {
  const source = guardNames(raw);
  const paren = parenLists(source);
  let list = 0;
  return micromark(source).replace(/<ol(?=[ >])/g, (open) =>
    paren[list++] ? '<ol class="paren"' : open,
  );
}

// CommonMark to HTML, safe by default: raw HTML is escaped, not injected, and links with a
// dangerous protocol (javascript:, data:…) lose their href. Never pass allowDangerousHtml.
// Links open in a new tab so following one never leaves Otea. A list numbered "1)" keeps its ")"
// (class "paren"), so the text reads as it was written. GFM tables are drawn too, each cell read as
// inline Markdown, in a box that scrolls sideways when the table is wider than the page.
// `image`: where an image the document names by a relative path loads from, by its file name (a
// file handed beside it, P5-7); undefined leaves it as written. `missing`: the words for one that
// loads from nowhere (its path as written), drawn in its place; it showed as an empty 0×0 box and
// nothing said why (P5-R2-10).
export function renderMarkdown(
  source: string,
  image?: (name: string) => string | undefined,
  missing?: (path: string) => string,
): string {
  const html = blocks(source)
    .map(({ table, text, html }) => (table ? (html ?? '') : commonMark(text)))
    .join('')
    .replace(/<a href="([^"]*)"/g, '<a href="$1" target="_blank" rel="noopener noreferrer"');
  if (!image) return html;
  return html.replace(/<img src="([^"]*)"([^>]*)>/g, (whole, src: string, rest: string) => {
    // A URL with a scheme, or a path from the root, is not beside the document.
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('/') || src.startsWith('#'))
      return whole;
    const name = decodeName(src.split(/[?#]/)[0]?.split('/').at(-1) ?? '');
    const url = name ? image(name) : undefined;
    if (url) return `<img src="${url.replace(/"/g, '&quot;')}"${rest}>`;
    if (!missing) return whole;
    // Its alt is already escaped by micromark; the words are plain text, escaped here.
    const alt = /alt="([^"]*)"/.exec(rest)?.[1] ?? '';
    return `<span class="md-noimg" role="img" aria-label="${alt}">${escapeText(missing(decodeName(src)))}</span>`;
  });
}

// renderMarkdown for what a person or an agent typed as a note or a field, where a line break is
// meant: a list of links, one to a line, ran together into one line when a single newline read as a
// space. Each soft break inside a paragraph becomes a <br />; a hard break (two spaces or a
// backslash) already is one, and gets no second. Evidence documents keep renderMarkdown: their
// hard-wrapped paragraphs must flow.
export function renderLines(source: string): string {
  return softBreaks(renderMarkdown(source));
}

const softBreaks = (html: string) =>
  html.replace(/<p>([\s\S]*?)<\/p>/g, (_, inner: string) => {
    return `<p>${inner.replace(/(<br \/>)?\n/g, (whole, br?: string) => (br ? whole : '<br />\n'))}</p>`;
  });

// One block of an assistant's answer. Each is drawn on its own, so words that are still arriving
// redraw only the block that changed.
export type AnswerBlock =
  | { kind: 'html'; html: string }
  | { kind: 'code'; text: string }
  | { kind: 'diagram'; text: string; whole: boolean };

export type AnswerPage = {
  // The ids of this project's items: each one in the words opens the item.
  known: ReadonlySet<string>;
  // Where a picture of the project loads from, by its path inside the project.
  picture: (path: string) => string;
  // What a screen reader hears on the button that opens a picture large.
  open: (name: string) => string;
};

const TOP = new Set([
  'listOrdered',
  'listUnordered',
  'blockQuote',
  'content',
  'codeFenced',
  'codeIndented',
  'atxHeading',
  'setextHeading',
  'thematicBreak',
  'htmlFlow',
]);

// The source cut at its top-level blocks. A reference definition is read by blocks elsewhere, so a
// source that has one stays whole.
function topBlocks(source: string): { type: string; text: string }[] {
  const out: { type: string; text: string }[] = [];
  let depth = 0;
  let linked = false;
  for (const [kind, token] of eventsOf(source)) {
    if (token.type === 'definition') linked = true;
    if (!TOP.has(token.type)) continue;
    if (kind === 'exit') depth -= 1;
    else {
      if (depth === 0) {
        const from = source.lastIndexOf('\n', token.start.offset) + 1;
        out.push({ type: token.type, text: source.slice(from, token.end.offset) });
      }
      depth += 1;
    }
  }
  return linked ? [{ type: 'content', text: source }] : out;
}

const FENCED = /^[ \t]*(`{3,}|~{3,})[ \t]*([^\n]*)\n?([\s\S]*)$/;

function fenced(text: string): AnswerBlock | undefined {
  const [, fence, info = '', rest = ''] = FENCED.exec(text) ?? [];
  if (!fence) return undefined;
  const lines = rest.split('\n');
  const last = lines.at(-1)?.trim() ?? '';
  const whole = last.startsWith(fence) && [...last].every((char) => char === fence[0]);
  if (whole) lines.pop();
  const inside = lines.join('\n').replace(/\n+$/, '');
  return info.trim() === 'mermaid'
    ? { kind: 'diagram', text: inside, whole }
    : { kind: 'code', text: inside };
}

const unescapeText = (text: string) =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

// A path inside the project: no scheme (nor a drive letter), not from a root, never up.
export function projectPath(address: string): string | undefined {
  const path = decodeName(address);
  if (path === '' || /^[a-z][a-z0-9+.-]*:/i.test(path) || /^[/\\#?]/.test(path)) return undefined;
  return path.split(/[/\\]/).includes('..') ? undefined : path;
}

// The words of the HTML outside links, code and buttons: ids of items and bare web addresses are
// made to open, as in the plain words of the thread.
function linkWords(html: string, known: ReadonlySet<string>): string {
  let inside = 0;
  return html
    .split(/(<[^>]*>)/)
    .map((part, at) => {
      if (at % 2 === 1) {
        if (/^<(a|code|pre|button)[\s>]/.test(part)) inside += 1;
        else if (/^<\/(a|code|pre|button)>/.test(part)) inside -= 1;
        return part;
      }
      if (inside > 0) return part;
      return part
        .split(/(&quot;|&lt;|&gt;)/)
        .map((words, index) =>
          index % 2 === 1
            ? words
            : gluePunctuation(piecesOf(words, known))
                .map((node) => {
                  if (node.kind === 'text') return node.text;
                  if (node.kind === 'url') return outside(node.url, node.url);
                  return `<span class="hb-glue">${node.open ?? ''}<button type="button" class="hb-ref" data-item="${node.id}">${node.id}</button>${node.close ?? ''}</span>`;
                })
                .join(''),
        )
        .join('');
    })
    .join('');
}

const outside = (href: string, words: string) =>
  `<a href="${href}" target="_blank" rel="noopener noreferrer">${words}</a>`;

// Only a web or mail address is a link: a relative one would be a dead end inside Otea, so its words
// stay as words. A picture is drawn only when it is one of the project's; any other address is shown
// and never loaded.
function fenceAddresses(html: string, page: AnswerPage): string {
  return html
    .replace(/<a href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, (_, href: string, words: string) =>
      !/^(https?|mailto):/i.test(href)
        ? words
        : // A picture has a press of its own: the address stands beside it, never around it.
          words.includes('<img ')
          ? `${words} ${outside(href, href)}`
          : outside(href, words),
    )
    .replace(/<img src="([^"]*)" alt="([^"]*)"[^>]*>/g, (_, src: string, alt: string) => {
      const path = projectPath(unescapeText(src));
      if (path === undefined)
        return src === '' ? alt : `<code>${escapeText(decodeName(unescapeText(src)))}</code>`;
      const name = alt || escapeText(path.split(/[/\\]/).at(-1) ?? path);
      return `<button type="button" class="md-pic" data-picture aria-label="${escapeText(page.open(unescapeText(name)))}"><img src="${escapeText(page.picture(path))}" alt="${name}" loading="lazy"></button>`;
    });
}

// An assistant's Markdown as the blocks a page draws. Its raw HTML is escaped like any other.
export function answerBlocks(source: string, page: AnswerPage): AnswerBlock[] {
  return blocks(source).flatMap(({ table, text, html }): AnswerBlock[] => {
    const drawn = (raw: string): AnswerBlock => ({
      kind: 'html',
      html: linkWords(fenceAddresses(raw, page), page.known),
    });
    if (table) return [drawn(html ?? '')];
    return topBlocks(text).map(
      (block) =>
        (block.type === 'codeFenced' ? fenced(block.text) : undefined) ??
        drawn(softBreaks(commonMark(block.text))),
    );
  });
}

function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeName(text: string): string {
  try {
    return decodeURIComponent(text.replace(/&amp;/g, '&'));
  } catch {
    return text;
  }
}
