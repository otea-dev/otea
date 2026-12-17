import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { mergeAgentDraft, requestAgentDraft } from '../app/agent-draft.ts';
import {
  archiveBoard,
  archivePlan,
  deleteBoardForever,
  deletePlan,
  listArchivedBoards,
  unarchiveBoard,
} from '../app/board-archive.ts';
import {
  boardProblems,
  createBoard,
  createBoardSet,
  discardDraft,
  getBoardRecord,
  listBoardSummaries,
  listTemplates,
  publishBoard,
  publishedFrom,
  publishPair,
  publishPlan,
  restoreBoard,
  restorePair,
  saveDraft,
} from '../app/boards.ts';
import {
  boardsExist,
  phoneReview,
  phoneSetOf,
  phoneUndo,
  publishFromPhone,
  publishPairFromPhone,
  restoreFromPhone,
  restorePairFromPhone,
} from '../app/phone-board.ts';
import type { Project } from '../app/project.ts';
import { LANGS, type Lang } from '../core/board/templates.ts';
import { OteaError } from '../core/errors.ts';
import type { ChangeFeed } from './changes.ts';
import { RejectedRequest } from './errors.ts';
import { clientOf, type Session } from './session.ts';
import { assertConfigurable, assertSameOrigin, assertSignedIn } from './writes.ts';

// Studio's boards: drafts, publish (with its plan), restore and discard, and the templates. Reads
// are open like the rest of the API; every write changes how the project works, so, like Studio's
// other writes, it comes from this computer's signed-in browser.
//
// The bodies and answers here are the shapes the UI's board-studio/api.ts reads.

const lang = z.enum(LANGS as [Lang, ...Lang[]]);

const CreateBody = z.strictObject({
  name: z.string(),
  item: z.string().optional(),
  template: z.string().optional(),
  lang,
});

const SetBody = z.strictObject({
  set: z.string(),
  lang,
  boards: z.array(z.strictObject({ name: z.string().optional(), item: z.string().optional() })),
});

const DraftBody = z.strictObject({
  definition: z.unknown(),
  baseVersion: z.number().int().positive().nullable(),
  draftStamp: z.string().nullable().optional(),
  // What a tab opened before this release still sends: the language it read the draft in. Nothing
  // reads it any more (a board is read and saved in its own language), but a tab left open must keep
  // saving, so it is taken and dropped.
  readIn: z.unknown().optional(),
});

const PublishBody = z.strictObject({
  moves: z.record(z.string(), z.string()),
  draftStamp: z.string().nullable().optional(),
  closeRequest: z.boolean().optional(),
  // The never-published boards its template set made with it: they go live with it.
  alongside: z.array(z.string()).optional(),
  // A paired phone's publish (phone-board.ts): the stamp of each board of the set it read (the
  // draftStamp is the main board's), and the person's «Entiendo qué cambia».
  alongsideStamps: z.record(z.string(), z.string()).optional(),
  acknowledged: z.boolean().optional(),
});

const RestoreBody = z.strictObject({
  version: z.number().int().positive().nullable(),
  alongside: z.array(z.string()).optional(),
  // A paired phone's undo: the version live that it undoes, per board (itself and those alongside).
  undoes: z.record(z.string(), z.number().int().positive()).optional(),
});

const Moves = z.record(z.string(), z.string());
const Stamp = z.string().nullable();
const Version = z.number().int().positive().nullable();

// A board that "se divide en" another and that board; a role is acted on when it is named.
const PublishPairBody = z.strictObject({
  parent: z.string(),
  child: z.string(),
  moves: z.strictObject({ parent: Moves.optional(), child: Moves.optional() }),
  draftStamps: z.strictObject({ parent: Stamp.optional(), child: Stamp.optional() }).optional(),
  closeRequests: z
    .strictObject({ parent: z.boolean().optional(), child: z.boolean().optional() })
    .optional(),
  acknowledged: z.boolean().optional(),
});

const RestorePairBody = z.strictObject({
  parent: z.string(),
  child: z.string(),
  versions: z.strictObject({ parent: Version.optional(), child: Version.optional() }),
  undoes: z
    .strictObject({
      parent: z.number().int().positive(),
      child: z.number().int().positive(),
    })
    .optional(),
});

// Drops the roles a body left out, so an absent role stays absent (exactOptionalPropertyTypes).
function roles<T>(value: { parent?: T | undefined; child?: T | undefined } | undefined) {
  return {
    ...(value?.parent === undefined ? {} : { parent: value.parent }),
    ...(value?.child === undefined ? {} : { child: value.child }),
  };
}

const AgentDraftBody = z.strictObject({
  name: z.string(),
  need: z.string(),
  agent: z.string().min(1).nullable(),
  lang,
});

const PhoneUndoBody = z.strictObject({
  alongside: z.array(z.string()).optional(),
  pair: z.string().optional(),
});

const MergeBody = z.strictObject({ evidence: z.number().int().positive() });

const EmptyBody = z.strictObject({});

// The board's name, typed by the person, when the delete takes items with it.
const DeleteBody = z.strictObject({ confirm: z.string().optional() });

const HUMAN = { kind: 'human' as const, name: 'human' };

async function body<T>(c: Context, schema: z.ZodType<T>, expected: string): Promise<T> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', `Expected ${expected}`);
  return parsed.data;
}

function langOf(c: Context): Lang {
  return c.req.query('lang') === 'es' ? 'es' : 'en';
}

// Who acts on a board's publish or its undo: this computer's signed-in desk, as always, or a paired
// phone, which reaches only these two acts, only for a board an agent drafted and handed in
// (app/phone-board.ts), and nothing else of the project's setup. The phone's own checks run again
// inside the transaction that publishes; here a request that cannot be the phone's is refused
// before anything is read.
function whoActs(c: Context, auth: Session): 'desk' | 'phone' {
  if (auth.canConfigure(c)) {
    assertConfigurable(c, auth);
    return 'desk';
  }
  assertSignedIn(c, auth);
  if (clientOf(c).kind !== 'device') assertConfigurable(c, auth);
  assertSameOrigin(c);
  return 'phone';
}

const keptOnTheDesk = (why?: string) =>
  new RejectedRequest(403, 'forbidden', 'This board is read and published on the computer', {
    kind: 'desk_only',
    ...(why === undefined ? {} : { why }),
  });

// The board a phone publishes must be one an agent handed in whose Pedido waits for the person.
// `repeat`: the publish was made already (its draft's stamp is on the event that closed its Pedido):
// a retry of it needs no Pedido waiting, and publishFromPhone answers it with what happened.
function phoneReaches(project: Project, anchor: string, repeat = false): void {
  const set = phoneSetOf(project, anchor);
  if (!set.ok && !repeat) throw keptOnTheDesk(set.why);
}

// An undo names boards that exist; what may be undone is decided inside its transaction, where a
// retry of an undo that went through says so.
function phoneKnows(project: Project, boards: readonly string[]): void {
  if (!boardsExist(project, boards)) throw keptOnTheDesk();
}

export function boardsApi(project: Project, feed: ChangeFeed, auth: Session): Hono {
  const id = (c: Context) => c.req.param('id') ?? '';
  return (
    new Hono()
      .get('/templates', (c) => c.json({ templates: listTemplates(langOf(c)) }))
      .get('/boards', (c) => c.json({ boards: listBoardSummaries(project) }))
      .post('/boards', async (c) => {
        assertConfigurable(c, auth);
        const input = await body(
          c,
          CreateBody,
          '{"name": string, "item"?: string, "template"?: string, "lang": "en" | "es"}',
        );
        const record = createBoard(project, {
          name: input.name,
          lang: input.lang,
          ...(input.item === undefined ? {} : { item: input.item }),
          ...(input.template === undefined ? {} : { template: input.template }),
        });
        feed.notify();
        return c.json(record, 201);
      })
      // A template that makes several boards: every one of them, as drafts, or none.
      .post('/boards/set', async (c) => {
        assertConfigurable(c, auth);
        const input = await body(
          c,
          SetBody,
          '{"set": string, "lang": "en" | "es", "boards": [{"name"?: string, "item"?: string}]}',
        );
        const records = createBoardSet(project, input);
        feed.notify();
        return c.json({ records }, 201);
      })
      // "Que lo esboce un agente": creates the Pedido and a waiting board (server slice).
      .post('/boards/agent-draft', async (c) => {
        assertConfigurable(c, auth);
        const input = await body(
          c,
          AgentDraftBody,
          '{"name": string, "need": string, "agent": string | null, "lang": "en" | "es"}',
        );
        const asked = requestAgentDraft(project, input);
        feed.notify();
        return c.json(asked, 201);
      })
      // The joined workspace's Publicar: both boards of a pair (or the one with changes), as one.
      .post('/boards/publish-pair', async (c) => {
        const who = whoActs(c, auth);
        const input = await body(
          c,
          PublishPairBody,
          '{"parent": id, "child": id, "moves": {"parent"?: moves, "child"?: moves}, "draftStamps"?: {"parent"?: string | null, "child"?: string | null}, "closeRequests"?: {"parent"?: boolean, "child"?: boolean}, "acknowledged"?: boolean}',
        );
        const sent = input.draftStamps;
        const repeat = [
          [input.parent, sent?.parent],
          [input.child, sent?.child],
        ].some(([board, stamp]) => !!board && !!stamp && publishedFrom(project, board, stamp));
        if (who === 'phone') {
          phoneReaches(project, input.parent, repeat);
          const { moves, draftStamps } = input;
          if (!moves.parent || !moves.child)
            throw new RejectedRequest(400, 'invalid_body', 'A phone publishes both boards');
          const result = publishPairFromPhone(
            project,
            { parent: input.parent, child: input.child },
            {
              boards: [input.parent, input.child],
              stamps: { [input.parent]: draftStamps?.parent, [input.child]: draftStamps?.child },
              moves: { [input.parent]: moves.parent, [input.child]: moves.child },
              acknowledged: input.acknowledged === true,
            },
          );
          feed.notify();
          return c.json(result);
        }
        const result = publishPair(project, {
          parent: input.parent,
          child: input.child,
          moves: roles(input.moves),
          draftStamps: roles(input.draftStamps),
          closeRequests: roles(input.closeRequests),
          by: HUMAN,
        });
        feed.notify();
        return c.json(result);
      })
      // Its Deshacer: both boards back, or neither.
      .post('/boards/restore-pair', async (c) => {
        const who = whoActs(c, auth);
        const input = await body(
          c,
          RestorePairBody,
          '{"parent": id, "child": id, "versions": {"parent"?: number | null, "child"?: number | null}, "undoes"?: {"parent": number, "child": number}}',
        );
        if (who === 'phone') {
          phoneKnows(project, [input.parent, input.child]);
          if (!input.undoes)
            throw new RejectedRequest(400, 'invalid_body', 'A phone says which publish it undoes');
          const pair = { parent: input.parent, child: input.child };
          const result = restorePairFromPhone(project, pair, {
            undoes: { [input.parent]: input.undoes.parent, [input.child]: input.undoes.child },
          });
          feed.notify();
          return c.json(result);
        }
        const result = restorePair(project, {
          parent: input.parent,
          child: input.child,
          versions: roles(input.versions),
          by: HUMAN,
        });
        feed.notify();
        return c.json(result);
      })
      // Archivados: the archived boards and their items, to read and search (board-archive.ts).
      .get('/boards/archived', (c) => c.json({ boards: listArchivedBoards(project) }))
      .get('/boards/:id/archive/plan', (c) => c.json(archivePlan(project, id(c))))
      .get('/boards/:id/delete/plan', (c) => c.json(deletePlan(project, id(c))))
      // Archiving, restoring and deleting a board are the person's, like publishing: only from
      // this computer's signed-in browser, never an agent, a forwarded request or a phone.
      .post('/boards/:id/archive', async (c) => {
        assertConfigurable(c, auth);
        await body(c, EmptyBody, '{}');
        const result = archiveBoard(project, id(c), { by: HUMAN });
        feed.notify();
        return c.json(result);
      })
      .post('/boards/:id/unarchive', async (c) => {
        assertConfigurable(c, auth);
        await body(c, EmptyBody, '{}');
        const result = unarchiveBoard(project, id(c), { by: HUMAN });
        feed.notify();
        return c.json(result);
      })
      .delete('/boards/:id', async (c) => {
        assertConfigurable(c, auth);
        const { confirm } = await body(c, DeleteBody, '{"confirm"?: string}');
        const result = deleteBoardForever(project, id(c), confirm === undefined ? {} : { confirm });
        feed.notify();
        return c.json(result);
      })
      .get('/boards/:id', (c) => {
        const record = getBoardRecord(project, id(c));
        const definition = (record.draft ?? record.live)?.definition;
        const problems = definition ? boardProblems(project, record.id, definition) : [];
        return c.json({ record, problems });
      })
      .put('/boards/:id/draft', async (c) => {
        assertConfigurable(c, auth);
        const input = await body(
          c,
          DraftBody,
          '{"definition": board, "baseVersion": number | null, "draftStamp"?: string | null}',
        );
        const saved = saveDraft(project, id(c), {
          definition: input.definition,
          baseVersion: input.baseVersion,
          ...(input.draftStamp === undefined ? {} : { draftStamp: input.draftStamp }),
          byPerson: true,
        });
        feed.notify();
        return c.json(saved);
      })
      .delete('/boards/:id/draft', (c) => {
        assertConfigurable(c, auth);
        const result = discardDraft(project, id(c));
        feed.notify();
        return c.json(result);
      })
      // Merges an agent's board draft (its evidence on the Pedido) into the draft (server slice).
      .post('/boards/:id/draft/merge', async (c) => {
        assertConfigurable(c, auth);
        const { evidence } = await body(c, MergeBody, '{"evidence": number}');
        const record = mergeAgentDraft(project, id(c), evidence, undefined, true);
        feed.notify();
        return c.json(record);
      })
      .post('/boards/:id/publish/plan', (c) => c.json(publishPlan(project, id(c))))
      // What the phone reads of a board an agent handed in, and whether it may publish it (a read,
      // like the plan): the stamp, the plans, the one rule for the acknowledgement.
      .get('/boards/:id/phone-review', (c) => c.json(phoneReview(project, id(c))))
      // Whether the phone can undo the publish it made, and if not why: the undo is tried and rolled
      // back, never guessed. It takes the database's write lock to try, so it is a POST the page asks
      // when it needs to (never a read, never answered from a cache), and a busy database says so.
      .post('/boards/:id/phone-undo', async (c) => {
        whoActs(c, auth);
        const input = await body(c, PhoneUndoBody, '{"alongside"?: [id], "pair"?: id}');
        try {
          return c.json(
            phoneUndo(project, {
              id: id(c),
              ...(input.alongside?.length ? { alongside: input.alongside } : {}),
              ...(input.pair ? { pair: { parent: id(c), child: input.pair } } : {}),
            }),
          );
        } catch (error) {
          if (error instanceof Error && /database is locked|busy/i.test(error.message))
            throw new RejectedRequest(503, 'busy', 'Otea is busy writing: ask again in a moment', {
              kind: 'busy',
            });
          throw error;
        }
      })
      .post('/boards/:id/publish', async (c) => {
        const who = whoActs(c, auth);
        const { moves, draftStamp, closeRequest, alongside, alongsideStamps, acknowledged } =
          await body(
            c,
            PublishBody,
            '{"moves": {[stepId]: stepId | "done"}, "draftStamp"?: string | null, "closeRequest"?: boolean, "alongside"?: [id], "alongsideStamps"?: {[id]: string}, "acknowledged"?: boolean}',
          );
        const repeat =
          typeof draftStamp === 'string' && !!publishedFrom(project, id(c), draftStamp);
        if (who === 'phone') {
          phoneReaches(project, id(c), repeat);
          const mates = alongside ?? [];
          // A stamp for a board that is not taken is a request that does not know what it publishes.
          if (Object.keys(alongsideStamps ?? {}).some((other) => !mates.includes(other)))
            throw new RejectedRequest(
              400,
              'invalid_body',
              'A stamp names a board that is not alongside',
            );
          const result = publishFromPhone(
            project,
            id(c),
            {
              boards: [id(c), ...mates],
              stamps: { [id(c)]: draftStamp, ...alongsideStamps },
              moves: { [id(c)]: moves },
              acknowledged: acknowledged === true,
            },
            mates,
          );
          feed.notify();
          return c.json(result);
        }
        const result = publishBoard(project, id(c), {
          moves,
          by: HUMAN,
          ...(draftStamp === undefined ? {} : { draftStamp }),
          ...(closeRequest === undefined ? {} : { closeRequest }),
          ...(alongside === undefined ? {} : { alongside }),
        });
        feed.notify();
        return c.json(result);
      })
      .post('/boards/:id/restore', async (c) => {
        const who = whoActs(c, auth);
        const { version, alongside, undoes } = await body(
          c,
          RestoreBody,
          '{"version": number | null, "alongside"?: [id], "undoes"?: {[id]: number}}',
        );
        if (who === 'phone') {
          phoneKnows(project, [id(c), ...(alongside ?? [])]);
          if (!undoes)
            throw new RejectedRequest(400, 'invalid_body', 'A phone says which publish it undoes');
          const record = restoreFromPhone(project, id(c), { undoes }, alongside ?? []);
          feed.notify();
          return c.json(record);
        }
        const record = restoreBoard(project, id(c), {
          version,
          by: HUMAN,
          ...(alongside === undefined ? {} : { alongside }),
        });
        feed.notify();
        return c.json(record);
      })
  );
}
