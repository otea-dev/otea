// What a picture of the docs must never carry: the person's own name, e-mail, folders or computer. The
// scenes run over a throwaway home and a made-up project, so nothing of the sort should be on a page;
// this reads the page's text (and its tooltips, labels and links) before each picture is taken and
// stops the run when something does, so a leak is never found by looking at the pictures afterwards.
import { homedir, hostname, tmpdir, userInfo } from 'node:os';

function names() {
  const found = new Set();
  const add = (v) => {
    if (typeof v === 'string' && v.length >= 3) found.add(v.toLowerCase());
  };
  try {
    add(userInfo().username);
  } catch {
    // no user to name
  }
  add(hostname());
  for (const folder of [homedir(), tmpdir()]) {
    add(folder);
    add(folder.replaceAll('\\', '/'));
  }
  return [...found];
}

// A regular expression for each kind of thing that is personal wherever it appears.
const SHAPES = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/, 'an e-mail address'],
  [/\b[a-z]:[\\/](users|documents and settings)[\\/]/i, "a Windows user's folder"],
  [/\/(home|users)\/[\w.-]+\//i, "a user's folder"],
  [/\bAppData\b/, 'an AppData folder'],
  [/\botea-(demo|scene|g3)-/i, 'a throwaway folder'],
];

// What the page says of itself, read in the page: visible text, and the words in tooltips, labels,
// alternative texts, titles and addresses that a screen reader or a hover would say.
function readPage() {
  const parts = [document.body.textContent ?? ''];
  for (const el of document.querySelectorAll(
    '[data-tip],[aria-label],[title],[alt],[href],[src]',
  )) {
    for (const a of ['data-tip', 'aria-label', 'title', 'alt', 'href']) {
      const v = el.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  return parts.join('\n');
}

export function personal(text) {
  const low = text.toLowerCase();
  const hits = [];
  for (const name of names()) if (low.includes(name)) hits.push(`«${name}»`);
  for (const [re, what] of SHAPES) if (re.test(text)) hits.push(what);
  return hits;
}

// Throws when the page carries something personal; `what` names the picture about to be taken.
export async function assertImpersonal(page, what) {
  const text = await page.evaluate(readPage);
  const hits = personal(text);
  if (hits.length) throw new Error(`${what}: the page carries ${hits.join(', ')}`);
}
