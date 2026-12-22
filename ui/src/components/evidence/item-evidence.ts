import { createContext, useContext } from 'react';
import { useFileUrl } from '../../evidence-files.ts';
import { t } from '../../i18n/i18n.ts';
import type { Evidence } from '../../types.ts';
import type { ReaderNote } from './EvidenceViewer.tsx';

// Every file the open item holds, over all its rounds: a viewer reads the earlier version of the
// file it shows from here (a test report against the run before). Empty outside an item.
export const ItemEvidence = createContext<readonly Evidence[]>([]);

// The open item's review, for the modules on its page: the note of the review (a pick on a blind
// compare goes as one) and the round each file was handed in, by evidence id.
export type ItemReviewScope = {
  note?: ReaderNote | undefined;
  roundOf?: ReadonlyMap<number, number>;
};

export const ItemReview = createContext<ItemReviewScope>({});

// How each file of the round under review stands against the round before it, by evidence id
// (fileMarks, the one judgement the phone uses too). Provided around the page's body only, never the
// reader, which draws its own marks. Empty on a first round.
export type FileMark = 'new' | 'changed' | 'same';
export const ItemMarks = createContext<ReadonlyMap<number, FileMark>>(new Map());

// The word that marks a file on the desk: what is new or changed since your last review; a file
// that came back the same says nothing.
export function useMarkWord(): (
  e: Pick<Evidence, 'id'>,
) => { mark: FileMark; word: string } | null {
  const marks = useContext(ItemMarks);
  return (e) => {
    const mark = marks.get(e.id);
    if (mark !== 'new' && mark !== 'changed') return null;
    return { mark, word: t(mark === 'new' ? 'phone.r.new' : 'phone.r.changedFile') };
  };
}

// The version of `evidence` handed before it: the latest earlier file of the same name, or none.
export function earlierOf(all: readonly Evidence[], evidence: Evidence): Evidence | undefined {
  return all
    .filter(
      (e) =>
        e.id !== evidence.id &&
        // A freed file has nothing left to compare against.
        e.freedAt === undefined &&
        e.filename === evidence.filename &&
        e.createdAt < evidence.createdAt,
    )
    .sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id,
    )[0];
}

// Where an image a document names beside it loads from: the newest image of the item with that
// file name (P5-7: «![logo](logo.png)» in a guide drew a broken image).
export function useDocImages(): (name: string) => string | undefined {
  const all = useContext(ItemEvidence);
  const fileUrl = useFileUrl();
  return (name) => {
    const found = all
      .filter((e) => e.kind === 'image' && e.filename === name && e.freedAt === undefined)
      .sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id,
      )[0];
    return found ? fileUrl(found) : undefined;
  };
}

// What a document says for an image it names that was freed: freed, never «not attached».
export function useNoImageWords(): (path: string) => string {
  const all = useContext(ItemEvidence);
  return (path) => {
    const freed = all.find((e) => e.freedAt !== undefined && e.filename === path.split('/').at(-1));
    return freed ? t('evidence.freedImage', { file: freed.filename }) : noImageWords(path);
  };
}

// What a document says in place of an image it names beside it that the item does not hold: an
// empty 0×0 box said nothing (P5-R2-10).
export const noImageWords = (path: string): string => t('evidence.md.noImage', { path });

// The round a file was handed in, in words («round 2 (now)» for the newest): said only when the files
// come from more than one round, since two files of one name from two rounds are told apart by it
// alone (D-2a7764); a single round has nothing to tell apart.
export function useRoundWords(files: readonly Evidence[]): (e: Evidence) => string | undefined {
  const { roundOf } = useContext(ItemReview);
  const rounds = files.flatMap((e) => roundOf?.get(e.id) ?? []);
  // The item's newest round, not the newest of these files: a fold of earlier rounds has none of it.
  const newest = Math.max(0, ...(roundOf?.values() ?? []));
  const several = new Set(rounds).size > 1;
  return (e) => {
    const n = roundOf?.get(e.id);
    if (!several || n === undefined) return undefined;
    return t(n === newest ? 'evidence.roundNow' : 'evidence.roundTag', { n });
  };
}

export function useEarlier(evidence: Evidence): Evidence | undefined {
  return earlierOf(useContext(ItemEvidence), evidence);
}
