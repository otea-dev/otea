// What this device keeps unsent (files, and the words typed and not sent) leaves with what it
// belonged to: an unpaired device, a project the person deleted, a month. Preferences stay, and so do
// the captures and marks queued for a computer that did not answer: those go once it is paired again.

import { type StandingInput, standingOf } from '../../src/core/standing.ts';
import { dropFiles, KEPT_MS, sweepFiles } from './kept-files.ts';

// Names that carry their project's id right after these, up to a dot or a slash; the other names of
// one project carry it after a colon (`otea.capture.note:<id>`). Only that place is read, so a project
// called «main» or «bugs» takes no other entry with it. A new name is told apart in the test.
const BY_PROJECT = [
  'otea.talk.',
  'otea.askFree.',
  'otea.attempt.',
  'otea.new.',
  'otea.sending.',
  'otea.rule.',
  'otea.nextStep.',
  'otea.connected.',
  'otea.marks.',
  'otea.marks-lost.',
  'otea.review.aside.',
  'otea.review.unproposed.',
  // A project's boxes are named by its page's path (voice/kept.ts).
  'otea.voice.left./p/',
];
// The typed words, the ones of a send under way (outbox.ts), and the key of a send that had no
// answer (attempts.ts).
const TYPED = [
  'otea.talk.',
  'otea.askFree.',
  'otea.attempt.',
  'otea.new.',
  'otea.sending.',
  'otea.rule.',
  'otea.sendBack.',
  'otea.pick.',
  'otea.answer.',
  'otea.capture.note',
  'otea.capture.draft',
  'otea.review.drafts',
  'otea.review.unproposed.',
  'otea.mark.drafts',
  'otea.voice.left.',
  'otea.voice.moved',
];
// The ones that say when they were written, `{ at }`: they go after a month, as the files do.
const DATED = ['otea.capture.draft:', 'otea.new.', 'otea.attempt.'];

function dropWords(goes: (key: string, store: Storage) => boolean): void {
  try {
    const store = window.localStorage;
    const doomed: string[] = [];
    for (let at = 0; at < store.length; at += 1) {
      const key = store.key(at);
      if (key !== null && goes(key, store)) doomed.push(key);
    }
    for (const key of doomed) store.removeItem(key);
  } catch {
    // Storage off: nothing was kept.
  }
}

// The project an entry belongs to, when its name says one.
export function projectOf(key: string): string | undefined {
  const prefix = BY_PROJECT.find((each) => key.startsWith(each));
  if (prefix !== undefined) return key.slice(prefix.length).split(/[./]/)[0];
  return /^otea\.[^:/]+:([^./:]+)$/.exec(key)?.[1];
}

function dated(text: string | null): number | undefined {
  try {
    const { at } = JSON.parse(text ?? 'null') as { at?: unknown };
    return typeof at === 'number' ? at : undefined;
  } catch {
    return undefined;
  }
}

// The device was unpaired: nothing of what it held unsent stays.
export function wipeKept(): Promise<void> {
  dropWords((key) => TYPED.some((prefix) => key.startsWith(prefix)));
  return dropFiles(() => true);
}

// The pairing screen is where a device that lost its key lands, with no read of its own first.
export async function wipeIfUnpaired(): Promise<void> {
  try {
    const response = await fetch('/api/session', { headers: { accept: 'application/json' } });
    if (response.status !== 401) return;
    const body = (await response.json()) as { error?: { code?: unknown } };
    if (body.error?.code === 'unpaired') await wipeKept();
  } catch {
    // Away from the computer: it says nothing, and nothing goes.
  }
}

// Projects the person deleted: their files and the entries named for them go. Only a deletion
// says so: a project missing from a list may be on a drive that is away, or in a renamed folder.
export function dropProjects(deleted: ReadonlySet<string>): Promise<void> {
  dropWords((key) => deleted.has(projectOf(key) ?? ''));
  return dropFiles((project) => deleted.has(project));
}

// The computer's list of deleted projects. One it cannot tell apart (a live project has its id, two
// folders hold its data, its folder cannot be read) is left alone.
export function dropDeleted(listed: readonly (StandingInput & { id: string })[]): Promise<void> {
  const deleted = listed.filter((each) => standingOf(each).kind !== 'blocked');
  return dropProjects(new Set(deleted.map(({ id }) => id)));
}

// What has been there a month, once as the page starts.
export function sweepKept(): Promise<void> {
  dropWords((key, store) => {
    if (!DATED.some((prefix) => key.startsWith(prefix))) return false;
    const at = dated(store.getItem(key));
    return at !== undefined && at <= Date.now() - KEPT_MS;
  });
  return sweepFiles();
}
