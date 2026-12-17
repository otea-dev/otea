import type { PhoneBoard, PhoneReview, PhoneUndo, PhoneWhy } from '../../../src/app/phone-board.ts';
import type { Target } from '../../../src/core/board/model.ts';
import { apiUrl } from '../base.ts';
import { serverMessage, unreachable } from '../remote.ts';

// The phone's client for reading, publishing and undoing a board an agent drafted
// (src/server/boards.ts, app/phone-board.ts). A publish is sent now or not at all: it never goes
// into the offline queue, and a failure throws an Error whose message is the server's reason in
// words (or «unreachable»), with the refusal's kind for the page to act on.

export type { PhoneBoard, PhoneReview, PhoneUndo, PhoneWhy };

export type ReviewRead = Extract<PhoneReview, { ok: true }>;

export class ReviewError extends Error {
  readonly status: number;
  readonly kind: string | undefined;

  constructor(message: string, status: number, kind: string | undefined) {
    super(message);
    this.name = 'ReviewError';
    this.status = status;
    this.kind = kind;
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, payload?: unknown): Promise<T> {
  const response = await fetch(apiUrl(path), {
    method,
    headers: {
      accept: 'application/json',
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  }).catch(() => {
    throw new ReviewError(unreachable(), 0, 'unreachable');
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (response.ok) return body as T;
  const kind = (body as { error?: { details?: { kind?: unknown } } } | undefined)?.error?.details
    ?.kind;
  throw new ReviewError(
    serverMessage(body, response.status),
    response.status,
    typeof kind === 'string' ? kind : undefined,
  );
}

const board = (id: string) => `/api/boards/${encodeURIComponent(id)}`;

export function fetchReview(id: string): Promise<PhoneReview> {
  return call('GET', `${board(id)}/phone-review`);
}

export function fetchUndo(
  id: string,
  set: { alongside?: readonly string[]; pair?: string } = {},
): Promise<PhoneUndo> {
  const query = new URLSearchParams();
  if (set.alongside?.length) query.set('alongside', set.alongside.join(','));
  if (set.pair) query.set('pair', set.pair);
  const tail = query.size ? `?${query}` : '';
  return call('GET', `${board(id)}/phone-undo${tail}`);
}

// What a publish sends: exactly what was read (each board's stamp and the plan's suggestion for the
// items of a removed step), and the person's «Entiendo qué cambia» when the change asks for it.
export type PublishAsk = {
  review: ReviewRead;
  acknowledged: boolean;
};

const movesOf = (b: PhoneBoard): Record<string, Target> => b.moves;

export type Published = { version: number; repeated?: true };

export async function publishReviewed({
  review,
  acknowledged,
}: PublishAsk): Promise<Array<{ id: string; version: number }>> {
  const [main, ...others] = review.boards;
  if (!main) throw new ReviewError(unreachable(), 0, undefined);
  if (review.mode === 'pair' && review.pair) {
    const child = others[0];
    if (!child) throw new ReviewError(unreachable(), 0, undefined);
    const result = await call<{
      parent: { version: number } | null;
      child: { version: number } | null;
    }>('POST', '/api/boards/publish-pair', {
      parent: main.id,
      child: child.id,
      moves: { parent: movesOf(main), child: movesOf(child) },
      draftStamps: { parent: main.draftStamp, child: child.draftStamp },
      ...(acknowledged ? { acknowledged: true } : {}),
    });
    return [
      { id: main.id, version: result.parent?.version ?? 1 },
      { id: child.id, version: result.child?.version ?? 1 },
    ];
  }
  const result = await call<Published>('POST', `${board(main.id)}/publish`, {
    moves: movesOf(main),
    draftStamp: main.draftStamp,
    closeRequest: true,
    ...(others.length
      ? {
          alongside: others.map(({ id }) => id),
          alongsideStamps: Object.fromEntries(others.map((b) => [b.id, b.draftStamp])),
        }
      : {}),
    ...(acknowledged ? { acknowledged: true } : {}),
  });
  return [
    { id: main.id, version: result.version },
    ...others.map((b) => ({ id: b.id, version: 1 })),
  ];
}

// The undo of what this phone published: each board says the version it undoes, so a retry never
// undoes the publish before.
export async function undoPublished(
  published: ReadonlyArray<{ id: string; version: number }>,
  mode: ReviewRead['mode'],
): Promise<void> {
  const [main, ...others] = published;
  if (!main) return;
  const undoes = Object.fromEntries(published.map(({ id, version }) => [id, version]));
  if (mode === 'pair' && others[0]) {
    await call('POST', '/api/boards/restore-pair', {
      parent: main.id,
      child: others[0].id,
      versions: { parent: previous(main.version), child: previous(others[0].version) },
      undoes: { parent: main.version, child: others[0].version },
    });
    return;
  }
  await call('POST', `${board(main.id)}/restore`, {
    version: previous(main.version),
    undoes,
    ...(others.length ? { alongside: others.map(({ id }) => id) } : {}),
  });
}

// The version a publish of `version` returns to (null for a first publish). The server returns to
// the one before whatever is asked for a phone, so this only has to be a valid body.
const previous = (version: number): number | null => (version > 1 ? version - 1 : null);
