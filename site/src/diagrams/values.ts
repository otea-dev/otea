// What «Diagramas» and the guide's page say, in one language: the words of words/<language>.json («dg»), the
// guide for agents (playground/guide/guide.<language>.md, the same text the playground hands out) and the
// example the figure draws, written from the same objects (playground/section/example.ts).
import { diagramsBase, type Lang, words } from '../i18n';
import guideEn from './playground/guide/guide.en.md?raw';
import guideEs from './playground/guide/guide.es.md?raw';
import { exampleOf, FILE, linesOf } from './playground/section/example';
import { escaped, render } from './playground/section/md.mjs';

export const paths = {
  section: { es: diagramsBase.es, en: diagramsBase.en },
  guide: { es: `${diagramsBase.es}guia/`, en: `${diagramsBase.en}guide/` },
  play: { es: `${diagramsBase.es}probar/`, en: `${diagramsBase.en}try/` },
};

const list = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;

export function diagramWords(lang: Lang) {
  const w = words[lang].dg;
  const text = (lang === 'es' ? guideEs : guideEn).replace(/\r\n?/g, '\n');
  const guide = render(text);
  const { before, after } = exampleOf(lang);
  const fileBlock = (lines: ReturnType<typeof linesOf>, version: string) =>
    `<pre class="dg-code" data-version="${version}" tabindex="0" aria-label="${FILE[lang]}"><code>${lines
      .map((l) => {
        const id = /"id": "([^"]+)"/.exec(l.text)?.[1];
        return `<span class="dg-line"${id ? ` data-id="${id}"` : ''}${l.mark ? ` data-mark="${l.mark}"` : ''}>${escaped(l.text) || ' '}</span>`;
      })
      .join('')}</code></pre>`;

  const values: Record<string, string> = {
    skip: w.skip,
    title: w.title,
    open: w.open,
    figLabel: w.figLabel,
    dragFine: w.dragFine,
    dragCoarse: w.dragCoarse,
    keys: w.keys,
    reset: w.reset,
    walk: w.walk,
    walkStop: w.walkStop,
    howTitle: w.howTitle,
    needsTitle: w.needsTitle,
    whatOtea: w.whatOtea,
    agentTitle: w.agentTitle,
    back: w.back,
    contents: w.contents,
    play: paths.play[lang],
    section: paths.section[lang],
    guidePage: paths.guide[lang],
    home: lang === 'es' ? '/' : '/en/',
    lede: w.lede,
    copyForAgent: w.copyForAgent,
    beats: w.beats
      .map(
        ([title, said], i) =>
          `<li data-beat="${i}"><button type="button" data-go="${i}"${i ? '' : ' aria-current="step"'}><b>${title}</b><span>${said}</span></button></li>`,
      )
      .join('\n'),
    fileName: FILE[lang],
    notes: escaped(JSON.stringify(w.notes)).replaceAll("'", '&#39;'),
    firstNote: w.notes[0] as string,
    fileBefore: fileBlock(linesOf(before), 'before'),
    fileAfter: fileBlock(linesOf(after, before), 'after'),
    browser: w.browser,
    browserSays: w.browserSays,
    browserList: list(w.browserList),
    otea: w.otea,
    oteaSays: w.oteaSays,
    oteaList: list(w.oteaList),
    agentText: w.agentText,
    agentHow: w.agentHow,
    copy: w.copy,
    readGuide: w.read,
    guideTitle: escaped(guide.title),
    guideBody: guide.body,
    guidePeek: guide.body.replaceAll(/ (id|tabindex)="[^"]*"/g, ''),
    toc: guide.headings
      .map((h: { id: string; text: string }) => `<a href="#${h.id}">${escaped(h.text)}</a>`)
      .join(''),
  };
  // what the copy button copies and says (copy.js)
  const copy = `window.DG_GUIDE=${JSON.stringify(text).replaceAll('<', '\\u003c')};window.DG_SAY=${JSON.stringify({ copied: w.copied, not: w.notCopied })};`;
  // (a function, so that no «$» of a script or a text is read as a pattern)
  const fill = (template: string) =>
    template.replace(/\{\{([a-zA-Z]+)\}\}/g, (_, key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`Nothing for {{${key}}}`);
      return value;
    });
  return { values, copy, fill };
}
