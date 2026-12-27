import { basename } from 'node:path';
import type { Context } from 'hono';
import { z } from 'zod';
import type { GivenAnswer, MessageFileInput } from '../app/conversation.ts';
import type { SentFile } from '../app/intake.ts';
import type { Performer } from '../core/authority.ts';
import {
  MAX_MESSAGE_CHARS,
  MAX_MESSAGE_FILES,
  MESSAGE_KINDS,
  type MessageKind,
} from '../core/conversation.ts';
import { DIAGRAM_LIMITS } from '../core/diagram.ts';
import { KEPT_SHAPES, MAX_VIA } from '../core/diagram-hand.ts';
import {
  ARROW_WIDTHS,
  HUES,
  ICONS,
  LIKINGS,
  LINES,
  type Liking,
  type LookChanges,
  likingOfStored,
  SHAPES,
} from '../core/diagram-look.ts';
import {
  EVIDENCE_ROLES,
  type EvidenceRole,
  MAX_EVIDENCE_BYTES,
  MAX_EVIDENCE_MB,
} from '../core/evidence.ts';
import { SURFACE_HEADER, type Surface } from '../core/surface.ts';
import { RejectedRequest } from './errors.ts';
import { clientOf, type Session } from './session.ts';
import { formOf, type UploadedFile } from './uploads.ts';

export const HUMAN_IN_UI: Performer = { actor: { kind: 'human', name: 'human' }, channel: 'ui' };

// Where a request of the person's came from (core/surface.ts): the phone's page, the desk's page,
// or a direct call with the person's session, which carries no page header.
export function surfaceOf(c: Context): Surface {
  if (c.req.header(SURFACE_HEADER) === undefined) return 'api';
  return clientOf(c).kind === 'device' ? 'phone' : 'desk';
}

// `choice`: on a board item that carries options, the one the person picks with this approval.
const MoveBody = z.object({
  to: z.string().min(1),
  reason: z.string().optional(),
  choice: z.object({ option: z.string().min(1), comment: z.string().optional() }).optional(),
  // The hand-off a review's approval looked at.
  handoff: z.string().optional(),
  // The files the page said are no longer the ones handed in (app/items.ts).
  shownChanged: z.array(z.number()).optional(),
});

export type MoveRequest = {
  to: string;
  reason?: string;
  choice?: { option: string; comment?: string };
  handoff?: string;
  shownChanged?: number[];
};

const UndoBody = z.union([
  z.object({ from: z.string().min(1) }),
  z.object({ release: z.literal(true) }),
]);

const ReassignBody = z.object({ agent: z.string().min(1) });

const WaitingOnBody = z.object({ who: z.string() });

const JSON_TYPE = 'application/json';
const FORM_TYPE = 'multipart/form-data';

function mediaOf(contentType: string | undefined): string | undefined {
  return contentType?.split(';')[0]?.trim().toLowerCase();
}

export const bringsForm = (contentType: string | undefined): boolean =>
  mediaOf(contentType) === FORM_TYPE;

// The form of a request that brings files, read as it arrived (server/uploads.ts): its text parts,
// each given once, and its file parts.
function formParts(c: Context, invalid: () => RejectedRequest) {
  const form = formOf(c.req.raw);
  if (!form || form.invalid) throw invalid();
  if (form.failed !== undefined) throw form.failed;
  return {
    text(name: string): string | undefined {
      const [one, ...more] = form.values(name);
      return typeof one === 'string' && more.length === 0 ? one : undefined;
    },
    files: form.values('file').filter((part) => typeof part !== 'string'),
  };
}

export function assertSignedIn(c: Context, auth: Session, purpose = 'act from the UI'): void {
  if (!auth.canWrite(c)) {
    throw new RejectedRequest(401, 'unauthorized', `Sign in with "otea open" to ${purpose}`);
  }
}

// The page's own origin alone, for a write whose body is not JSON (dictation's audio).
export function assertOrigin(c: Context): void {
  if (ownOrigin(c)) return;
  const origin = c.req.header('origin');
  throw new RejectedRequest(403, 'forbidden_origin', `Origin "${origin ?? ''}" is not allowed`);
}

export function ownOrigin(c: Context): boolean {
  const client = clientOf(c);
  const scheme = client.kind !== 'local' && client.secure ? 'https' : 'http';
  return c.req.header('origin') === `${scheme}://${c.req.header('host')}`;
}

// A write comes from a page this server served, as JSON: no other site can forge one. Creating an
// item may also come as a form, to carry the files it is filed with (withFiles); the origin check
// covers both. A phone on Tailscale opens the UI over HTTPS, so its pages' origin is https://.
export function assertSameOrigin(c: Context, withFiles = false): void {
  assertOrigin(c);
  const media = mediaOf(c.req.header('content-type'));
  if (media === JSON_TYPE || (withFiles && media === FORM_TYPE)) return;
  const expected = withFiles ? `${JSON_TYPE} or ${FORM_TYPE}` : JSON_TYPE;
  throw new RejectedRequest(415, 'unsupported_media_type', `Send the body as ${expected}`);
}

// Writes come signed in, from the UI's own origin (assertSameOrigin).
export function assertWritable(c: Context, auth: Session, withFiles = false): void {
  assertSignedIn(c, auth);
  assertSameOrigin(c, withFiles);
}

// The signed-in browser on this computer and no paired device.
export function assertDesk(c: Context, auth: Session): void {
  assertSignedIn(c, auth);
  if (!auth.canConfigure(c)) {
    throw new RejectedRequest(
      403,
      'forbidden',
      'Only the browser on this computer, signed in with "otea open", changes the project setup',
      { kind: 'desk_only' },
    );
  }
}

// Changes to the project's setup (paths, presets, boards) come from this computer's signed-in
// browser, from the UI's own origin: a paired device may act on items but not reconfigure the project.
export function assertConfigurable(c: Context, auth: Session): void {
  assertDesk(c, auth);
  assertSameOrigin(c);
}

export async function moveRequest(c: Context): Promise<MoveRequest> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = MoveBody.safeParse(raw);
  if (!parsed.success) {
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"to": string, "reason"?: string, "choice"?: {"option": string, "comment"?: string}}',
    );
  }
  const { to, reason, choice, handoff, shownChanged } = parsed.data;
  return {
    to,
    ...(handoff === undefined ? {} : { handoff }),
    ...(shownChanged === undefined ? {} : { shownChanged }),
    ...(reason === undefined ? {} : { reason }),
    ...(choice === undefined
      ? {}
      : {
          choice: {
            option: choice.option,
            ...(choice.comment === undefined ? {} : { comment: choice.comment }),
          },
        }),
  };
}

const UpdateBody = z.object({ fields: z.record(z.string(), z.string()) });

// The fields the person fills on the item page (its own step's "Rellenar").
export async function updateRequest(c: Context): Promise<{ fields: Record<string, string> }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = UpdateBody.safeParse(raw);
  if (!parsed.success) {
    throw new RejectedRequest(400, 'invalid_body', 'Expected {"fields": {[key]: string}}');
  }
  return { fields: parsed.data.fields };
}

const CreateBody = z.object({
  collection: z.string().min(1),
  type: z.string().min(1).optional(),
  parent: z.string().min(1).optional(),
  fields: z.record(z.string(), z.string()),
  // One entry per file part, in order: where each file goes.
  evidence: z
    .array(
      z.object({
        role: z.enum(EVIDENCE_ROLES).optional(),
        module: z.string().min(1).optional(),
        // The person's marks on this picture: checked against the file (core/marks.ts).
        marks: z.unknown().optional(),
      }),
    )
    .optional(),
});

const CREATE_SHAPE =
  '{"collection": string, "type"?: string, "parent"?: string, "fields": {[key]: string}}';

// At most this many files come with a new item, each within the evidence limit.
export const MAX_INTAKE_FILES = 10;

// The largest body a create may send: its files and some room for the rest of the form.
export const MAX_CREATE_BYTES = MAX_INTAKE_FILES * MAX_EVIDENCE_BYTES + 1024 * 1024;

// `type` may be left out when the collection's preset has a single type; `parent` creates a child;
// `files`, sent as a form, are attached to it as evidence in the same write.
export type CreateRequest = {
  collection: string;
  type?: string;
  parent?: string;
  title: string;
  fields: Record<string, string>;
  files: SentFile[];
};

function invalidCreate(detail = ''): RejectedRequest {
  return new RejectedRequest(400, 'invalid_body', `Expected ${CREATE_SHAPE}${detail}`);
}

type Place = { role?: EvidenceRole | undefined; module?: string | undefined; marks?: unknown };

function fileOf(file: UploadedFile, place: Place = {}): SentFile {
  const filename = basename(file.name.replaceAll('\\', '/'));
  if (filename === '' || filename === '.' || filename === '..') {
    throw new RejectedRequest(400, 'invalid_body', 'Each file needs a name');
  }
  if (file.size > MAX_EVIDENCE_BYTES) {
    throw new RejectedRequest(
      413,
      'evidence_too_large',
      `${filename} is over the ${MAX_EVIDENCE_MB} MB evidence limit`,
    );
  }
  return {
    filename,
    bytes: file.content,
    ...(place.role === undefined ? {} : { role: place.role }),
    ...(place.module === undefined ? {} : { module: place.module }),
    ...(place.marks === undefined ? {} : { marks: place.marks }),
  };
}

// The files of a message or a note, each with its marks: `marks` has one entry per file part, in
// order, null for a file with none.
function markedFiles(
  parts: readonly UploadedFile[],
  marks: readonly unknown[] = [],
): MessageFileInput[] {
  if (marks.length > parts.length) {
    throw new RejectedRequest(400, 'invalid_body', 'Each marks entry needs its file part');
  }
  const files = parts.map((part, at) => fileOf(part, { marks: marks[at] }));
  return files.map(({ filename, bytes, marks: said }) => ({
    filename,
    bytes,
    ...(said === undefined || said === null ? {} : { marks: said }),
  }));
}

// The item as JSON, or as a form: its JSON in the `item` part and each file in a `file` part, in
// the order of `evidence`.
async function readCreate(c: Context): Promise<{ raw: unknown; files: UploadedFile[] }> {
  if (!bringsForm(c.req.header('content-type'))) {
    return { raw: await c.req.json().catch(() => undefined), files: [] };
  }
  const { text, files } = formParts(c, () => invalidCreate(' as the "item" part of the form'));
  const item = text('item');
  if (item === undefined) throw invalidCreate(' as the "item" part of the form');
  let raw: unknown;
  try {
    raw = JSON.parse(item);
  } catch {
    throw invalidCreate(' as the "item" part of the form');
  }
  return { raw, files };
}

export async function createRequest(c: Context): Promise<CreateRequest> {
  const { raw, files } = await readCreate(c);
  const parsed = CreateBody.safeParse(raw);
  if (!parsed.success) throw invalidCreate();
  const { collection, type, parent, fields, evidence = [] } = parsed.data;
  if (files.length > MAX_INTAKE_FILES) {
    throw new RejectedRequest(400, 'invalid_body', `Send at most ${MAX_INTAKE_FILES} files`);
  }
  if (evidence.length > files.length) {
    throw new RejectedRequest(400, 'invalid_body', 'Each evidence entry needs its file part');
  }
  const { title = '', ...rest } = fields;
  return {
    collection,
    ...(type === undefined ? {} : { type }),
    ...(parent === undefined ? {} : { parent }),
    title,
    fields: rest,
    files: files.map((file, at) => fileOf(file, evidence[at])),
  };
}

const Places = z.array(
  z.object({
    role: z.enum(EVIDENCE_ROLES).optional(),
    module: z.string().min(1).optional(),
    // The person's marks on this picture: checked against the file (core/marks.ts).
    marks: z.unknown().optional(),
  }),
);

// Files the person adds to an item that exists (ONB-18), as a form: each file in a "file" part,
// and optionally where each goes and what is marked on it, as JSON in an "evidence" part (one
// entry per file, in order).
export async function attachRequest(c: Context): Promise<SentFile[]> {
  const invalid = (detail: string) => new RejectedRequest(400, 'invalid_body', detail);
  if (!bringsForm(c.req.header('content-type'))) {
    throw invalid('Send the files as a form, each in a "file" part');
  }
  const { text, files } = formParts(c, () =>
    invalid('Send the files as a form, each in a "file" part'),
  );
  const evidence = text('evidence');
  if (files.length === 0) throw invalid('Send at least one file, in a "file" part');
  if (files.length > MAX_INTAKE_FILES) throw invalid(`Send at most ${MAX_INTAKE_FILES} files`);
  let places: z.infer<typeof Places> = [];
  if (evidence !== undefined) {
    let raw: unknown;
    try {
      raw = JSON.parse(evidence);
    } catch {
      raw = undefined;
    }
    const parsed = Places.safeParse(raw);
    if (!parsed.success)
      throw invalid('Expected "evidence" as [{"role"?: string, "module"?: string}]');
    places = parsed.data;
  }
  if (places.length > files.length) throw invalid('Each evidence entry needs its file part');
  return files.map((one, at) => fileOf(one, places[at]));
}

const MessageBody = z.object({
  text: z.string(),
  replyTo: z.number().int().positive().optional(),
  // What they were looking at: its shape and the items and board it names are checked by the app
  // layer (checkedContext), which answers with the reason.
  context: z.unknown().optional(),
  // The open topic it is written in, and the message it cites.
  topic: z.string().min(1).max(20).optional(),
  cites: z.number().int().positive().optional(),
  marks: z.array(z.unknown()).optional(),
});

const MESSAGE_SHAPE =
  '{"text": string, "replyTo"?: number, "topic"?: "t12", "cites"?: number, "context"?: {"view": "item"|"board"|"toca"|"triage", "items"?: string[], "board"?: string, "filter"?: string, "about"?: string}}';

// What the person says in the conversation: the text and, when it answers one, the message it
// follows; the files come with it.
export type MessageRequest = {
  text: string;
  replyTo?: number;
  context?: unknown;
  topic?: string;
  cites?: number;
  files: MessageFileInput[];
};

// What the person says, as JSON, or as a form: its JSON in the `message` part and each file in a
// `file` part.
async function readMessage(
  c: Context,
  invalid: () => RejectedRequest,
): Promise<{ raw: unknown; parts: UploadedFile[] }> {
  if (!bringsForm(c.req.header('content-type'))) {
    return { raw: await c.req.json().catch(() => undefined), parts: [] };
  }
  const { text, files } = formParts(c, invalid);
  const message = text('message');
  if (message === undefined) throw invalid();
  try {
    return { raw: JSON.parse(message), parts: files };
  } catch {
    throw invalid();
  }
}

// The person's message as JSON, or as a form: its JSON in the `message` part and each file in a
// `file` part (the way a new item comes with its files).
export async function messageRequest(c: Context): Promise<MessageRequest> {
  const invalid = (detail = '') =>
    new RejectedRequest(400, 'invalid_body', `Expected ${MESSAGE_SHAPE}${detail}`);
  const { raw, parts } = await readMessage(c, () => invalid(' as the "message" part of the form'));
  const parsed = MessageBody.safeParse(raw);
  if (!parsed.success) throw invalid();
  if (parts.length > MAX_MESSAGE_FILES) {
    throw new RejectedRequest(400, 'invalid_body', `Send at most ${MAX_MESSAGE_FILES} files`);
  }
  const files = markedFiles(parts, parsed.data.marks);
  return {
    text: parsed.data.text,
    ...(parsed.data.replyTo === undefined ? {} : { replyTo: parsed.data.replyTo }),
    ...(parsed.data.context === undefined ? {} : { context: parsed.data.context }),
    ...(parsed.data.topic === undefined ? {} : { topic: parsed.data.topic }),
    ...(parsed.data.cites === undefined ? {} : { cites: parsed.data.cites }),
    files,
  };
}

const CaptureBody = z.object({ text: z.string(), marks: z.array(z.unknown()).optional() }).strict();

const CAPTURE_SHAPE = '{"text": string}';

// What the person captures in the Bandeja: the text and the files that come with it, as JSON or as
// a form (its JSON in the `message` part, each file in a `file` part), as a message comes.
export async function captureRequest(c: Context): Promise<MessageRequest> {
  const invalid = (detail = '') =>
    new RejectedRequest(400, 'invalid_body', `Expected ${CAPTURE_SHAPE}${detail}`);
  const { raw, parts } = await readMessage(c, () => invalid(' as the "message" part of the form'));
  const parsed = CaptureBody.safeParse(raw);
  if (!parsed.success) throw invalid();
  if (parts.length > MAX_MESSAGE_FILES) {
    throw new RejectedRequest(400, 'invalid_body', `Send at most ${MAX_MESSAGE_FILES} files`);
  }
  return { text: parsed.data.text, files: markedFiles(parts, parsed.data.marks) };
}

const KindBody = z.object({ kind: z.enum(MESSAGE_KINDS) });

// The person's correction of a turn: one tap, `request` or `consultation`.
export async function kindRequest(c: Context): Promise<MessageKind> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = KindBody.safeParse(raw);
  if (!parsed.success) {
    throw new RejectedRequest(
      400,
      'invalid_body',
      `Expected {"kind": ${MESSAGE_KINDS.map((kind) => `"${kind}"`).join(' | ')}}`,
    );
  }
  return parsed.data.kind;
}

const TopicBodies = {
  name: z.object({ name: z.string().max(400) }).strict(),
  join: z.object({ into: z.string().min(1).max(20) }).strict(),
  move: z
    .object({
      to: z.string().min(1).max(20).optional(),
      name: z.string().max(400).optional(),
      from: z.string().min(1).max(20).optional(),
      also: z.boolean().optional(),
    })
    .strict(),
};

// The person's acts on topics, each a few bytes of JSON.
export async function topicRequest<K extends keyof typeof TopicBodies>(
  c: Context,
  kind: K,
): Promise<z.infer<(typeof TopicBodies)[K]>> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = TopicBodies[kind].safeParse(raw);
  if (!parsed.success) {
    const shape = {
      name: '{"name": string}',
      join: '{"into": "t12"}',
      move: '{"to": "t12"} or {"name": string}, with "from"?: "t12", "also"?: boolean',
    }[kind];
    throw new RejectedRequest(400, 'invalid_body', `Expected ${shape}`);
  }
  return parsed.data as z.infer<(typeof TopicBodies)[K]>;
}

const CLIENT_KEY = /^[A-Za-z0-9_-]{1,128}$/;

// The create's Idempotency-Key, when the client sends one: a phone resending a capture it queued
// offline gets the item the first send made instead of a second one.
export function clientKeyOf(c: Context): string | undefined {
  const key = c.req.header('idempotency-key');
  if (key === undefined) return undefined;
  if (!CLIENT_KEY.test(key)) {
    throw new RejectedRequest(
      400,
      'invalid_idempotency_key',
      'Idempotency-Key takes 1 to 128 letters, digits, "-" or "_"',
    );
  }
  return key;
}

// Whose idempotency keys these are: each paired device has its own, and the desk's browser is one
// more, so one client's key never answers another's.
export function keyScopeOf(c: Context): string {
  const client = clientOf(c);
  return client.kind === 'device' ? `device:${client.device.id}` : 'desk';
}

const LinkBody = z.object({ kind: z.string().min(1), other: z.string().min(1) });

// A relation from the item in the path: `kind` as `otea link` takes it, `other` the item it points to.
export type LinkRequest = { kind: string; other: string };

export async function linkRequest(c: Context): Promise<LinkRequest> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = LinkBody.safeParse(raw);
  if (!parsed.success) {
    throw new RejectedRequest(400, 'invalid_body', 'Expected {"kind": string, "other": string}');
  }
  return parsed.data;
}

const BriefBody = z.object({
  ids: z.array(z.string().min(1)).min(1),
  limits: z.array(z.string()).optional(),
  success: z.array(z.string()).optional(),
});

// The items a brief covers, in the order the person put them, and its limits and success lines.
export type BriefBodyRequest = { ids: string[]; limits?: string[]; success?: string[] };

export async function briefRequest(c: Context): Promise<BriefBodyRequest> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = BriefBody.safeParse(raw);
  if (!parsed.success) {
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"ids": string[], "limits"?: string[], "success"?: string[]}',
    );
  }
  const { ids, limits, success } = parsed.data;
  return {
    ids,
    ...(limits === undefined ? {} : { limits }),
    ...(success === undefined ? {} : { success }),
  };
}

const PathBody = z.object({ path: z.string().min(1) });

export async function pathRequest(c: Context): Promise<{ path: string }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = PathBody.safeParse(raw);
  if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', 'Expected {"path": string}');
  return parsed.data;
}

const RelinkBody = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  force: z.boolean().optional(),
});

// Moves a linked path to where its repo went; `force` relinks a folder that holds another repo.
export type RelinkRequest = { from: string; to: string; force: boolean };

export async function relinkRequest(c: Context): Promise<RelinkRequest> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = RelinkBody.safeParse(raw);
  if (!parsed.success) {
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"from": string, "to": string, "force"?: boolean}',
    );
  }
  const { from, to, force = false } = parsed.data;
  return { from, to, force };
}

// Takes back the person's last move (the state it left, as the client saw it), or their last
// restart or reassign of a stuck item ({"release": true}).
export async function undoRequest(c: Context): Promise<{ from: string } | { release: true }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = UndoBody.safeParse(raw);
  if (!parsed.success) {
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"from": string} or {"release": true}',
    );
  }
  return 'from' in parsed.data ? { from: parsed.data.from } : { release: true };
}

// Leaves a stuck item for the agent named.
export async function reassignRequest(c: Context): Promise<{ agent: string }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = ReassignBody.safeParse(raw);
  if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', 'Expected {"agent": string}');
  return parsed.data;
}

// Marks an item that waits for the person as waiting on someone else: who, in their own words.
export async function waitingOnRequest(c: Context): Promise<{ who: string }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = WaitingOnBody.safeParse(raw);
  if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', 'Expected {"who": string}');
  return parsed.data;
}

const NoteAnchorBody = z.object({
  evidence: z.number().int().positive(),
  seconds: z.number().min(0).optional(),
  line: z.number().int().positive().optional(),
  quote: z.string().optional(),
  // The quote is a whole paragraph of a document, not a phrase of it (P5-R2-8).
  whole: z.boolean().optional(),
  node: z.string().optional(),
  page: z.number().int().positive().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  w: z.number().optional(),
  h: z.number().optional(),
  // The typed place (core/note-place.ts, checked where the note is left) and the round it was
  // drawn on while two were compared.
  place: z.unknown().optional(),
  round: z.number().int().positive().optional(),
});

const NoteBody = z.object({ text: z.string(), anchor: NoteAnchorBody.optional() });

export type NoteAnchorRequest = {
  evidence: number;
  seconds?: number;
  line?: number;
  quote?: string;
  whole?: boolean;
  node?: string;
  page?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  place?: unknown;
  round?: number;
};

export type NoteRequest = { text: string; anchor?: NoteAnchorRequest };

const PlaceBody = z.object({ place: z.unknown() });

// A proposed change of a diagram as it should be now: the place, checked where it is kept.
export async function placeRequest(c: Context): Promise<{ place: unknown }> {
  const parsed = PlaceBody.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', 'Expected {"place": object}');
  return { place: parsed.data.place };
}

const StoredMarksBody = z.object({
  marks: z.union([z.null(), z.record(z.string(), z.unknown())]),
  version: z.number().int().nonnegative(),
});

// What is marked now on a picture already stored, or null to take it all off; what the marks hold
// is checked against the picture where they are kept (core/marks-check.ts).
export async function storedMarksRequest(c: Context): Promise<{ marks: unknown; version: number }> {
  const parsed = StoredMarksBody.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) {
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"marks": object or null, "version": number}',
    );
  }
  return { marks: parsed.data.marks, version: parsed.data.version };
}

// A phone's note: what it was written on, and, sent again under the same key, which writing of it
// this is (1 the first) or that it was taken back (server/note-once.ts).
const PhoneNoteBody = NoteBody.extend({
  on: z
    .object({
      round: z.number().int().positive(),
      handoff: z.string(),
      phase: z.enum(['review', 'work']),
    })
    .nullable()
    .optional(),
  rev: z.number().int().positive().optional(),
  withdraw: z.boolean().optional(),
});

export type PhoneNoteRequest = NoteRequest & {
  on?: { round: number; handoff: string; phase: 'review' | 'work' } | null;
  rev?: number;
  withdraw?: boolean;
};

const AnswerBody = z.object({ text: z.string() });

// The person's answer to an agent's question: its text.
export async function answerRequest(c: Context): Promise<{ text: string }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = AnswerBody.safeParse(raw);
  if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', 'Expected {"text": string}');
  return { text: parsed.data.text };
}

// What the person gives an agent's question: their words, one of its options by number, or the
// decision left to the agent; always with the number of the question it answers, so an answer to
// a question that has since changed is refused.
const question = z.number().int().positive();
const ChosenAnswerBody = z.union([
  z.object({ question, text: z.string().max(MAX_MESSAGE_CHARS) }).strict(),
  z.object({ question, option: z.number().int().positive() }).strict(),
  z.object({ question, delegate: z.literal(true) }).strict(),
]);

export type ChosenAnswer = { question: number } & (
  | { text: string }
  | { option: number }
  | { delegate: true }
);

// What the person gives a question of the assistant's: the same, with no question number (the
// question is the message the route names).
const AssistantAnswerBody = z.union([
  z.object({ text: z.string() }).strict(),
  z
    .object({
      option: z.number().int().positive(),
      // The person's edit of the note a card sends back with.
      note: z.string().max(MAX_MESSAGE_CHARS).optional(),
      // What the person adds to an option that needs their own words.
      explain: z.string().max(MAX_MESSAGE_CHARS).optional(),
    })
    .strict(),
  z.object({ delegate: z.literal(true) }).strict(),
  // «Ya no hace falta»: the person puts the question away.
  z.object({ dismiss: z.literal(true) }).strict(),
]);

export async function assistantAnswerRequest(c: Context): Promise<GivenAnswer> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = AssistantAnswerBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"text": string}, {"option": number}, {"delegate": true} or {"dismiss": true}',
    );
  return parsed.data;
}

export async function chosenAnswerRequest(c: Context): Promise<ChosenAnswer> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = ChosenAnswerBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"question": number} with {"text": string}, {"option": number} or {"delegate": true}',
    );
  return parsed.data;
}

// A reason is a line or two: capped so a page cannot keep a wall of text on an item.
const WaiveBody = z.object({ part: z.string().min(1), reason: z.string().max(500).optional() });

// The person's waiver of a file a step asks for: the part, by name or id, and why.
export async function waiveRequest(c: Context): Promise<{ part: string; reason?: string }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = WaiveBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(400, 'invalid_body', 'Expected {"part": string, "reason"?: string}');
  const { part, reason } = parsed.data;
  return { part, ...(reason === undefined ? {} : { reason }) };
}

// A note from the person to the agent at work: its text, and the evidence it is on, if any.
export async function noteRequest(c: Context): Promise<PhoneNoteRequest> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = PhoneNoteBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"text": string, "anchor"?: {"evidence": number, "seconds"?: number, "line"?: number, "quote"?: string, "whole"?: boolean, "node"?: string, "x"?: number, "y"?: number, "w"?: number, "h"?: number, "place"?: {"kind": "zone" | "lines" | "text" | "cell" | "path" | "time" | "node" | "edge" | "proposal" | "item", ...}, "round"?: number}}',
    );
  const { text, anchor, on, rev, withdraw } = parsed.data;
  return {
    text,
    ...(anchor === undefined ? {} : { anchor: anchorOf(anchor) }),
    ...(on === undefined ? {} : { on }),
    ...(rev === undefined ? {} : { rev }),
    ...(withdraw === undefined ? {} : { withdraw }),
  };
}

// A note's anchor as the app takes it: what the request holds of it, nothing else.
function anchorOf(anchor: z.infer<typeof NoteAnchorBody>): NoteAnchorRequest {
  const { evidence, seconds, line, quote, whole, node, page, x, y, w, h, place, round } = anchor;
  return {
    evidence,
    ...(seconds === undefined ? {} : { seconds }),
    ...(line === undefined ? {} : { line }),
    ...(quote === undefined ? {} : { quote }),
    ...(whole === true ? { whole } : {}),
    ...(node === undefined ? {} : { node }),
    ...(page === undefined ? {} : { page }),
    ...(x === undefined ? {} : { x }),
    ...(y === undefined ? {} : { y }),
    ...(w === undefined ? {} : { w }),
    ...(h === undefined ? {} : { h }),
    ...(place === undefined ? {} : { place }),
    ...(round === undefined ? {} : { round }),
  };
}

const OpenedBody = z.object({ evidence: z.number().int().positive() });

// A file the person opened in the reader: its evidence id.
export async function openedRequest(c: Context): Promise<{ evidence: number }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = OpenedBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(400, 'invalid_body', 'Expected {"evidence": number}');
  return parsed.data;
}

const Coordinate = z.number().gte(-100_000).lte(100_000);
// Read as a list of pairs: a zod record passes over a box or an arrow named `__proto__`.
const byId = <T extends z.ZodType>(value: T, max: number) =>
  z
    .preprocess(
      (given) =>
        given && typeof given === 'object' && !Array.isArray(given) ? Object.entries(given) : null,
      z.array(z.tuple([z.string(), value.nullable()])).max(max),
    )
    .transform((entries) => Object.fromEntries(entries as [string, z.infer<T> | null][]));
const Port = z.strictObject({ side: z.enum(['l', 'r', 't', 'b']), at: Coordinate });
// A Mermaid file's names are as long as it wrote them: this is far past any of them.
const Named = z.string().max(2000);
// Where a box stands.
const Spot = z.object({ x: Coordinate, y: Coordinate });
const HandBody = z.strictObject({
  path: z
    .strictObject({ from: Port, to: Port, via: z.array(Coordinate).max(MAX_VIA) })
    .exactOptional(),
  // How far along its arrow the words sit.
  label: z.number().gte(0).lte(1).exactOptional(),
  // What it was made for: the arrow's two boxes and where they stood, its words, and how many
  // arrows went from the one box to the other.
  ends: z.tuple([Named, Named]),
  words: Named,
  among: z.number().int().min(1).max(DIAGRAM_LIMITS.edges),
  places: z.tuple([Spot, Spot]),
});
// A box or an arrow of a Mermaid file is named as the file names it, however long: which ids the
// diagram has is asked of it (app/diagram-layout.ts), and the body's own limit bounds them.
const LayoutBody = z.object({
  file: z.string().min(1).max(300),
  positions: byId(Spot, DIAGRAM_LIMITS.nodes).default({}),
  // Room to give back, at once, every shape kept for a file and every arrow it has now.
  paths: byId(HandBody, KEPT_SHAPES + DIAGRAM_LIMITS.edges).optional(),
});

// Where the person put boxes of a diagram and how they shaped its arrows, by their ids; null takes
// one back.
export async function layoutRequest(c: Context): Promise<z.infer<typeof LayoutBody>> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = LayoutBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(
      400,
      'invalid_body',
      `Expected {"file": string, "positions": {"<node id>": {"x": number, "y": number} | null}, "paths": {"<arrow id>": {"path"?, "label"?, "ends", "words", "among", "places"} | null}}, at most ${DIAGRAM_LIMITS.nodes} boxes, ${KEPT_SHAPES + DIAGRAM_LIMITS.edges} arrows and ${MAX_VIA} turns an arrow`,
    );
  return parsed.data;
}

const Colour = z.enum([...HUES, 'none']);
const StyleBody = z.strictObject({ colour: z.boolean(), kinds: z.boolean(), icons: z.boolean() });
const LooksBody = z.strictObject({
  file: z.string().min(1).max(300),
  boxes: byId(
    z.strictObject({
      shape: z.enum(SHAPES).exactOptional(),
      color: Colour.exactOptional(),
      icon: z.enum([...ICONS, 'none']).exactOptional(),
      // The evidence number of a picture of the item (checked against it, app/diagram-looks.ts).
      picture: z.union([z.number().int().positive(), z.literal('none')]).exactOptional(),
    }),
    DIAGRAM_LIMITS.nodes,
  ).optional(),
  arrows: byId(
    z.strictObject({
      color: Colour.exactOptional(),
      line: z.enum(LINES).exactOptional(),
      width: z.enum(ARROW_WIDTHS).exactOptional(),
      // The arrow it is chosen for, where its id only counts it.
      words: Named.exactOptional(),
      among: z.number().int().min(1).max(DIAGRAM_LIMITS.edges).exactOptional(),
    }),
    DIAGRAM_LIMITS.edges,
  ).optional(),
  style: StyleBody.nullable().optional(),
});

// `style` is what a page of the version before sends: its three switches.
const StylePreferenceBody = z.union([
  z.strictObject({ liking: z.enum(LIKINGS).nullable() }),
  z.strictObject({ style: StyleBody.nullable() }),
]);

// Where the person likes their diagrams to start; null forgets it.
export async function styleRequest(c: Context): Promise<Liking | undefined> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = StylePreferenceBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(400, 'invalid_body', 'Expected {"liking": "agent" | "sober" | null}');
  return 'liking' in parsed.data
    ? (parsed.data.liking ?? undefined)
    : likingOfStored(parsed.data.style);
}

// What the person chose for boxes and arrows of a diagram, by their ids, or for all of it; null
// takes a choice away. Only names from Otea's own lists.
export async function looksRequest(c: Context): Promise<{ file: string; changes: LookChanges }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = LooksBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"file": string, "boxes"?: {"<id>": look | null}, "arrows"?: {"<id>": look | null}, "style"?: {"colour", "kinds", "icons"} | null}, with names from Otea’s lists',
    );
  const { file, boxes, arrows, style } = parsed.data;
  return {
    file,
    changes: {
      ...(boxes ? { boxes } : {}),
      ...(arrows ? { arrows } : {}),
      ...(style === undefined ? {} : { style }),
    },
  };
}

const OrderBody = z.object({ collection: z.string().min(1), ids: z.array(z.string().min(1)) });

// "Fijar el orden" from a board's matrix: the items, in order.
export async function orderRequest(c: Context): Promise<{ collection: string; ids: string[] }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = OrderBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"collection": string, "ids": string[]}',
    );
  return parsed.data;
}

const PinBody = z.object({ ids: z.array(z.string().min(1)).min(1), pinned: z.boolean() });

// "Poner arriba" / "Quitar de arriba": the items, and whether they go on top.
export async function pinRequest(c: Context): Promise<{ ids: string[]; pinned: boolean }> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = PinBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(400, 'invalid_body', 'Expected {"ids": string[], "pinned": boolean}');
  return parsed.data;
}

const VerdictBody = z.enum(['ok', 'fix']);

const MarkBody = z.object({
  evidence: z.number().int().positive(),
  seen: z.boolean().optional(),
  // null takes the verdict back.
  verdict: VerdictBody.nullable().optional(),
  round: z.number().int().positive().optional(),
  // The hand-off a phone said it on, for one it sends late.
  handoff: z.string().max(200).optional(),
});

export type MarkRequest = {
  evidence: number;
  seen?: boolean;
  verdict?: 'ok' | 'fix' | null;
  round?: number;
  knownAt?: string | null;
  handoff?: string;
};

const SaidMarkBody = MarkBody.extend({ knownAt: z.string().max(64).nullable().optional() });

// A file of a hand-in the person looked at, or judged: seen, ok or has to change.
export async function markRequest(c: Context): Promise<MarkRequest> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = SaidMarkBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"evidence": number, "seen"?: boolean, "verdict"?: "ok" | "fix" | null, "round"?: number}',
    );
  const { evidence, seen, verdict, round, knownAt, handoff } = parsed.data;
  return {
    ...(handoff === undefined ? {} : { handoff }),
    ...(knownAt === undefined ? {} : { knownAt }),
    evidence,
    ...(seen === undefined ? {} : { seen }),
    ...(verdict === undefined ? {} : { verdict }),
    ...(round === undefined ? {} : { round }),
  };
}

const SendBackBody = z.object({
  // The round the review was of: a send-back of any other is refused.
  round: z.number().int().positive(),
  // Each with the id the device gave it, where it has one: the same id and words are one note.
  notes: z.array(NoteBody.extend({ id: z.string().regex(CLIENT_KEY).optional() })).max(200),
  verdicts: z
    .array(MarkBody.omit({ round: true, handoff: true }))
    .max(1000)
    .optional(),
  reason: z.string().optional(),
  // The way back picked, where the page offers several.
  to: z.string().optional(),
  // The hand-off the review read.
  handoff: z.string().optional(),
});

export type SendBackRequest = {
  round: number;
  notes: { text: string; anchor?: NoteAnchorRequest; client?: string }[];
  verdicts: { evidence: number; seen?: boolean; verdict?: 'ok' | 'fix' | null }[];
  reason?: string;
  to?: string;
  handoff?: string;
};

// The person's send-back of a review as one request: all its notes, the verdicts given, and why.
export async function sendBackRequest(c: Context): Promise<SendBackRequest> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = SendBackBody.safeParse(raw);
  if (!parsed.success)
    throw new RejectedRequest(
      400,
      'invalid_body',
      'Expected {"round": number, "notes": [{"text": string, "anchor"?: {…as a note}}], "verdicts"?: [{"evidence": number, "verdict"?: "ok" | "fix" | null, "seen"?: boolean}], "reason"?: string}',
    );
  const { round, notes, verdicts, reason, to, handoff } = parsed.data;
  return {
    round,
    ...(to === undefined ? {} : { to }),
    ...(handoff === undefined ? {} : { handoff }),
    notes: notes.map(({ text, anchor, id }) => ({
      text,
      ...(id === undefined ? {} : { client: id }),
      ...(anchor === undefined ? {} : { anchor: anchorOf(anchor) }),
    })),
    verdicts: (verdicts ?? []).map(({ evidence, seen, verdict }) => ({
      evidence,
      ...(seen === undefined ? {} : { seen }),
      ...(verdict === undefined ? {} : { verdict }),
    })),
    ...(reason === undefined ? {} : { reason }),
  };
}
