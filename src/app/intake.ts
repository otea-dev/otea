import type { Performer } from '../core/authority.ts';
import { checkMarks } from '../core/marks-check.ts';
import { transaction } from '../store/database.ts';
import type { EvidenceRecord } from '../store/queries.ts';
import {
  type EvidenceFile,
  placeFile,
  recordEvidence,
  sameSinceMoved,
  storeAttached,
} from './evidence.ts';
import { quickFacts } from './facts.ts';
import {
  type CreateItemInput,
  type Item,
  insertNewItem,
  requireWritableItem,
  systemClock,
} from './items.ts';
import type { Project } from './project.ts';

export type CreatedWithEvidence = Item & { evidence: EvidenceRecord[] };

// A file as the desk or a phone sends it with a new item: its marks as said, checked here.
export type SentFile = Omit<EvidenceFile, 'marks'> & { marks?: unknown };

// The files of one send as they are stored: their marks checked together, numbered across them.
function checked(files: readonly SentFile[]): EvidenceFile[] {
  const marks = checkMarks(files);
  return files.map(({ marks: _, ...file }, n) => ({
    ...file,
    ...(marks[n] ? { marks: marks[n] } : {}),
  }));
}

// A new item and the files it was filed with, in one write: every file is placed (size, module,
// role) before any is stored, and a refusal of any of them creates nothing.
export function createItemWithEvidence(
  project: Project,
  input: CreateItemInput & Performer,
  files: readonly SentFile[],
  now = systemClock,
): CreatedWithEvidence {
  const made = transaction(project.db, () => {
    const at = now();
    const { item, created } = insertNewItem(project, input, at);
    const placed = checked(files).map((file) => placeFile(project, item, file, input.actor, at));
    const evidence = placed.map((file) => recordEvidence(project, item.id, file, input, at));
    return { ...created, evidence };
  });
  quickFacts(project, made.evidence);
  return made;
}

// Files the person adds to an item that exists (ONB-18), in one write: every file is placed before
// any is stored, and a refusal of any of them attaches nothing. On a board they go where a person's
// files go (app/evidence.ts personsPlace): never into a part an agent hands, unless named. The
// same file again adds nothing until the item moves, as an agent's does (sameSinceMoved), and the
// entry it has is answered; one sent with marks is kept as it is.
export function attachFiles(
  project: Project,
  input: { id: string } & Performer,
  files: readonly SentFile[],
  now = systemClock,
): EvidenceRecord[] {
  const added: EvidenceRecord[] = [];
  const entries = transaction(project.db, () => {
    const item = requireWritableItem(project.db, input.id);
    const at = now();
    const placed = checked(files).map((file) => placeFile(project, item, file, input.actor, at));
    return placed.map((file) => {
      const same = file.marks ? undefined : sameSinceMoved(project, item.id, file);
      if (same) {
        // The same file again puts right a stored one that was changed.
        storeAttached(project, same.sha256, file.bytes);
        return same;
      }
      const entry = recordEvidence(project, item.id, file, input, at);
      added.push(entry);
      return entry;
    });
  });
  quickFacts(project, added);
  return entries;
}
