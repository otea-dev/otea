// The home's markup: page.html worded with words/<language>.json, and its pictures taken from the table
// scripts/home-pictures.mjs wrote (generated/pictures.json).
//   {{t:key}}             a word
//   {{t:key:value}}       a word that holds {w}
//   {{pic:key|alt|class}} a picture: its light take, its dark one where it has it, and a smaller one for
//                         narrow screens; «eager» for what the first screen shows
import { type Lang, words } from '../i18n';
import { links } from '../page';
import template from './page.html?raw';

export interface Picture {
  // false: one file for both themes
  themed: boolean;
  // the size it is laid out at, in CSS pixels
  w: number;
  h: number;
  // pixels of the file, and of its smaller take (0: none)
  px: number;
  small: number;
  // words on a clear ground taken on the light page only: the dark page gives them that ground back
  lit?: boolean;
}

export interface Table {
  // the language the pictures show (the words they quote are read from its words file)
  source: Lang;
  pictures: Record<string, Picture>;
}

// The words the pictures show too: they are read in the pictures' language, whatever the page's.
const QUOTED = new Set(['plan.giant', 'plan.words', 'plan.task', 'diagramFile']);

const attribute = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

export function renderHome(lang: Lang, table: Table, urls: Record<string, string>): string {
  const own = words[lang] as unknown as Record<string, string>;
  const shown = words[table.source] as unknown as Record<string, string>;
  const computed: Record<string, string> = {
    said: table.source,
    leavesHref: links.leaves(lang),
    limitsHref: links.limits(lang),
  };
  const say = (key: string, value?: string) => {
    const text = computed[key] ?? (QUOTED.has(key) ? shown : own)[key];
    if (text === undefined) throw new Error(`No word «${key}» in words/${lang}.json`);
    return value === undefined ? text : text.replace('{w}', value);
  };
  const file = (folder: string, key: string, small: boolean) => {
    const path = `./generated/img/${table.source}/${folder}/${key}${small ? '-s' : ''}.webp`;
    const url = urls[path];
    if (!url) throw new Error(`No picture ${path}: run «npm run pictures -- <kit folder>»`);
    return url;
  };
  const set = (folder: string, key: string, p: Picture) =>
    p.small
      ? `${file(folder, key, true)} ${p.small}w, ${file(folder, key, false)} ${p.px}w`
      : file(folder, key, false);
  const picture = (inner: string) => {
    const [key = '', alt = '', extra = ''] = inner.split('|');
    const p = table.pictures[key];
    if (!p) throw new Error(`No picture «${key}» in the table`);
    const eager = extra.split(' ').includes('eager');
    const classes = [
      ...extra.split(' ').filter((c) => c && c !== 'eager'),
      ...(p.lit ? ['lit'] : []),
    ].join(' ');
    const cls = classes ? ` class="${classes}"` : '';
    const sizes = p.small ? ` sizes="(max-width: 760px) 92vw, ${Math.round(p.w)}px"` : '';
    const attrs =
      `width="${Math.round(p.w)}" height="${Math.round(p.h)}" alt="${attribute(alt)}"` +
      (eager ? ' decoding="sync" fetchpriority="high"' : ' decoding="async" loading="lazy"');
    const folder = p.themed ? 'light' : 'any';
    const img = `src="${file(folder, key, false)}"${p.small ? ` srcset="${set(folder, key, p)}"` : ''}${sizes}`;
    if (!p.themed) return `<img${cls} ${img} ${attrs}>`;
    return `<picture${cls}><source data-dark media="(prefers-color-scheme: dark)" srcset="${set('dark', key, p)}"${sizes}><img ${img} ${attrs}></picture>`;
  };
  return template
    .replace(/\{\{t:([\w.]+)(?::(\w+))?\}\}/g, (_, key, value) => say(key, value))
    .replace(/\{\{pic:([^}]+)\}\}/g, (_, inner) => picture(inner));
}
