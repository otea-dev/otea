// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { pageOfDiff, parsedDiff } from '../../../../../src/core/diff-index.ts';
import { parsePlace, placeText } from '../../../../../src/core/note-place.ts';
import { type Mounted, mount, press, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { type ReviewApi, ReviewContext } from '../context.tsx';
import { partOf } from '../diagram-svg.ts';
import type { ReviewItem } from '../model.ts';
import { anchorFrom, placeFrom, type ReviewNote } from '../notes.ts';
import { CodeView } from './CodeView.tsx';
import { DataReview } from './DataView.tsx';
import { DiagramView } from './DiagramView.tsx';
import { ProseView } from './ProseView.tsx';

// The view fetches its canvas when first drawn: here before the tests, whose waits count turns of
// the event loop and would otherwise also count how long this machine takes to load it.
beforeAll(() => import('./DiagramLive.tsx'));

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

const file = (id: number, filename: string, kind: Evidence['kind']) =>
  ({ id, filename, kind, contentType: 'text/plain', size: 1, sha256: `${id}` }) as Evidence;

// A file never changes under its address, so each test has files of its own: odd ids are of the
// round before, even ones of this round.
let ids = 0;
let last = { before: 0, after: 0 };

function itemOf(filename: string, kind: Evidence['kind'], change: ReviewItem['kind']) {
  ids += 2;
  last = { before: ids - 1, after: ids };
  return {
    key: 'k',
    kind: change,
    title: filename,
    after: file(last.after, filename, kind),
    before: file(last.before, filename, kind),
    change: 'changed',
    round: 2,
    priorRound: 1,
  } as ReviewItem;
}

// The two rounds of a file, answered as the server does.
function serve(before: string, after: string) {
  vi.stubGlobal('fetch', async (url: string) => {
    const text = Number(/evidence\/(\d+)/.exec(url)?.[1]) % 2 === 0 ? after : before;
    const q = new URLSearchParams(url.split('?')[1]);
    if (q.get('format') !== 'json') return new Response(text);
    return Response.json(
      pageOfDiff(parsedDiff(text), undefined, {
        from: Number(q.get('from')),
        limit: Number(q.get('limit')),
        hunks: q.get('hunks') !== '0',
      }),
    );
  });
}

const pinned: unknown[] = [];
// The files the views say are drawn on the screen now.
const onScreen: number[] = [];
const showing = (id: number) => {
  onScreen.push(id);
  return () => {
    onScreen.splice(onScreen.indexOf(id), 1);
  };
};
// The size each view last said of its file, as the rail shows it.
let sized = '';
function draw(node: React.ReactNode, notes: ReviewNote[] = []) {
  sized = '';
  const api: ReviewApi = {
    phone: false,
    pin: (_, __, anchor) => pinned.push(anchor),
    notesOf: () => notes,
    draft: null,
    showing,
    size: (_, label) => {
      sized = label;
    },
    renderFile: () => null,
    focus: null,
  };
  page = mount(<ReviewContext.Provider value={api}>{node}</ReviewContext.Provider>);
  return page.root;
}

// Waits for the fact itself: a number of turns was a time limit in disguise, and a loaded macOS
// runner drew the diagrams after it. The deadline only says it never came (the assertion after it
// then says what is missing), and ends before the test's own limit.
vi.setConfig({ testTimeout: 30_000 });
const until = async (ready: () => unknown) => {
  const deadline = Date.now() + 4_000;
  while (!ready() && Date.now() < deadline) await settle();
};
const text = (root: HTMLElement) => root.textContent ?? '';
const button = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === label);

const key = async (el: Element | null | undefined, name: string) => {
  await act(async () => {
    el?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  });
  await settle();
};

const diffFile = (path: string, line: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n keep\n+${line}\n`;

describe('the code view', () => {
  it('opens only what is new since the round before and says what it folded', async () => {
    serve(
      diffFile('a.js', 'const a = 1;') + diffFile('b.js', 'const b = 1;'),
      diffFile('a.js', 'const a = 1;') + diffFile('b.js', 'const b = 2;'),
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('const b = 2;'));
    expect(text(root)).toContain('1 file same as in round 1');
    expect(text(root)).not.toContain('const a = 1;');
  });

  // Ten files of a thousand lines: the fourth was reached by scrolling through the three before.
  it('lists its files with their lines from «N files», and opens the one picked', async () => {
    serve(
      diffFile('a.js', 'const a = 0;') + diffFile('yarn.lock', 'const b = 0;'),
      diffFile('a.js', 'const a = 1;') + diffFile('yarn.lock', 'const b = 1;'),
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => root.querySelector('.rv-filelist'));
    await act(async () => root.querySelector<HTMLButtonElement>('.rv-filelist')?.click());
    const listed = [...document.querySelectorAll<HTMLElement>('.rv-filepop .mi')];
    expect(listed.map((one) => one.textContent)).toEqual(['a.js+1−0', 'yarn.lock+1−0']);
    const lock = () => root.querySelector('.rv-file[aria-label="yarn.lock"]');
    expect(lock()?.getAttribute('data-open')).toBeNull();
    const to = vi.fn();
    Element.prototype.scrollIntoView = to;
    await act(async () => listed[1]?.click());
    await until(() => lock()?.getAttribute('data-open') === 'true');
    expect(lock()?.getAttribute('data-open')).toBe('true');
    // Put back again after the layout has had a frame to move it.
    await until(() => to.mock.contexts.filter((el) => el === lock()).length > 1);
    expect(to.mock.contexts.filter((el) => el === lock()).length).toBeGreaterThan(1);
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it('keeps a note of the round before and says its place changed', async () => {
    serve(diffFile('a.js', 'const a = 1;'), diffFile('a.js', 'const a = 2;'));
    const note: ReviewNote = {
      id: 1,
      item: 'k',
      evidence: 1,
      text: 'why one?',
      pending: false,
      anchor: { t: 'lines', file: 'a.js', line: 2, side: 'new', quote: 'const a = 1;' },
    };
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />, [note]);
    await until(() => text(root).includes('This place changed'));
    expect(text(root)).toContain('This place changed');
    expect(text(root)).toContain('why one?');
  });

  it('shows a note of the round before whose file is folded as unchanged', async () => {
    const same = diffFile('a.js', 'const a = 1;');
    serve(same + diffFile('b.js', 'const b = 1;'), same + diffFile('b.js', 'const b = 2;'));
    const note: ReviewNote = {
      id: 1,
      item: 'k',
      evidence: 1,
      text: 'rename it',
      pending: false,
      anchor: { t: 'lines', file: 'a.js', line: 2, side: 'new', quote: 'const a = 1;' },
    };
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />, [note]);
    await until(
      () => text(root).includes('same as in round 1') && text(root).includes('rename it'),
    );
    expect(text(root)).toContain('rename it');
    expect(text(root)).not.toContain('This place changed');
  });

  const earlier = (text: string, anchor: ReviewNote['anchor']): ReviewNote => ({
    id: 1,
    item: 'k',
    evidence: 1,
    text,
    anchor,
    pending: false,
  });

  it('says the round a note was written on, not only the one before', async () => {
    serve(diffFile('a.js', 'ignored()'), diffFile('a.js', 'ignored()'));
    const note: ReviewNote = {
      ...earlier('still there', {
        t: 'lines',
        file: 'a.js',
        line: 2,
        side: 'new',
        quote: 'ignored()',
      }),
      round: 1,
    };
    const item = { ...itemOf('c.diff', 'diff', 'code'), round: 3, priorRound: 2 };
    const root = draw(<CodeView item={item} />, [note]);
    await until(() => text(root).includes('still there'));
    expect(text(root)).toContain('Note of round 1');
    expect(text(root)).not.toContain('Note of round 2');
  });

  it('shows a note of the round before on a change that did not move', async () => {
    const hunks = (second: string) =>
      `diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1,2 @@\n one\n+ignored()\n@@ -40 +41,2 @@\n forty\n+${second}\n`;
    serve(hunks('old()'), hunks('new()'));
    const note = earlier('you ignored this', {
      t: 'lines',
      file: 'a.js',
      line: 2,
      side: 'new',
      quote: 'ignored()',
    });
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />, [note]);
    await until(() => root.querySelector('[data-note="1"]'));
    expect(root.querySelector('[data-note="1"]')?.textContent).toContain('you ignored this');
    expect(text(root)).toContain('ignored()');
    expect(root.querySelector('.rv-stale')?.textContent).toContain('you ignored this');
  });

  const binary = (path: string, blob: string) =>
    `diff --git a/${path} b/${path}\nindex 1111111..${blob} 100644\nBinary files a/${path} and b/${path} differ\n`;

  it('folds a binary file with the same blobs, and says one with others changed', async () => {
    serve(
      binary('kept.png', '2222222') + binary('new.png', '2222222'),
      binary('kept.png', '2222222') + binary('new.png', '3333333'),
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('1 file same as in round 1'));
    expect(text(root)).not.toContain('kept.png');
    const tags = [...root.querySelectorAll('.rv-file header .rv-tag')].map((e) => e.textContent);
    expect(tags).toContain('changed');
    expect(tags).not.toContain('Not checked against round 1');
  });

  it('says that a file is now executable, or no longer is', async () => {
    const mode = (path: string, from: string, to: string) =>
      `diff --git a/${path} b/${path}\nold mode ${from}\nnew mode ${to}\n`;
    serve(
      diffFile('a.js', 'x'),
      mode('run.sh', '100644', '100755') + mode('stop.sh', '100755', '100644'),
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('stop.sh'));
    const tagsOf = (path: string) =>
      root.querySelector(`[aria-label="${path}"] header`)?.textContent;
    expect(tagsOf('run.sh')).toContain('Now executable');
    expect(tagsOf('stop.sh')).toContain('No longer executable');
  });

  it('says a mode the round before had and this one dropped', async () => {
    const file = (modes: string) =>
      `diff --git a/run.sh b/run.sh\n${modes}--- a/run.sh\n+++ b/run.sh\n@@ -1 +1 @@\n-a\n+b\n`;
    serve(
      file('old mode 100644\nnew mode 100755\nindex 1111111..2222222\n'),
      file('index 1111111..2222222 100644\n'),
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('No longer executable'));
    expect(text(root)).toContain('No longer executable');
  });

  it('keeps a file it cannot compare in sight and says so', async () => {
    // Written by hand: no ids to compare.
    const bare =
      'diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n';
    serve(bare, bare);
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('logo.png'));
    expect(text(root)).toContain('Not checked against round 1');
    expect(text(root)).not.toContain('same as in round 1');
  });

  it('lists what no longer changes since the round before', async () => {
    serve(
      diffFile('a.js', 'const a = 1;') + diffFile('gone.js', 'const g = 1;'),
      diffFile('a.js', 'const a = 1;'),
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('No longer changed'));
    expect(root.querySelector('.rv-gone')?.textContent).toContain('gone.js');
  });

  it('folds a very long added line, and says it is folded', async () => {
    serve(diffFile('a.js', 'short'), diffFile('a.js', 'x'.repeat(1500)));
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('Very long line'));
    const fold = () => root.querySelector('.rv-fold')?.getAttribute('aria-expanded');
    expect(fold()).toBe('false');
    await press(button(root, 'Show'));
    await until(() => text(root).includes('xxxx'));
    expect(fold()).toBe('true');
  });

  it('says to a screen reader which lines were added and removed', async () => {
    serve(
      diffFile('a.js', 'x'),
      'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-was\n+now\n',
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('now'));
    const hidden = [...root.querySelectorAll('.rv-ln .visually-hidden')].map((e) => e.textContent);
    expect(hidden).toEqual(['Removed: ', 'Added: ']);
  });

  it('lays the two sides apart and notes a line of the old one', async () => {
    serve(
      diffFile('a.js', 'x'),
      'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-was here\n+is here\n',
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('is here'));
    await press(button(root, 'Split'));
    const sides = [...root.querySelectorAll('.rv-srow > .rv-ln')];
    expect(sides.map((s) => s.getAttribute('data-kind'))).toEqual(['del', 'add']);
    await press(root.querySelector('[aria-label="Choose line 1 (before)"]'));
    await press(button(root, 'Note line 1'));
    expect(pinned.at(-1)).toMatchObject({ t: 'lines', side: 'old', quote: 'was here' });
  });

  it('moves between lines with the arrows and notes with the keyboard', async () => {
    serve(diffFile('a.js', 'x'), diffFile('a.js', 'const a = 2;'));
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => root.querySelector('[data-pick]'));
    const picks = [...root.querySelectorAll<HTMLButtonElement>('[data-pick]')];
    expect(picks.map((p) => p.tabIndex)).toEqual([0, -1]);
    picks[0]?.focus();
    await key(picks[0], 'ArrowDown');
    expect(document.activeElement).toBe(picks[1]);
    await press(picks[1]);
    await press(button(root, 'Note line 2'));
    expect(pinned.at(-1)).toMatchObject({ line: 2, quote: 'const a = 2;' });
  });

  it('writes a note on the line that is pressed', async () => {
    serve(diffFile('a.js', 'const a = 1;'), diffFile('a.js', 'const a = 2;'));
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => root.querySelector('[aria-label="Choose line 2"]'));
    await press(root.querySelector('[aria-label="Choose line 2"]'));
    await press(button(root, 'Note line 2'));
    expect(pinned.at(-1)).toEqual({
      t: 'lines',
      file: 'a.js',
      line: 2,
      side: 'new',
      quote: 'const a = 2;',
    });
  });
});

describe('the data view', () => {
  const csv = (value: string) =>
    `id,name,qty\n${Array.from({ length: 50_000 }, (_, i) => `${i},item ${i},${i === 7 ? value : 1}`).join('\n')}\n`;

  it('draws only the rows in sight of a table of 50 000', async () => {
    serve(csv('1'), csv('2'));
    const root = draw(<DataReview item={itemOf('t.csv', 'file', 'data')} />);
    await until(() => root.querySelector('table'));
    // Only what changed, at first; then every row, still a screenful.
    expect(root.querySelectorAll('tbody tr.rv-tr')).toHaveLength(1);
    await press(button(root, 'All rows'));
    const drawn = root.querySelectorAll('tbody tr.rv-tr').length;
    expect(drawn).toBeGreaterThan(10);
    expect(drawn).toBeLessThan(80);
    expect(root.querySelector('table')?.getAttribute('aria-rowcount')).toBe('50001');
  });

  it('keeps a note of the round before on a cell that changed', async () => {
    serve(csv('1'), csv('2'));
    const note: ReviewNote = {
      id: 1,
      item: 'k',
      evidence: 1,
      text: 'too few',
      pending: false,
      anchor: { t: 'cell', row: '7', col: 'qty', value: '1' },
    };
    const root = draw(<DataReview item={itemOf('t.csv', 'file', 'data')} />, [note]);
    await until(() => text(root).includes('too few'));
    expect(text(root)).toContain('This place changed');
  });
});

describe('the data view with the keyboard and a screen reader', () => {
  const rows = (v: string) => `id,name,qty\n1,${'long '.repeat(30)}end,${v}\n2,two,1\n`;

  it('says before and now, walks the cells and shows the focused one whole', async () => {
    serve(rows('1'), rows('9'));
    const root = draw(<DataReview item={itemOf('t.csv', 'file', 'data')} />);
    await until(() => root.querySelector('[data-at="0:0"]'));
    const changed = root.querySelector('[data-at="0:2"]');
    expect(
      [...(changed?.querySelectorAll('.visually-hidden') ?? [])].map((e) => e.textContent),
    ).toEqual(['Before: ', 'Now: ']);
    const first = root.querySelector<HTMLButtonElement>('[data-at="0:0"]');
    await act(async () => first?.focus());
    await key(first, 'ArrowRight');
    expect(document.activeElement?.getAttribute('data-at')).toBe('0:1');
    const whole = root.querySelector('.rv-picked-v');
    expect(whole?.textContent).toContain('end');
    expect(whole?.getAttribute('tabindex')).toBe('0');
    // Enter on a cell writes the note.
    await press(document.activeElement);
    expect(pinned.at(-1)).toMatchObject({ t: 'cell', row: '1', col: 'name' });
  });

  it('says what each JSON change is, and opens a branch with the arrows', async () => {
    serve('{"a":1,"gone":2,"same":{"k":1}}', '{"a":3,"new":4,"same":{"k":1}}');
    const root = draw(<DataReview item={itemOf('t.json', 'file', 'data')} />);
    await until(() => root.querySelector('.rv-tree'));
    const said = [...root.querySelectorAll('.rv-changes li')].map((li) =>
      [...li.querySelectorAll('.visually-hidden')].map((e) => e.textContent).join(''),
    );
    expect(said).toEqual(['Before: Now: ', 'Added: ', 'Removed: ']);
    expect(root.querySelector('.rv-jl[data-status="add"] .visually-hidden')?.textContent).toBe(
      'Added: ',
    );
    const folded = [...root.querySelectorAll<HTMLButtonElement>('.rv-jbtn')].find((b) =>
      b.textContent?.includes('same'),
    );
    await act(async () => folded?.focus());
    await key(folded, 'ArrowRight');
    await until(() => text(root).includes('"k"'));
    expect(text(root)).toContain('"k"');
  });

  it('says which round is not valid JSON', async () => {
    serve('{', '{"a":1}');
    const root = draw(<DataReview item={itemOf('t.json', 'file', 'data')} />);
    await until(() => text(root).includes('not valid'));
    expect(text(root)).toContain('The JSON of round 1 is not valid');
  });
});

describe('the prose view', () => {
  const blockOf = (root: HTMLElement, words: string) =>
    [...root.querySelectorAll<HTMLElement>('.rv-block')].find((b) =>
      b.textContent?.includes(words),
    );

  it('gives a removed paragraph a place of its own for a note', async () => {
    serve('Intro.\n\nThis one leaves.\n\nThe end.', 'Intro.\n\nThe end.');
    const root = draw(<ProseView item={itemOf('d.md', 'file', 'prose')} />);
    await until(() => text(root).includes('This one leaves.'));
    await press(blockOf(root, 'leaves')?.querySelector('.rv-plus'));
    expect(pinned.at(-1)).toMatchObject({ t: 'text', quote: 'This one leaves.' });
  });

  it('shows a note on a removed paragraph under it, not under the next one', async () => {
    serve('Intro.\n\nThis one leaves.\n\nThe end.', 'Intro.\n\nThe end.');
    const note: ReviewNote = {
      id: 1,
      item: 'k',
      evidence: 1,
      text: 'keep it',
      pending: false,
      anchor: { t: 'text', block: 1, quote: 'This one leaves.' },
    };
    const root = draw(<ProseView item={itemOf('d.md', 'file', 'prose')} />, [note]);
    await until(() => text(root).includes('keep it'));
    expect(blockOf(root, 'This one leaves.')?.textContent).toContain('keep it');
    expect(blockOf(root, 'The end.')?.textContent).not.toContain('keep it');
    // And at the top, where it is in sight whatever the view hides.
    await press(button(root, 'Clean'));
    expect(root.querySelector('.rv-datanotes')?.textContent).toContain('keep it');
  });

  it('leaves the deleted words out of what is selected', async () => {
    serve('We ship two red pears today.', 'We ship two green plums today.');
    const root = draw(<ProseView item={itemOf('d.md', 'file', 'prose')} />);
    await until(() => root.querySelector('.rv-doc ins'));
    const paragraph = root.querySelector('.rv-md p') as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    await act(async () => {
      paragraph.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await press(button(root, 'Note the selection'));
    expect(pinned.at(-1)).toMatchObject({ quote: 'We ship two green plums today.' });
  });

  it('never says 0 % when something changed', async () => {
    const long = 'word '.repeat(600);
    serve(`${long}one.`, `${long}two.`);
    const root = draw(<ProseView item={itemOf('d.md', 'file', 'prose')} />);
    await until(() => root.querySelector('.rv-doc ins'));
    expect(text(root)).toContain('<1 % of the words changed');
  });

  it('says so when only what it does not draw changed', async () => {
    serve('[x]: /a\n\nSame words.', '[x]: /b\n\nSame words.');
    const root = draw(<ProseView item={itemOf('d.md', 'file', 'prose')} />);
    await until(() => text(root).includes('Same words.'));
    expect(text(root)).toContain('Only what this view does not show changed');
  });

  it('marks the change inside the list and hides it in the clean view', async () => {
    serve('- one apple\n- two pears\n', '- one apple\n- two plums\n');
    const root = draw(<ProseView item={itemOf('d.md', 'file', 'prose')} />);
    await until(() => root.querySelector('li ins'));
    // With the word a screen reader hears.
    expect(root.querySelector('li del')?.textContent).toBe('Removed: pears');
    await press(button(root, 'Clean'));
    expect(root.querySelector('li del')).toBeNull();
    expect(text(root)).toContain('two plums');
  });
});

describe('what counts as drawn, so it can be seen', () => {
  // Each with the two rounds of its file and a word only the content of this one has.
  const views = [
    ['code', 'c.diff', 'diff', 'code', CodeView, diffFile('a.js', 'was'), 'bravo'],
    ['prose', 'd.md', 'file', 'prose', ProseView, 'Alpha stays.\n\nwas', 'bravo'],
    ['data', 't.csv', 'file', 'data', DataReview, 'id,n\n1,was\n', 'bravo'],
  ] as const;

  for (const [name, filename, kind, change, View, content, word] of views) {
    it(`holds the ${name} file only once its content is on the screen`, async () => {
      serve(content, content.replace('was', word));
      const item = itemOf(filename, kind, change);
      const root = draw(<View item={item} />);
      expect(onScreen).toEqual([]);
      await until(() => text(root).includes(word));
      await settle();
      expect(onScreen).toEqual([item.after.id]);
      page?.unmount();
      page = undefined;
      expect(onScreen).toEqual([]);
    });

    it(`says a ${name} file cannot be read, and never holds it`, async () => {
      vi.stubGlobal('fetch', async () => new Response('gone', { status: 404 }));
      const root = draw(<View item={itemOf(filename, kind, change)} />);
      await until(() => !text(root).includes('Opening'));
      expect(text(root)).toContain('Could not open it');
      expect(onScreen).toEqual([]);
    });
  }

  it('does not hold a diff whose lines could not be read', async () => {
    const one = diffFile('a.js', 'const a = 2;');
    vi.stubGlobal('fetch', async (url: string) => {
      const q = new URLSearchParams(url.split('?')[1]);
      // The list of its files is read; the lines of them never are.
      if (q.get('hunks') !== '0') return new Response('gone', { status: 500 });
      return Response.json(
        pageOfDiff(parsedDiff(one), undefined, { from: 0, limit: 100, hunks: false }),
      );
    });
    const item = itemOf('c.diff', 'diff', 'code');
    delete item.before;
    const root = draw(<CodeView item={item} />);
    await until(() => text(root).includes('Could not open it'));
    await settle();
    expect(onScreen).toEqual([]);
  });
});

describe('what a view says of a file is true and reads well', () => {
  it('counts the changes of a JSON in words, and an array folded by its elements', async () => {
    serve('{"a":1,"b":2,"days":[2,4]}', '{"a":3,"b":5,"days":[2,4]}');
    const root = draw(<DataReview item={itemOf('t.json', 'file', 'data')} />);
    await until(() => sized);
    expect(sized).toBe('2 values changed');
    expect(text(root)).toContain('2 elements unchanged');
  });

  // The round before was freed: there is nothing to set it against, and it is still no new file.
  for (const [name, filename, View, content] of [
    ['prose', 'd.md', ProseView, 'Some words.'],
    ['JSON', 't.json', DataReview, '{"a":1}'],
  ] as const) {
    it(`never calls a changed ${name} file new for want of the one before`, async () => {
      serve(content, content);
      const item = itemOf(filename, 'file', name === 'prose' ? 'prose' : 'data');
      delete item.before;
      item.beforeFreed = true;
      const root = draw(<View item={item} />);
      await until(() => text(root).includes(name === 'prose' ? 'Some words.' : '"a"'));
      expect(root.querySelector('.rv-sum')?.textContent ?? '').not.toContain('new');
      expect(sized).toBe('the earlier version was freed');
    });
  }
});

// An anchor as the server keeps it (typed, trimmed and cut), and as the review reads it back.
const kept = (anchor: unknown): ReviewNote['anchor'] => {
  const rounds = { round: 2, priorRound: 1 };
  const parsed = parsePlace(placeFrom(anchor as ReviewNote['anchor'], rounds));
  if (!('place' in parsed)) throw new Error(parsed.error);
  return anchorFrom(parsed.place, rounds);
};

// A note of round 1, on the file of that round.
const past = (anchor: ReviewNote['anchor'], words = 'do it again'): ReviewNote => ({
  id: 1,
  item: 'k',
  evidence: 1,
  text: words,
  anchor,
  pending: false,
  earlier: true,
  round: 1,
});

const said = (root: HTMLElement) => root.querySelector('.rv-noterow')?.textContent ?? '';

// A diff whose list of files is read and whose lines never are.
function linesUnread(diff: string) {
  vi.stubGlobal('fetch', async (url: string) => {
    const q = new URLSearchParams(url.split('?')[1]);
    if (q.get('hunks') !== '0') return new Response('gone', { status: 500 });
    return Response.json(
      pageOfDiff(parsedDiff(diff), undefined, { from: 0, limit: 100, hunks: false }),
    );
  });
}

describe('a note of the round before on a file handed in whole', () => {
  const source = `${Array.from({ length: 40 }, (_, i) => `const v${i + 1} = ${i + 1};`).join('\n')}\n`;

  it('finds its line far from every change, unchanged, and draws it there', async () => {
    serve(source, source.replace('const v2 = 2;', 'const v2 = 20;'));
    const note = past(
      kept({ t: 'lines', file: 'a.js', line: 30, side: 'new', quote: 'const v30 = 30;' }),
    );
    const root = draw(<CodeView item={itemOf('a.js', 'file', 'code')} />, [note]);
    await until(() => root.querySelector('[data-note="1"]'));
    await settle();
    expect(root.querySelector('[data-note="1"]')).not.toBeNull();
    expect(text(root)).toContain('const v30 = 30;');
    expect(text(root)).not.toContain('This place changed');
  });
});

describe('a note on a long indented line', () => {
  it('knows the line again as the server keeps its quote', async () => {
    const long = `        const message = '${'word '.repeat(60)}';`;
    serve(diffFile('a.js', long), diffFile('a.js', long));
    const first = itemOf('c.diff', 'diff', 'code');
    delete first.before;
    const root = draw(<CodeView item={first} />);
    await until(() => root.querySelector('button[data-pick]'));
    await press([...root.querySelectorAll('button[data-pick]')].at(-1));
    await press(button(root, 'Note line 2'));
    const anchor = kept(pinned.at(-1));
    page?.unmount();
    page = undefined;
    serve(diffFile('a.js', long), diffFile('a.js', long));
    const again = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />, [past(anchor)]);
    await until(() => said(again).includes('do it again'));
    await settle();
    await settle();
    expect(text(again)).not.toContain('This place changed');
  });
});

describe('a note of the round before on the whole file', () => {
  for (const [name, filename, kind, change, View, content] of [
    ['code', 'c.diff', 'diff', 'code', CodeView, diffFile('a.js', 'was')],
    ['prose', 'd.md', 'file', 'prose', ProseView, 'Alpha stays.\n\nwas'],
    ['table', 't.csv', 'file', 'data', DataReview, 'id,n\n1,was\n'],
    ['JSON', 't.json', 'file', 'data', DataReview, '{"a":"was"}'],
  ] as const) {
    it(`is drawn above the ${name} file, with its round, and says the file changed`, async () => {
      serve(content, content.replace('was', 'now'));
      const root = draw(<View item={itemOf(filename, kind, change)} />, [
        past({ t: 'item' }, 'redo all of it'),
      ]);
      await until(() => said(root).includes('redo all of it'));
      expect(said(root)).toContain('Note of round 1');
      expect(said(root)).toContain('This place changed');
    });
  }
});

describe('what a diagram says of a note and of a freed earlier version', () => {
  const flow = 'flowchart LR\n  a[Start] --> b[Pay]\n';

  it('says the round of a note of before, and that its node is gone', async () => {
    serve(flow, 'flowchart LR\n  a[Start] --> c[Done]\n');
    const root = draw(<DiagramView item={itemOf('f.mmd', 'diagram', 'diagram')} />, [
      past({ t: 'node', node: 'Pay' }, 'slower'),
    ]);
    await until(() => said(root).includes('slower'));
    expect(said(root)).toContain('Note of round 1');
    expect(said(root)).toContain('This place changed');
  });

  it('never calls a changed diagram new for want of the one before', async () => {
    serve(flow, flow);
    const item = itemOf('f.mmd', 'diagram', 'diagram');
    delete item.before;
    item.beforeFreed = true;
    const root = draw(<DiagramView item={item} />);
    // The list of what changed, over the canvas.
    await until(() => root.querySelector('.dl-panel-body'));
    await settle();
    expect(root.querySelector('.dl-panel-body')?.textContent).not.toMatch(/\bnew\b|same/i);
    expect(sized).toBe('the earlier version was freed');
  });

  it('counts on a card as the canvas does: an arrow whose words changed is one change', async () => {
    serve(
      'flowchart LR\n  a[Start] -->|old| b[Pay]\n',
      'flowchart LR\n  a[Start] -->|new| b[Pay]\n',
    );
    const root = draw(<DiagramView item={itemOf('f.mmd', 'diagram', 'diagram')} compact />);
    await until(() => root.querySelectorAll('.rv-diag-changes li').length > 0);
    expect(root.querySelectorAll('.rv-diag-changes li')).toHaveLength(1);
    expect(sized).toBe('1 change');
  });

  it('counts on a card a box that only got another id as the same box', async () => {
    serve(
      'flowchart LR\n  a[API] --> db[Database]\n',
      'flowchart LR\n  a[API] --> store[Database]\n  a --> q[Queue]\n',
    );
    const root = draw(<DiagramView item={itemOf('f.mmd', 'diagram', 'diagram')} compact />);
    await until(() => root.querySelectorAll('.rv-diag-changes li').length > 0);
    // The queue and its arrow; the database is neither removed nor added.
    expect(sized).toBe('2 changes');
    expect(root.querySelector('.rv-diag-changes')?.textContent).not.toContain('Database');
  });

  it('says on a card that a diagram was called otherwise before', async () => {
    serve(flow, 'flowchart LR\n  a[Start] --> b[Pay]\n  b --> c[Done]\n');
    const item = itemOf('f.mmd', 'diagram', 'diagram');
    item.before = { ...item.before!, filename: 'old.mmd' };
    const root = draw(<DiagramView item={item} compact />);
    await until(() => root.querySelectorAll('.rv-diag-changes li').length > 0);
    expect(root.textContent).toContain('Was called old.mmd before');
  });

  it('says on a card what a proposal asks for, and marks no untouched box as changed', async () => {
    serve(flow, flow);
    const proposal = { op: 'remove', node: 'b', name: 'Pay' } as const;
    const root = draw(<DiagramView item={itemOf('f.mmd', 'diagram', 'diagram')} compact />, [
      past({ t: 'proposal', proposal }, ''),
    ]);
    await until(() => root.querySelector('.rv-diag-changes'));
    await settle();
    expect(said(root)).toContain('Remove the box Pay');
    expect(said(root)).not.toContain('This place changed');
  });

  // Forty boxes one after another: far wider than a card.
  const long = `flowchart LR\n${Array.from({ length: 39 }, (_, i) => `  n${i} --> n${i + 1}`).join('\n')}\n`;

  it('says a card shows a part of a diagram too wide to be read there, and only then', async () => {
    serve(long, long);
    let root = draw(<DiagramView item={itemOf('f.mmd', 'diagram', 'diagram')} compact />);
    await until(() => said(root).includes('A part of it: 40 boxes in all'));
    page?.unmount();
    serve(flow, flow);
    root = draw(<DiagramView item={itemOf('f.mmd', 'diagram', 'diagram')} compact />);
    await until(() => root.querySelector('.rv-diag-changes'));
    await settle();
    expect(said(root)).not.toContain('A part of it');
  });
});

describe('the part of a wide diagram a card draws', () => {
  const box = (id: string, x: number) => ({ id, title: id, x, y: 16, w: 96, h: 40 });
  const drawing = {
    width: 4000,
    height: 72,
    nodes: [box('a', 16), box('b', 2000), box('c', 3800)],
    edges: [{ from: 'a', to: 'b' }],
  } as unknown as Parameters<typeof partOf>[0];
  const holds = (at: string[], x: number) => {
    const part = partOf(drawing, at, 350);
    return !!part && x >= part.x && x + 96 <= part.x + part.w;
  };

  it('holds what changed, and the start of the flow when nothing did', () => {
    expect(holds(['b'], 2000)).toBe(true);
    expect(holds(['c'], 3800)).toBe(true);
    expect(holds([], 16)).toBe(true);
    // Read at about 11 px: 350 px of a card are at most 500 of the drawing.
    expect(partOf(drawing, [], 350)?.w).toBeCloseTo(500);
    expect(partOf({ ...drawing, width: 400 }, [], 350)).toBeUndefined();
  });
});

// git writes a change of type (a file become a link) as two entries of the same path.
const typeChange = (target: string) =>
  `diff --git a/link b/link\ndeleted file mode 100644\nindex 1111111..0000000\n--- a/link\n+++ /dev/null\n@@ -1 +0,0 @@\n-old words\ndiff --git a/link b/link\nnew file mode 120000\nindex 0000000..2222222\n--- /dev/null\n+++ b/link\n@@ -0,0 +1 @@\n+${target}\n`;

describe('the files of a diff the code view cannot take as they come', () => {
  it('reads two entries of one path as one file, the same when both are', async () => {
    serve(typeChange('there'), typeChange('there'));
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('same as in round 1'));
    expect(text(root)).toContain('1 file same as in round 1');
  });

  it('says a binary file was deleted', async () => {
    const gone =
      'diff --git a/i.png b/i.png\ndeleted file mode 100644\nindex 1111111..0000000\nBinary files a/i.png and /dev/null differ\n';
    serve(gone, gone);
    const item = itemOf('c.diff', 'diff', 'code');
    delete item.before;
    const root = draw(<CodeView item={item} />);
    await until(() => root.querySelector('.rv-file'));
    expect(root.querySelector('.rv-file header')?.textContent).toContain('deleted file');
    expect(root.querySelector('.rv-file header')?.textContent).toContain('binary file');
  });

  it('does not count the diff as seen for closing the file that could not be read', async () => {
    linesUnread(diffFile('a.js', 'const a = 2;'));
    const item = itemOf('c.diff', 'diff', 'code');
    delete item.before;
    const root = draw(<CodeView item={item} />);
    await until(() => text(root).includes('Could not open it'));
    await press(root.querySelector('.rv-fold'));
    await settle();
    expect(text(root)).not.toContain('Could not open it');
    expect(onScreen).toEqual([]);
  });

  it('says a note whose file could not be read was not checked', async () => {
    linesUnread(diffFile('a.js', 'const a = 2;'));
    const note = past(
      kept({ t: 'lines', file: 'a.js', line: 2, side: 'new', quote: 'const a = 2;' }),
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />, [note]);
    await until(() => said(root).includes('Not checked'));
    expect(said(root)).toContain('Not checked');
    expect(said(root)).not.toContain('This place changed');
  });
});

describe('a note on a paragraph that was removed', () => {
  it('tells the agent it was removed, and stays unchanged while it is gone', async () => {
    serve('Intro.\n\nThis one leaves.\n\nThe end.', 'Intro.\n\nThe end.');
    const root = draw(<ProseView item={itemOf('d.md', 'file', 'prose')} />);
    await until(() => text(root).includes('This one leaves.'));
    await press(root.querySelector('[data-removed] .rv-plus'));
    const anchor = kept(pinned.at(-1));
    const place = placeFrom(anchor, { round: 2, priorRound: 1 });
    expect(placeText(place)).toContain('removed');
    page?.unmount();
    page = undefined;
    serve('Intro.\n\nThe end.', 'Intro.\n\nThe end, later.');
    const next = draw(<ProseView item={itemOf('d.md', 'file', 'prose')} />, [past(anchor)]);
    await until(() => said(next).includes('do it again'));
    expect(text(next)).not.toContain('This place changed');
  });
});

describe('the whole value of a cell', () => {
  it('is not read out again at every cell the person moves to', async () => {
    serve('id,n\n1,2\n', 'id,n\n1,3\n');
    const root = draw(<DataReview item={itemOf('t.csv', 'file', 'data')} />);
    await until(() => root.querySelector('.rv-cell'));
    // A tap, which chooses the cell (Enter writes a note instead).
    await act(async () => {
      root
        .querySelector('.rv-cell')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    const panel = root.querySelector('.rv-picked-v');
    expect(panel).not.toBeNull();
    expect(panel?.closest('[role="status"], [aria-live]')).toBeNull();
  });
});
