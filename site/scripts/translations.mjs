// Keeps the Spanish twins of the docs honest over time. docs/<page>.es.md is the Spanish text of
// docs/<page>.md (see docs-source.mjs). Three checks, and one act:
//
//   structure  (always fails)  the twin has the source's headings per level, code blocks (comments aside),
//                              tables, images and links. A translation may say it in other words; it may not
//                              lose a step, a command, a column or a link.
//   anchors    (always fails)  a link to an anchor (`boards.md#something`, `#something`) exists in the target
//                              page of the same language: the twin if it has one, else the English file.
//   staleness  (warns; fails   the English text changed after the twin was made. Docs change almost daily in
//              with --strict)  feature PRs, so an unrelated PR is never held by it: CI warns with an annotation
//                              on the English file, and the release PR (and only it) runs with --strict.
//   --stamp                    after someone updates the translation: writes the fingerprint of the English text
//                              it now follows.
//
// The fingerprint is a comment in the first line of the twin (GitHub's render does not show it):
//   <!-- otea-es source=<hash of the English text> sections=<hash of each ## section, in order> -->
// It lives in the twin and nowhere shared, so two PRs updating two translations never conflict, and the
// per-section hashes are what lets the report name the headings that changed.
//
// Usage: node scripts/translations.mjs [--stamp <page>... | --stamp-all] [--strict] [--github] [--since <ref>]
//   (no flags)    list what is stale and every structural problem; exit 1 on a problem, 0 on stale alone
//                 A twin whose fingerprint is current claims to follow its source: a structure difference (or an
//                 anchor it broke itself) fails. A twin that is behind has those as part of being behind: they warn.
//   --strict      stale and unstamped twins fail too, with what they have wrong
//   --github      GitHub annotations (::warning / ::error) instead of the plain list
//   --since <ref> report stale only for pages whose English file changed since <ref> (not with --strict)
//   --stamp <p>   stamp these pages (a slug like `boards`); refuses a twin with structural problems
//   --stamp-all   stamp every stale or unstamped twin

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  docsFiles,
  hasTwin,
  langs,
  repoRoot,
  slugify,
  sourceOf,
  stampLine,
} from './docs-source.mjs';

const read = (file, root) => readFileSync(resolve(root, file), 'utf8');
const slugsOf = (root) => docsFiles(root).map((n) => n.replace(/\.md$/, ''));

// --- reading a markdown source -------------------------------------------------------------------

const lf = (text) => text.replace(/\r\n/g, '\n');
const fence = /^\s*(```+|~~~+)\s*([^\s`]*)/;

/** The text as it is fingerprinted: no stamp, LF, no trailing spaces, no blank edges. */
export const normalize = (text) =>
  lf(text)
    .replace(stampLine, '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .trim();

const hash = (text, n) => createHash('sha256').update(text).digest('hex').slice(0, n);

/** Splits a text in lines that are prose and fenced blocks. Each prose line comes with its number. */
function walk(text) {
  const prose = [];
  const blocks = [];
  let open = null;
  lf(text)
    .replace(stampLine, '')
    .split('\n')
    .forEach((line, i) => {
      const m = fence.exec(line);
      if (open) {
        if (m && m[1][0] === open.mark[0] && m[1].length >= open.mark.length && !m[2]) {
          blocks.push({ info: open.info, lines: open.lines, line: open.line });
          open = null;
        } else open.lines.push(line);
      } else if (m) {
        open = { mark: m[1], info: m[2].toLowerCase(), lines: [], line: i + 1 };
      } else prose.push({ text: line, line: i + 1 });
    });
  if (open) blocks.push({ info: open.info, lines: open.lines, line: open.line });
  return { prose, blocks };
}

/** The sections of a page: the part up to the first `## `, then each `## ` with what follows it. */
export function sectionsOf(text) {
  const out = [{ heading: null, lines: [] }];
  let open = null;
  for (const line of normalize(text).split('\n')) {
    const m = fence.exec(line);
    if (open) {
      if (m && m[1][0] === open.mark[0] && m[1].length >= open.mark.length && !m[2]) open = null;
    } else if (m) open = { mark: m[1] };
    else if (/^## /.test(line)) {
      out.push({ heading: line.slice(3).trim(), lines: [] });
    } else if (!out[0].heading && out.length === 1 && /^# /.test(line)) {
      out[0].heading = line.slice(2).trim();
    }
    out.at(-1).lines.push(line);
  }
  return out.map((s) => ({ heading: s.heading ?? '(start)', hash: hash(s.lines.join('\n'), 6) }));
}

/** What a twin's stamp says, or null. */
export function stampOf(text) {
  const m = /^<!--\s*otea-es\s+source=([0-9a-f]+)\s+sections=([0-9a-f,]*)\s*-->/.exec(lf(text));
  return m ? { source: m[1], sections: m[2] ? m[2].split(',') : [] } : null;
}

/** The fingerprint of an English text, as it is written in a stamp. */
export function fingerprint(enText) {
  return {
    source: hash(normalize(enText), 12),
    sections: sectionsOf(enText).map((s) => s.hash),
  };
}

export const stampText = ({ source, sections }) =>
  `<!-- otea-es source=${source} sections=${sections.join(',')} -->`;

// --- structure -----------------------------------------------------------------------------------

// A comment is not code: a full-line one goes, and so does one after the command (outside quotes).
function uncomment(line) {
  if (/^\s*(#(?!!)|\/\/)/.test(line)) return '';
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote && line[i - 1] !== '\\') quote = null;
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (/\s/.test(line[i - 1] ?? '') && (c === '#' || (c === '/' && line[i + 1] === '/'))) {
      return line.slice(0, i);
    }
  }
  return line;
}
// A placeholder path (`/path/to/your/project`) is prose: a twin may write it in its own language
// (`/ruta/a/tu/proyecto`), so both read the same here.
const placeholder = (line) =>
  line.replace(/\/(?:path\/to|ruta\/a)\/[\w.-]+(?:\/[\w.-]+)*/g, '/<path>');
export const codeOf = (lines) =>
  lines
    .map((l) => placeholder(uncomment(l)).replace(/\s+$/, ''))
    .filter((l) => l.trim() !== '')
    .join('\n');

const mask = (line) => line.replace(/`[^`]*`/g, '');

/** The skeleton of a source: what a translation must keep. */
export function skeleton(text) {
  const { prose, blocks } = walk(text);
  const headings = [];
  const images = [];
  const links = [];
  const tables = [];
  let table = null;
  for (const { text: raw } of prose) {
    const line = mask(raw);
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) headings.push({ level: h[1].length, text: h[2].trim() });
    if (/^\s*\|/.test(line)) {
      const cells = line
        .trim()
        .replace(/^\||\|$/g, '')
        .split(/(?<!\\)\|/);
      if (!table) {
        table = { cols: cells.length, rows: 0 };
        tables.push(table);
      }
      if (!cells.every((c) => /^\s*:?-{2,}:?\s*$/.test(c))) table.rows++;
    } else table = null;
    for (const m of line.matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      (m[1] ? images : links).push(m[2]);
    }
    for (const m of line.matchAll(/<(?:img|source)\b[^>]*?\s(?:src|srcset)="([^"]+)"/g)) {
      images.push(m[1]);
    }
  }
  return {
    headings,
    blocks: blocks.map((b) => ({ info: b.info, code: codeOf(b.lines) })),
    tables,
    images,
    links,
  };
}

const sameBag = (a, b) => {
  const left = [...a];
  const missing = [];
  for (const x of b) {
    const i = left.indexOf(x);
    if (i < 0) missing.push(x);
    else left.splice(i, 1);
  }
  return { onlySource: left, onlyTwin: missing };
};
const noFragment = (target) => target.split('#')[0];
const show = (list) => list.map((x) => `«${x}»`).join(', ');

/** Everything in which a twin differs from its source in structure; empty when it follows it. */
export function compareStructure(enText, esText) {
  const en = skeleton(enText);
  const es = skeleton(esText);
  const problems = [];

  const levels = (s) => s.headings.map((h) => h.level).join('');
  if (levels(en) !== levels(es)) {
    const at = [...levels(en)].findIndex((l, i) => l !== levels(es)[i]);
    const i = at < 0 ? Math.min(en.headings.length, es.headings.length) : at;
    const there = en.headings[i];
    problems.push(
      `headings: the source has ${en.headings.length}, the twin ${es.headings.length}; they differ from heading ${i + 1}` +
        (there ? ` (the source's «${there.text}», level ${there.level})` : ''),
    );
  }

  if (en.blocks.length !== es.blocks.length) {
    problems.push(`code blocks: the source has ${en.blocks.length}, the twin ${es.blocks.length}`);
  } else {
    en.blocks.forEach((b, i) => {
      if (b.info !== es.blocks[i].info) {
        problems.push(
          `code block ${i + 1}: the source's is «${b.info || 'plain'}», the twin's «${es.blocks[i].info || 'plain'}»`,
        );
      } else if (b.code !== es.blocks[i].code) {
        const a = b.code.split('\n');
        const c = es.blocks[i].code.split('\n');
        const at = a.findIndex((l, j) => l !== c[j]);
        problems.push(
          `code block ${i + 1} (${b.info || 'plain'}) differs from the source at its line ${at < 0 ? a.length + 1 : at + 1}: ` +
            `the source has «${a[at] ?? '(nothing)'}», the twin «${c[at] ?? '(nothing)'}»`,
        );
      }
    });
  }

  if (JSON.stringify(en.tables) !== JSON.stringify(es.tables)) {
    const f = (t) => (t.length ? t.map((x) => `${x.cols}x${x.rows}`).join(', ') : 'none');
    problems.push(
      `tables (columns x rows): the source has ${f(en.tables)}, the twin ${f(es.tables)}`,
    );
  }

  const imgs = sameBag(en.images, es.images);
  if (imgs.onlySource.length || imgs.onlyTwin.length || en.images.join() !== es.images.join()) {
    problems.push(
      `images: ${imgs.onlySource.length ? `the twin lacks ${show(imgs.onlySource)}; ` : ''}` +
        `${imgs.onlyTwin.length ? `the twin adds ${show(imgs.onlyTwin)}; ` : ''}`.replace(
          /; $/,
          '',
        ) +
        (!imgs.onlySource.length && !imgs.onlyTwin.length ? 'same images in another order' : ''),
    );
  }

  // A link inside the page (`#anchor`) names a heading, which a translation renames: checkAnchors keeps those honest.
  const outside = (links) => links.filter((t) => !t.startsWith('#')).map(noFragment);
  const ls = sameBag(outside(en.links), outside(es.links));
  if (ls.onlySource.length || ls.onlyTwin.length) {
    problems.push(
      `links: ${ls.onlySource.length ? `the twin lacks ${show(ls.onlySource)}` : ''}` +
        `${ls.onlySource.length && ls.onlyTwin.length ? '; ' : ''}` +
        `${ls.onlyTwin.length ? `the twin adds ${show(ls.onlyTwin)}` : ''}`,
    );
  }
  for (const target of es.links) {
    if (/\.es\.md(#|$)/.test(target)) {
      problems.push(
        `links: «${target}» names a twin; write the page's own name (the site links the same language)`,
      );
    }
  }
  return problems;
}

// --- anchors -------------------------------------------------------------------------------------

/** The anchors a source has: its headings (the way GitHub and Starlight name them) and its own ids. */
export function anchorsOf(text) {
  const out = new Set();
  const seen = new Map();
  const { prose } = walk(text);
  for (const { text: line } of prose) {
    const h = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      const base = slugify(h[1].normalize('NFC'));
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      out.add(n ? `${base}-${n}` : base);
    }
    for (const m of line.matchAll(/<a\s[^>]*?(?:id|name)="([^"]+)"/g)) out.add(m[1]);
  }
  return out;
}

const linkTargets = (text) =>
  walk(text).prose.flatMap(({ text: line }) =>
    [...mask(line).matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]),
  );

/** Every link to an anchor, in every source of each language, must find it in the target page of that
 *  language (the twin when the page has one, else the English file). */
export const checkAnchors = (root = repoRoot) => anchorProblems(root).map((p) => p.text);

/** The same, as objects: the source `file`, its `lang`, the `text`, and `english` when a Spanish page's link lands on a
 *  page that has no twin (its anchors are the English ones, which the English page may rename without the twin's fault). */
export function anchorProblems(root = repoRoot) {
  const seen = new Set(); // a page read in English by both languages says its problem once
  const problems = [];
  const slugs = slugsOf(root);
  const anchors = new Map();
  const anchorsIn = (file) => {
    if (!anchors.has(file)) anchors.set(file, anchorsOf(read(file, root)));
    return anchors.get(file);
  };
  for (const lang of langs) {
    for (const slug of slugs) {
      const { file } = sourceOf(slug, lang, root);
      for (const target of new Set(linkTargets(read(file, root)))) {
        if (/^([a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(target)) continue;
        const hash = target.indexOf('#');
        if (hash < 0) continue;
        const path = target.slice(0, hash);
        const frag = decodeURIComponent(target.slice(hash + 1));
        if (!frag) continue;
        let into = file;
        if (path) {
          const repoPath = posix.normalize(posix.join(posix.dirname(file), path));
          const m = /^docs\/([^/]+)\.md$/.exec(repoPath);
          if (!m || !slugs.includes(m[1])) continue; // a file the site has no page for: GitHub's, not ours
          into = sourceOf(m[1], lang, root).file;
        }
        if (!anchorsIn(into).has(frag)) {
          const text = `${file}: the link ${target} has no #${frag} in ${into}`;
          if (seen.has(text)) continue;
          seen.add(text);
          problems.push({ file, lang, text, english: lang === 'es' && !into.endsWith('.es.md') });
        }
      }
    }
  }
  return problems;
}

// --- the twins -----------------------------------------------------------------------------------

/** For each page with a twin: its state against the English text it follows. */
export function twinsOf(root = repoRoot) {
  return slugsOf(root)
    .filter((slug) => hasTwin(slug, root))
    .map((slug) => {
      const en = read(`docs/${slug}.md`, root);
      const es = read(`docs/${slug}.es.md`, root);
      const now = fingerprint(en);
      const stamp = stampOf(es);
      let state = 'ok';
      let changed = [];
      let removed = 0;
      if (!stamp) state = 'unstamped';
      else if (stamp.source !== now.source) {
        state = 'stale';
        const had = new Set(stamp.sections);
        const has = new Set(now.sections);
        changed = sectionsOf(en)
          .filter((s) => !had.has(s.hash))
          .map((s) => s.heading);
        removed = stamp.sections.filter((h) => !has.has(h)).length;
      }
      return {
        slug,
        en: `docs/${slug}.md`,
        es: `docs/${slug}.es.md`,
        state,
        changed,
        removed,
        problems: compareStructure(en, es),
        behind: [], // what a twin that is behind has wrong besides the stale text (filled by run)
        now,
      };
    });
}

const saysChanged = (t) => {
  const parts = [];
  if (t.changed.length) parts.push(`changed or new: ${t.changed.map((h) => `«${h}»`).join(', ')}`);
  if (t.removed && t.removed > t.changed.length) {
    parts.push(`${t.removed - t.changed.length} section(s) removed`);
  }
  return parts.join('; ') || 'the text changed';
};

/** Writes the current fingerprint of the English text into the twin. */
export function stamp(slug, root = repoRoot) {
  const file = resolve(root, `docs/${slug}.es.md`);
  const en = read(`docs/${slug}.md`, root);
  const body = lf(readFileSync(file, 'utf8')).replace(stampLine, '');
  writeFileSync(file, `${stampText(fingerprint(en))}\n${body}`);
}

// --- the command ---------------------------------------------------------------------------------

const esc = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

export function run(argv, root = repoRoot, out = console) {
  const flag = (name) => argv.includes(name);
  const after = (name) => argv[argv.indexOf(name) + 1];
  const strict = flag('--strict');
  const github = flag('--github');
  const twins = twinsOf(root);
  const problems = [];

  if (flag('--stamp') || flag('--stamp-all')) {
    const wanted = flag('--stamp-all')
      ? twins.filter((t) => t.state !== 'ok').map((t) => t.slug)
      : argv.slice(argv.indexOf('--stamp') + 1).filter((a) => !a.startsWith('--'));
    let code = 0;
    for (const slug of wanted) {
      const t = twins.find((x) => x.slug === slug);
      if (!t) {
        out.error(`docs:es: ${slug} has no Spanish twin (docs/${slug}.es.md)`);
        code = 1;
      } else if (t.problems.length) {
        out.error(`docs:es: ${t.es} does not follow the source yet, so it is not stamped:`);
        for (const p of t.problems) out.error(`  ${p}`);
        code = 1;
      } else {
        stamp(slug, root);
        out.log(`docs:es: stamped ${t.es}`);
      }
    }
    if (!wanted.length) out.log('docs:es: nothing to stamp');
    return code;
  }

  // A twin whose fingerprint is current claims to follow its source: what it lost fails, always. A twin that is behind
  // (stale, or with no fingerprint yet) has the structure difference as part of being behind: it warns, and fails only
  // with --strict (the release). The same for its broken anchors, and for a Spanish link into an English-only page,
  // whose heading the English may rename.
  const stateOf = new Map(twins.map((t) => [t.es, t]));
  for (const t of twins) {
    for (const text of t.problems) {
      (t.state === 'ok' ? problems : t.behind).push({ file: t.es, text });
    }
  }
  for (const p of anchorProblems(root)) {
    const t = stateOf.get(p.file);
    (!t || (t.state === 'ok' && !p.english) ? problems : t.behind).push({
      file: p.file,
      text: p.text,
    });
  }

  let scope = twins;
  if (flag('--since') && !strict) {
    const names = execFileSync(
      'git',
      ['diff', '--name-only', after('--since'), 'HEAD', '--', 'docs'],
      {
        cwd: root,
        encoding: 'utf8',
      },
    )
      .split('\n')
      .map((n) => n.trim());
    scope = twins.filter((t) => names.includes(t.en));
  }
  const late = scope.filter((t) => t.state !== 'ok' || t.behind.length);
  // what a twin that is behind lost, said after what changed
  const saysBehind = (t) => t.behind.map((p) => ` ${p.text.replace(/^docs\/\S+: /, '')};`).join('');
  const saysLate = (t) =>
    t.state === 'ok'
      ? 'a link into a page that changed has no target'
      : t.state === 'unstamped'
        ? 'has no fingerprint of the English text it follows'
        : saysChanged(t);

  if (github) {
    for (const p of problems)
      out.log(
        `::error file=${p.file},title=Spanish twin does not follow its source::${esc(p.text)}`,
      );
    for (const t of late) {
      const what = `${saysLate(t)}${saysBehind(t)}`;
      const level = strict ? 'error' : 'warning';
      out.log(
        `::${level} file=${t.en},title=Spanish twin out of date::${esc(
          `${t.es}: ${what}. Update the translation, then run: npm --prefix site run docs:es -- --stamp ${t.slug}`,
        )}`,
      );
    }
  } else {
    for (const p of problems)
      out.error(`  structure: ${p.text.startsWith('docs/') ? p.text : `${p.file}: ${p.text}`}`);
    for (const t of late) {
      out.log(
        `  ${t.state === 'ok' ? 'behind' : t.state}: ${t.es} (${t.state === 'unstamped' ? 'no fingerprint yet' : saysLate(t)}${saysBehind(t)})`,
      );
    }
  }
  out.log(
    `docs:es: ${twins.length} twins, ${twins.filter((t) => t.state === 'ok').length} up to date, ` +
      `${late.length} out of date${late.length ? (strict ? ' (fails)' : ' (warns)') : ''}, ${problems.length} structural problems`,
  );
  return problems.length || (strict && late.length) ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(run(process.argv.slice(2)));
}
