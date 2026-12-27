import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { notesOf } from '../core/board/notes.ts';
import {
  DIAGRAM_LIMITS,
  type DiagramChange,
  type DiagramDoc,
  type DocRead,
  diagramChangeText,
  diagramText,
  type ProposedBox,
  placeOnDiagram,
  readDiagramDoc,
} from '../core/diagram.ts';
import { type IdChange, sinceFacts } from '../core/diagram-since.ts';
import { decodeText } from '../core/diff.ts';
import { OteaError } from '../core/errors.ts';
import { type AnyPlace, proposedArrowId } from '../core/note-place.ts';
import { pairRounds } from '../core/pairing.ts';
import { oneLine, plainLine, quoteAgent } from '../core/quote.ts';
import { type EvidenceRecord, selectEvents, selectEvidence } from '../store/queries.ts';
import type { Context } from './context.ts';
import { evidenceFile } from './evidence.ts';
import { roundsOfItem } from './hand-in-rounds.ts';
import { requireItem } from './items.ts';
import type { Project } from './project.ts';
import { storedChanged } from './stored-file.ts';

// The diagrams of an item as an agent reads them, and the places the person points at on them. A
// diagram is a file of the item (core/diagram.ts reads it); its versions are the files attached under
// one name.

// A note is written from places that hold no data folder of their own: with none, no file is read.
export type Files = Context & { dataDir?: string };

export function docOfEvidence(project: Files, file: EvidenceRecord): DocRead {
  // Told by the size alone: a file too large to be a diagram is never loaded, a note's write or not.
  if (file.size > DIAGRAM_LIMITS.bytes)
    return {
      ok: false,
      why: `it is over ${DIAGRAM_LIMITS.bytes / 1024} KB, so it is not read as a diagram`,
    };
  const path =
    project.dataDir === undefined ? undefined : evidenceFile(project.dataDir, file.sha256);
  if (path === undefined || !existsSync(path))
    return { ok: false, why: 'the file was freed to save disk space, so it cannot be read' };
  // Never compared, nor drawn, as the file handed in when it is not.
  if (storedChanged(path, file.sha256))
    return { ok: false, why: 'what is stored is no longer the file handed in' };
  let text: string;
  try {
    text = decodeText(readFileSync(path));
  } catch (error) {
    // Held by another program, or not readable: this file's own trouble, never the page's.
    const code = (error as NodeJS.ErrnoException).code ?? 'unreadable';
    return { ok: false, why: `the stored file could not be opened (${code})` };
  }
  return readDiagramDoc(text, file.filename);
}

type Shape = { boxes: string[]; links: string[] };

// A stored file is named by its content, so what was read of one while it was whole is kept: an
// item's page asks for every version of every diagram, and reading fifty files cost it 60 to 110 ms.
const SHAPES_KEPT = 500;
const shapes = new Map<string, Shape>();

function shapeOf(project: Files, file: EvidenceRecord): Shape | undefined {
  // A file freed or changed since it was read reads as that here too, as it does to any other
  // process.
  if (project.dataDir === undefined) return undefined;
  const stored = evidenceFile(project.dataDir, file.sha256);
  if (!existsSync(stored) || storedChanged(stored, file.sha256)) return undefined;
  // The extension says how it is read; a failed read is tried again the next time.
  const key = `${project.dataDir}\n${file.sha256}\n${extname(file.filename).toLowerCase()}`;
  const kept = shapes.get(key);
  if (kept) return kept;
  const read = docOfEvidence(project, file);
  if (!read.ok) return undefined;
  const shape = {
    boxes: read.doc.nodes.map(({ id, label }) => `${id}\t${label}`),
    links: read.doc.edges.map(({ from, to }) => `${from}\t${to}`),
  };
  shapes.set(key, shape);
  // The oldest goes first: a Map keeps the order it was filled in.
  if (shapes.size > SHAPES_KEPT) shapes.delete(shapes.keys().next().value as string);
  return shape;
}

// Each diagram among the files with its boxes and arrows, for the pairing of rounds to tell one
// under another name (core/pairing.ts).
export function withBoxes(project: Files, files: readonly EvidenceRecord[]): EvidenceRecord[] {
  return files.map((file) => {
    const shape = file.kind === 'diagram' ? shapeOf(project, file) : undefined;
    return shape ? { ...file, ...shape } : file;
  });
}

// The versions of each diagram of the item, oldest first, under its newest name: a name the round
// before did not have, paired with one of its files, is that diagram (core/pairing.ts). Its history
// goes with it, so the old name used again later starts one of its own.
export function diagramChains(
  project: Files,
  itemId: string,
  rounds: ReturnType<typeof roundsOfItem>,
): Map<string, EvidenceRecord[]> {
  const all = selectEvidence(project.db, itemId).filter(({ kind }) => kind === 'diagram');
  const since = rounds.at(-1)?.endedAt ?? '';
  // What each round took, and what waits for the next.
  const taken = [
    ...rounds.map(({ evidence }) => evidence.filter(({ kind }) => kind === 'diagram')),
    // As a round takes them: what the person attached is theirs, never a version handed in.
    all.filter(({ createdAt, actor }) => createdAt > since && actor.kind !== 'human'),
  ];
  const roundOf = ({ createdAt }: EvidenceRecord) => {
    const at = rounds.findIndex(({ endedAt }) => createdAt <= endedAt);
    return at === -1 ? rounds.length : at;
  };
  const chains = new Map<string, EvidenceRecord[]>();
  let before: EvidenceRecord[] = [];
  taken.forEach((now, at) => {
    if (now.length > 0) {
      const names = new Set(before.map(({ filename }) => filename));
      for (const pair of pairRounds(withBoxes(project, before), withBoxes(project, now))) {
        const { before: was, after: is } = pair;
        const history = was && is && !names.has(is.filename) && chains.get(was.filename);
        if (!history) continue;
        chains.delete(was.filename);
        chains.set(is.filename, history);
      }
      before = now;
    }
    for (const entry of all.filter((each) => roundOf(each) === at))
      chains.set(entry.filename, [...(chains.get(entry.filename) ?? []), entry]);
  });
  return chains;
}

export type DiagramRead = {
  file: string;
  evidence: number;
  // The name it had in the round before, when that was another.
  formerly?: string;
  model?: DiagramDoc;
  // Why Otea cannot read this version; the file itself is in `otea show`.
  why?: string;
  // The version of the round before, and what changed since it.
  since?: number;
  changes?: DiagramChange[];
  // Boxes that only got another id: the same ones in `changes`.
  renamed?: IdChange[];
  // The bytes are another file's than that version's.
  rewritten?: boolean;
  // A version of the round before there is, and why it cannot be compared with.
  uncompared?: { since: number; why: string };
  // Nothing that is compared changed, but the why or a picture did.
  dressed?: boolean;
};

// The files of the item whose pictures a version of a diagram may show: the agents', never the
// person's, up to the end of the round the version was handed in (all of them for one not handed in).
function filesFor(
  all: readonly EvidenceRecord[],
  rounds: ReturnType<typeof roundsOfItem>,
  version: EvidenceRecord,
): EvidenceRecord[] {
  const end = rounds.find(({ endedAt }) => version.createdAt <= endedAt)?.endedAt;
  return all.filter(
    ({ actor, createdAt }) => actor.kind !== 'human' && (end === undefined || createdAt <= end),
  );
}

// The picture each name is among them: the newest one attached under it that is a picture.
function picturesOf(files: readonly EvidenceRecord[]): Map<string, EvidenceRecord> {
  return new Map(
    files.filter(({ kind }) => kind === 'image').map((file) => [oneLine(file.filename), file]),
  );
}

export type MissingPicture = {
  file: string;
  box: string;
  image: string;
  // There is a file of that name, and it is no picture; or only the person attached one, which is
  // never shown in an agent's drawing.
  notPicture?: true;
  theirs?: true;
};

// The boxes of the diagrams just attached (`ids`), or of the newest version of each, whose picture
// the item has not. Never a reason to refuse: they are drawn with their words, and it is said.
export function missingPictures(
  project: Project,
  itemId: string,
  ids?: readonly number[],
): MissingPicture[] {
  const item = requireItem(project.db, itemId);
  const all = selectEvidence(project.db, item.id);
  const rounds = roundsOfItem(project, item);
  const theirs = new Set(
    all.filter(({ actor }) => actor.kind === 'human').map(({ filename }) => oneLine(filename)),
  );
  const versions = ids
    ? all.filter(({ id, kind }) => kind === 'diagram' && ids.includes(id))
    : [...diagramChains(project, item.id, rounds).values()].map(
        (chain) => chain.at(-1) as EvidenceRecord,
      );
  return versions.flatMap((file) => {
    const read = docOfEvidence(project, file);
    if (!read.ok) return [];
    const files = filesFor(all, rounds, file);
    const pictures = picturesOf(files);
    const names = new Set(files.map(({ filename }) => oneLine(filename)));
    return read.doc.nodes.flatMap(({ id, image }): MissingPicture[] => {
      if (image === undefined || pictures.has(image)) return [];
      const missing = { file: file.filename, box: id, image };
      if (names.has(image)) return [{ ...missing, notPicture: true }];
      return [theirs.has(image) ? { ...missing, theirs: true } : missing];
    });
  });
}

// Said after an attach, or a handoff (`handedIn`: no file can be added until it comes back).
export function missingPictureLines(
  itemId: string,
  list: readonly MissingPicture[],
  handedIn = false,
): string[] {
  return list.map(({ file, box, image, notPicture, theirs }) => {
    const why = notPicture
      ? 'is a file of it but no picture'
      : theirs
        ? 'only the person attached, and theirs is not shown in a drawing'
        : 'is not attached to it';
    const next = handedIn
      ? 'the person sees it with its words alone'
      : `it is drawn with its words until you attach the picture: otea attach ${itemId} <png|jpg|webp|gif>`;
    return `${plainLine(file)}: box ${box} names the picture ${quoteAgent(image)}, which ${why} (${itemId}); ${next}.`;
  });
}

// The version of a diagram handed in a round before the newest one was: the one a review compares
// with. A version replaced within the same round is none.
export function versionBefore(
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
  if (!earlier) return read;
  const then = docOfEvidence(project, earlier);
  if (!then.ok) return { ...read, uncompared: { since: earlier.id, why: then.why } };
  read.since = earlier.id;
  if (earlier.filename !== newest.filename) read.formerly = earlier.filename;
  const facts = sinceFacts(then.doc, now.doc);
  read.changes = facts.changes;
  if (facts.followed.length > 0) read.renamed = facts.followed;
  read.rewritten = earlier.sha256 !== newest.sha256;
  if (facts.changes.length === 0 && dressOf(facts.was) !== dressOf(now.doc)) read.dressed = true;
  return read;
}

// What is read of a diagram and compared with nothing: why its form, and the pictures.
const dressOf = ({ why, nodes }: DiagramDoc) =>
  JSON.stringify([why, nodes.map(({ id, image }) => [id, image]).sort()]);

function comparisonOf(read: DiagramRead): string[] {
  const { since, changes = [], renamed = [], rewritten, uncompared } = read;
  if (uncompared)
    return [
      `No comparison with the round before (#${uncompared.since}): Otea cannot read it (${uncompared.why}).`,
    ];
  if (since === undefined) return [];
  const ids = renamed.map(
    ({ from, to, name }) =>
      `  box ${from} is now ${to} ${quoteAgent(name)}: the same box under a new id`,
  );
  const was =
    read.formerly === undefined
      ? []
      : [`formerly ${plainLine(read.formerly)}: the same diagram under another name.`];
  if (changes.length > 0)
    return [
      ...was,
      // The same count the review says.
      `Changed since the round before (#${since}), ${changes.length === 1 ? '1 change' : `${changes.length} changes`}:`,
      ...changes.map((change) => `  ${diagramChangeText(change)}`),
      ...ids,
    ];
  if (ids.length > 0)
    return [...was, `Only ids changed since the round before (#${since}):`, ...ids];
  if (read.dressed)
    return [
      ...was,
      `No change that counts since the round before (#${since}): the reason for the form or the pictures differ, and looks are not compared.`,
    ];
  return [
    ...was,
    rewritten
      ? `Only spacing or fields Otea does not read changed since the round before (#${since}): its zones, boxes and connections are the same.`
      : `Unchanged since the round before (#${since}).`,
  ];
}

function textOfRead(id: string, read: DiagramRead): string[] {
  const title = read.model?.title === undefined ? '' : ` ${quoteAgent(read.model.title)}`;
  const head = `${id} ${read.file} (#${read.evidence})${title}`;
  if (!read.model) return [head, `  Otea cannot read it: ${read.why}`];
  return [head, ...diagramText(read.model), ...comparisonOf(read)];
}

// The diagrams of an item, or the one of a name (`all` for every one).
export function itemDiagrams(
  project: Project,
  itemId: string,
  file: string,
): { data: { id: string; diagrams: DiagramRead[] }; text: string } {
  const item = requireItem(project.db, itemId);
  const rounds = roundsOfItem(project, item);
  const chains = diagramChains(project, item.id, rounds);
  if (chains.size === 0) throw new OteaError('not_found', `${item.id} has no diagram`);
  // An earlier name asks for its versions up to the last one under it.
  const named = (name: string): EvidenceRecord[] | undefined => {
    if (chains.has(name)) return chains.get(name);
    for (const versions of chains.values()) {
      const last = versions.findLastIndex(({ filename }) => filename === name);
      if (last >= 0) return versions.slice(0, last + 1);
    }
    return undefined;
  };
  const one = file === 'all' ? undefined : named(file);
  if (file !== 'all' && !one)
    throw new OteaError(
      'not_found',
      `${item.id} has no diagram ${file}: it has ${[...chains.keys()].join(', ')}`,
    );
  const diagrams = (one ? [one] : [...chains.values()]).map((versions) =>
    readOf(project, versions, versionBefore(versions, rounds)),
  );
  return {
    data: { id: item.id, diagrams },
    text: diagrams.flatMap((read) => textOfRead(item.id, read)).join('\n'),
  };
}

// One diagram as the page draws it: the same reading, with the version it was compared with, so what
// was taken out can still be shown. The page works out no difference of its own.
export function diagramForView(
  project: Project,
  itemId: string,
  file: string,
): DiagramRead & {
  was?: DiagramDoc;
  // The evidence number of each picture a box names, for the page to ask the evidence route for it:
  // those of `model`, and those of `was`, which may be older files under the same names.
  pictures?: Record<string, number>;
  wasPictures?: Record<string, number>;
} {
  if (file === 'all') throw new OteaError('not_found', 'Name one diagram of the item');
  const read = itemDiagrams(project, itemId, file).data.diagrams[0] as DiagramRead;
  const item = requireItem(project.db, itemId);
  const all = selectEvidence(project.db, item.id);
  const rounds = roundsOfItem(project, item);
  const newest = all.find(({ id }) => id === read.evidence);
  const earlier = all.find(({ id }) => id === read.since);
  const then = earlier && docOfEvidence(project, earlier);
  // The boxes followed to a new id are drawn under it, so none reads as taken out.
  const was = then?.ok && read.model ? sinceFacts(then.doc, read.model).was : undefined;
  const shown = (doc: DiagramDoc | undefined, version: EvidenceRecord | undefined) => {
    if (!doc || !version) return undefined;
    const known = picturesOf(filesFor(all, rounds, version));
    const named = doc.nodes.flatMap(({ image }) => {
      const picture = image === undefined ? undefined : known.get(image);
      return picture ? [[image as string, picture.id] as const] : [];
    });
    // `fromEntries` makes each name a key of its own, `__proto__` too.
    return named.length ? Object.fromEntries(named) : undefined;
  };
  const pictures = shown(read.model, newest);
  const wasPictures = shown(was, earlier);
  return {
    ...read,
    ...(was ? { was } : {}),
    ...(pictures ? { pictures } : {}),
    ...(wasPictures ? { wasPictures } : {}),
  };
}

// A box the person proposes, on the file it is proposed on.
export type NewBox = ProposedBox & { evidence: number };

// The place of a note on an arrow, a box or a proposed change, checked against the file the note is
// on and named from it. A node pinned on any other file is kept as it is said. `together`: the boxes
// proposed in the same batch as this note, which its arrow may join whichever comes first.
export function placeOfNote(
  project: Files,
  file: EvidenceRecord,
  place: AnyPlace,
  together: readonly NewBox[] = [],
  // The note being changed, which takes no id from itself.
  except?: number,
): { place: AnyPlace } | { error: string } {
  if (place.kind !== 'node' && place.kind !== 'edge' && place.kind !== 'proposal') return { place };
  const read = file.kind === 'diagram' ? docOfEvidence(project, file) : undefined;
  if (!read?.ok) {
    if (place.kind === 'node') return { place: { kind: 'node', node: place.node } };
    const why = read ? `Otea cannot read it (${read.why})` : 'it is no diagram';
    return { error: `${file.filename} has nothing to point at: ${why}` };
  }
  const onIt = notesOf(selectEvents(project.db, file.itemId)).flatMap((note) => {
    const said = note.anchor?.evidence === file.id ? note.anchor.place : undefined;
    return note.note !== except && said?.kind === 'proposal' ? [{ said, open: !note.answer }] : [];
  });
  const proposed = onIt.flatMap(({ said, open }) =>
    said.op === 'add-node' && said.id !== undefined
      ? [{ id: said.id, label: said.label, open }]
      : [],
  );
  return placeOnDiagram(place, read.doc, file.filename, {
    taken: proposed.filter(({ open }) => open).map(({ id }) => id),
    joinable: [...proposed, ...together.filter(({ evidence }) => evidence === file.id)],
    arrows: onIt.flatMap(({ said }) => (said.op === 'add-edge' ? [proposedArrowId(said)] : [])),
  });
}
