import { existsSync, readFileSync } from 'node:fs';
import { notesOf } from '../core/board/notes.ts';
import {
  compareDiagrams,
  type DiagramChange,
  type DiagramDoc,
  type DocRead,
  diagramChangeText,
  diagramText,
  placeOnDiagram,
  readDiagramDoc,
} from '../core/diagram.ts';
import { decodeText } from '../core/diff.ts';
import { OteaError } from '../core/errors.ts';
import type { AnyPlace } from '../core/note-place.ts';
import { type EvidenceRecord, selectEvents, selectEvidence } from '../store/queries.ts';
import type { Context } from './context.ts';
import { evidenceFile } from './evidence.ts';
import { roundsOfItem } from './hand-in-rounds.ts';
import { requireItem } from './items.ts';
import type { Project } from './project.ts';

// The diagrams of an item as an agent reads them, and the places the person points at on them. A
// diagram is a file of the item (core/diagram.ts reads it); its versions are the files attached under
// one name.

// A note is written from places that hold no data folder of their own: with none, no file is read.
export type Files = Context & { dataDir?: string };

function docOfEvidence(project: Files, file: EvidenceRecord): DocRead {
  const path =
    project.dataDir === undefined ? undefined : evidenceFile(project.dataDir, file.sha256);
  if (path === undefined || !existsSync(path))
    return { ok: false, why: 'the file was freed to save disk space, so it cannot be read' };
  return readDiagramDoc(decodeText(readFileSync(path)), file.filename);
}

export type DiagramRead = {
  file: string;
  evidence: number;
  model?: DiagramDoc;
  // Why Otea cannot read this version; the file itself is in `otea show`.
  why?: string;
  // The version of the round before, and what changed since it.
  since?: number;
  changes?: DiagramChange[];
};

// The version of a diagram handed in a round before the newest one was: the one a review compares
// with. A version replaced within the same round is none.
function before(
  versions: readonly EvidenceRecord[],
  rounds: readonly { evidence: readonly { id: number }[] }[],
): EvidenceRecord | undefined {
  const roundOf = ({ id }: EvidenceRecord) =>
    rounds.findIndex(({ evidence }) => evidence.some((each) => each.id === id));
  const newest = versions.at(-1);
  if (!newest) return undefined;
  const current = roundOf(newest);
  return versions.findLast((version) => {
    const round = roundOf(version);
    return round !== -1 && round !== current;
  });
}

function readOf(project: Project, versions: EvidenceRecord[], earlier?: EvidenceRecord) {
  const newest = versions.at(-1) as EvidenceRecord;
  const read: DiagramRead = { file: newest.filename, evidence: newest.id };
  const now = docOfEvidence(project, newest);
  if (!now.ok) return { ...read, why: now.why };
  read.model = now.doc;
  const then = earlier ? docOfEvidence(project, earlier) : undefined;
  if (earlier && then?.ok) {
    read.since = earlier.id;
    read.changes = compareDiagrams(then.doc, now.doc);
  }
  return read;
}

function textOfRead(id: string, read: DiagramRead): string[] {
  const title = read.model?.title === undefined ? '' : ` "${read.model.title}"`;
  const head = `${id} ${read.file} (#${read.evidence})${title}`;
  if (!read.model) return [head, `  Otea cannot read it: ${read.why}`];
  const changes = read.changes ?? [];
  return [
    head,
    ...diagramText(read.model),
    ...(read.since === undefined
      ? []
      : changes.length === 0
        ? [`Unchanged since the round before (#${read.since}).`]
        : [
            `Changed since the round before (#${read.since}):`,
            ...changes.map((change) => `  ${diagramChangeText(change)}`),
          ]),
  ];
}

// The diagrams of an item, or the one of a name (`all` for every one).
export function itemDiagrams(
  project: Project,
  itemId: string,
  file: string,
): { data: { id: string; diagrams: DiagramRead[] }; text: string } {
  const item = requireItem(project.db, itemId);
  const files = new Map<string, EvidenceRecord[]>();
  for (const entry of selectEvidence(project.db, item.id)) {
    if (entry.kind !== 'diagram') continue;
    files.set(entry.filename, [...(files.get(entry.filename) ?? []), entry]);
  }
  if (files.size === 0) throw new OteaError('not_found', `${item.id} has no diagram`);
  if (file !== 'all' && !files.has(file))
    throw new OteaError(
      'not_found',
      `${item.id} has no diagram ${file}: it has ${[...files.keys()].join(', ')}`,
    );
  const rounds = roundsOfItem(project, item);
  const diagrams = [...files]
    .filter(([name]) => file === 'all' || name === file)
    .map(([, versions]) => readOf(project, versions, before(versions, rounds)));
  return {
    data: { id: item.id, diagrams },
    text: diagrams.flatMap((read) => textOfRead(item.id, read)).join('\n'),
  };
}

// The place of a note on an arrow, a box or a proposed change, checked against the file the note is
// on and named from it. A node pinned on any other file is kept as it is said.
export function placeOfNote(
  project: Files,
  file: EvidenceRecord,
  place: AnyPlace,
): { place: AnyPlace } | { error: string } {
  if (place.kind !== 'node' && place.kind !== 'edge' && place.kind !== 'proposal') return { place };
  const read = file.kind === 'diagram' ? docOfEvidence(project, file) : undefined;
  if (!read?.ok) {
    if (place.kind === 'node') return { place: { kind: 'node', node: place.node } };
    const why = read ? `Otea cannot read it (${read.why})` : 'it is no diagram';
    return { error: `${file.filename} has nothing to point at: ${why}` };
  }
  const proposed = notesOf(selectEvents(project.db, file.itemId)).flatMap(({ anchor }) => {
    const said = anchor?.evidence === file.id ? anchor.place : undefined;
    return said?.kind === 'proposal' && said.op === 'add-node' && said.id !== undefined
      ? [{ id: said.id, label: said.label }]
      : [];
  });
  return placeOnDiagram(place, read.doc, file.filename, proposed);
}
