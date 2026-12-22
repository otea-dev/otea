// What a version brings, in words for people: one file per version in the repository
// (`whats-new/<version>.json`), read by the release check, packed with the app and attached to the
// GitHub Release. This is the one reading of it: plain text with a fixed shape and limits, never
// HTML. What comes from the network goes through `readNotes` before anything draws it, and a text
// that does not fit says so (`reason`) instead of being cut or half shown.
//
// Only erasable syntax and no imports: the release script runs this file as it is, with node.

export const LANGS = ['en', 'es'] as const;
export type NotesLang = (typeof LANGS)[number];

export type Words = {
  // The version's headline, a few words.
  title: string;
  // 1 to 5 things that are new, each a name and a sentence.
  news: { title: string; text: string }[];
  // What was fixed, a line each.
  fixes: string[];
};

export type Notes = {
  version: string;
  // The day it came out, `YYYY-MM-DD`.
  date: string;
  en: Words;
  es: Words;
};

export const LIMITS = {
  // The whole file, in bytes: far more than the text needs, far less than a page would be.
  bytes: 12_000,
  title: 60,
  news: 5,
  newsTitle: 60,
  newsText: 220,
  fixes: 8,
  fix: 140,
} as const;

export const VERSION = /^\d+\.\d+\.\d+$/;

// Is `a` older than `b`? Both are x.y.z (a prerelease suffix is not one: it does not match VERSION).
export function olderThan(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

// The versions whose words are in `folder` (`<version>.json`); none when it cannot be listed. `list`
// is node's readdirSync, passed in: this file imports nothing.
export function packedVersions(list: (folder: string) => string[], folder: string): string[] {
  try {
    return list(folder)
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length))
      .filter((version) => VERSION.test(version));
  } catch {
    return [];
  }
}

export type Read = { ok: true; notes: Notes } | { ok: false; reason: string };

const bad = (reason: string): Read => ({ ok: false, reason });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// One line of plain words: no markup, no line breaks, no control characters.
function line(value: unknown, max: number, where: string): string | undefined {
  if (typeof value !== 'string') return `${where} is not text`;
  const text = value.trim();
  if (text.length === 0) return `${where} is empty`;
  if (text.length > max) return `${where} is over ${max} characters`;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
  if (/[<>\u0000-\u001f\u007f]/.test(text)) return `${where} has markup or a control character`;
  return undefined;
}

function words(value: unknown, lang: string): Words | string {
  if (!isObject(value)) return `${lang} is missing`;
  const keys = Object.keys(value).sort().join();
  if (keys !== 'fixes,news,title') return `${lang} must have exactly title, news and fixes`;
  const title = line(value.title, LIMITS.title, `${lang}.title`);
  if (title) return title;
  const { news, fixes } = value;
  if (!Array.isArray(news) || news.length < 1 || news.length > LIMITS.news)
    return `${lang}.news must hold 1 to ${LIMITS.news} things`;
  if (!Array.isArray(fixes) || fixes.length > LIMITS.fixes)
    return `${lang}.fixes must hold at most ${LIMITS.fixes} lines`;
  for (const [i, each] of news.entries()) {
    if (!isObject(each) || Object.keys(each).sort().join() !== 'text,title')
      return `${lang}.news[${i}] must have exactly title and text`;
    const problem =
      line(each.title, LIMITS.newsTitle, `${lang}.news[${i}].title`) ??
      line(each.text, LIMITS.newsText, `${lang}.news[${i}].text`);
    if (problem) return problem;
  }
  for (const [i, each] of fixes.entries()) {
    const problem = line(each, LIMITS.fix, `${lang}.fixes[${i}]`);
    if (problem) return problem;
  }
  return {
    title: (value.title as string).trim(),
    news: (news as { title: string; text: string }[]).map((n) => ({
      title: n.title.trim(),
      text: n.text.trim(),
    })),
    fixes: (fixes as string[]).map((f) => f.trim()),
  };
}

// The text of one version, from a file or from the network. `expected` is the version it must be
// for: a text of another version is not shown as this one's.
export function readNotes(text: unknown, expected?: string): Read {
  if (typeof text !== 'string') return bad('not text');
  if (new TextEncoder().encode(text).length > LIMITS.bytes)
    return bad(`over ${LIMITS.bytes} bytes`);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return bad('not JSON');
  }
  if (!isObject(data)) return bad('not an object');
  if (Object.keys(data).sort().join() !== 'date,en,es,version')
    return bad('must have exactly version, date, en and es');
  const { version, date } = data;
  if (typeof version !== 'string' || !VERSION.test(version)) return bad('version is not x.y.z');
  if (expected !== undefined && version !== expected)
    return bad(`it is the text of ${version}, not of ${expected}`);
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return bad('date is not YYYY-MM-DD');
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date)
    return bad('date is not a day');
  const en = words(data.en, 'en');
  if (typeof en === 'string') return bad(en);
  const es = words(data.es, 'es');
  if (typeof es === 'string') return bad(es);
  return { ok: true, notes: { version, date, en, es } };
}
