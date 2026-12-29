// The invitations as the panel makes, lists and revokes them. No code and no hash leaves here but
// the code of the one just made.

import { answer, Refusal } from '../answer.ts';
import type { Env } from '../env.ts';
import { mint, NAME } from '../invitations.ts';

export async function listInvitations(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    'SELECT i.id, i.name, i.created_at, i.last_used_at, i.revoked_at, ' +
      '(SELECT COUNT(*) FROM reports r WHERE r.invitation_id = i.id ' +
      'AND r.issue_number IS NOT NULL) AS comments ' +
      'FROM invitations i ORDER BY i.revoked_at IS NOT NULL, i.name COLLATE NOCASE, i.id',
  ).all<{
    id: number;
    name: string;
    created_at: number;
    last_used_at: number | null;
    revoked_at: number | null;
    comments: number;
  }>();
  return answer(200, {
    invitations: results.map((each) => ({
      id: each.id,
      name: each.name,
      createdAt: each.created_at,
      lastUsedAt: each.last_used_at,
      revokedAt: each.revoked_at,
      comments: each.comments,
    })),
  });
}

export async function createInvitation(env: Env, given: unknown, now: number): Promise<Response> {
  const { name } = (given ?? {}) as { name?: unknown };
  const typed = typeof name === 'string' ? name.trim() : '';
  if (!NAME.test(typed)) throw new Refusal(400, 'bad_name');
  const { code, hash } = await mint();
  const made = await env.DB.prepare(
    'INSERT INTO invitations (name, code_hash, created_at) VALUES (?, ?, ?) RETURNING id',
  )
    .bind(typed, hash, now)
    .first<{ id: number }>();
  return answer(201, { id: made?.id, name: typed, code });
}

export async function revokeInvitation(env: Env, id: number, now: number): Promise<Response> {
  const revoked = await env.DB.prepare(
    'UPDATE invitations SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL RETURNING name',
  )
    .bind(now, id)
    .first<{ name: string }>();
  if (!revoked) throw new Refusal(404, 'not_found');
  return answer(200, { name: revoked.name });
}
