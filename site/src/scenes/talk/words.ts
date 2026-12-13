// The words of the talk scene, read from the screens the scene shows (frames/<lang>.json), so that the page around it
// and the demo never disagree: the message the person writes, the three clauses it holds, and the three items the
// assistant makes of them (their ids, titles and the rows as the desk drew them, queued and taken by an agent).
// The page uses them for the message that leaves the stage (scripts/spine.ts) and for «what it is»'s one task row.
import en from './frames/en.json';
import es from './frames/es.json';

type Frames = {
  ids: string[];
  states: Record<string, { typed?: string; regions: Record<string, string> }>;
};
const frames = { es, en } as unknown as Record<'es' | 'en', Frames>;

export type TaskWords = {
  id: string;
  title: string;
  ini: string; // the agent that takes it, as its mark reads
  hue: number;
  queued: string; // the row's markup as the desk draws it, queued
  taken: string; // and taken by its agent
};
export type TalkWords = {
  typed: string;
  lead: string; // «Tres cosas para la tienda:»
  clauses: string[];
  tasks: TaskWords[];
};

const chips = (html: string) =>
  [
    ...html.matchAll(
      /<li[^>]*style="--i: \d+;"><button type="button" class="hb-chip">(.*?)<\/button><\/li>/gs,
    ),
  ].map((m) => m[1] ?? '');

export function talkWords(lang: 'es' | 'en'): TalkWords {
  const f = frames[lang];
  const typed = f.states.empty?.typed ?? '';
  const [lead = '', rest = ''] = typed.split(/:\s*/, 2);
  // «A, B y C.» / «A, B, and C.»
  const clauses = rest
    .replace(/\.\s*$/, '')
    .split(/,\s*(?:and\s+)?|\s+y\s+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const queued = chips(f.states.replied?.regions.view ?? '');
  const taken = chips(f.states.taken?.regions.view ?? '').slice(0, 3);
  const tasks = f.ids.map((id, i): TaskWords => {
    const row = taken[i] ?? '';
    const mark = /class="mk"[^>]*--h: (\d+);">([^<]+)</.exec(row);
    return {
      id,
      title: /class="hb-ttl">([^<]+)</.exec(row)?.[1] ?? '',
      ini: mark?.[2] ?? '',
      hue: Number(mark?.[1] ?? 0),
      queued: queued[i] ?? '',
      taken: row,
    };
  });
  return { typed, lead: `${lead}:`, clauses, tasks };
}
