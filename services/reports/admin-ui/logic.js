// What the page decides about the owner's work: which of what was typed is still an edit, what waits
// for an answer, and whether a write that failed may have been done. Nothing here touches the page.

const FIELDS = ['state', 'version', 'reply'];

export const takesVersion = (state) => state === 'in_progress' || state === 'done';

export const savedOf = (standing) => ({
  state: standing.state,
  version: standing.version ?? '',
  reply: standing.reply ?? '',
});

// Whether saving the draft would say nothing new.
export const same = (draft, saved) =>
  draft.state === saved.state &&
  (!takesVersion(draft.state) || draft.version.trim() === saved.version) &&
  draft.reply.trim() === saved.reply;

// Three ways: a field the owner changed since `base` stays, any other takes what is there now.
export function merge(base, mine, current) {
  return Object.fromEntries(
    FIELDS.map((field) => [
      field,
      mine[field].trim() === base[field] ? current[field] : mine[field],
    ]),
  );
}

// The draft a kept one comes back as over what is saved now; undefined when nothing of it is left.
export function restore(kept, current) {
  if (!kept) return;
  const draft = merge(kept.saved, kept.draft, current);
  return same(draft, current) ? undefined : draft;
}

export const waits = ({ state, reply }) => state === 'received' && !reply;
export const answered = ({ state, reply }) => state === 'received' && Boolean(reply);

// Of a write that failed: whether it may have been done all the same. `unavailable` is answered
// before anything is written, and `partial` says for itself what was done.
export function unknownWrite(status, body = {}) {
  if (status === undefined || status === 0) return true;
  // An answer that says it was fine and could not be read.
  if (status >= 200 && status < 300) return true;
  return status >= 500 && body.error !== 'unavailable' && body.error !== 'partial';
}

export function halfSaid({ done, uncertain }) {
  if (done.length) return 'Se guardó solo una parte.';
  return uncertain ? 'No se sabe si se guardó.' : 'No se guardó.';
}
