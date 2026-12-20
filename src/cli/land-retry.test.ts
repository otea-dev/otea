import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openProject } from '../app/project.ts';
import { REASONS } from '../core/landing-reason.ts';
import { createServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { landWorld, type World } from './land-testing.ts';

// «Try again»: an approved item Otea could not land is landed again by one tap on the desk, which does
// what `otea land` does and says what happened after it, instead of sending the person to a terminal.
async function tryAgain(w: World, id: string) {
  const p = openProject(w.repo.dir);
  const server = createServer(p, { token: TOKEN, env: w.env() });
  try {
    const response = await server.app.request(
      `/p/${p.identity.id}/api/items/${id}/land`,
      {
        method: 'POST',
        headers: {
          host: LOCAL_HOST,
          cookie: SESSION_COOKIE,
          origin: `http://${LOCAL_HOST}`,
          'content-type': 'application/json',
        },
        body: '{}',
      },
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  } finally {
    server.close();
    p.db.close();
  }
}

describe('Try again on an approved item Otea could not land', () => {
  const w = landWorld();

  it('lands it once what stopped it is settled, and answers what happened', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    writeFileSync(
      join(w.remote, 'hooks', 'pre-receive'),
      '#!/bin/sh\necho "not today" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    w.approveHeld(id);
    const first = await w.landHere(id);
    expect(first.kind).toBe('stopped');
    expect(w.done(id)).toBe(false);
    // Still refused: the answer says so, with the reason, and nothing was closed.
    const again = await tryAgain(w, id);
    expect(again.status).toBe(200);
    expect(again.body.kind).toBe('stopped');
    expect(w.done(id)).toBe(false);
    // The person settled it at the remote: one tap lands it.
    rmSync(join(w.remote, 'hooks', 'pre-receive'));
    const landed = await tryAgain(w, id);
    expect(landed.status).toBe(200);
    expect(landed.body).toMatchObject({ kind: 'landed', commit: tip, base: 'main' });
    expect(w.done(id)).toBe(true);
    expect(w.remoteMain()).toBe(tip);
  }, 300_000);

  it('is never refused with a word about a terminal: no reason sends the person to otea land', () => {
    for (const [key, words] of Object.entries(REASONS))
      expect(words, key).not.toContain('otea land');
  });
});

// The count of waits for the remote starts again only at the person's own try (their terminal or the
// desk's Try again): an agent's `otea land` is a look, and never the person's word that the remote is
// worth asking again.
describe('who resets the waits for the remote', () => {
  const w = landWorld();
  const tries = (id: string) =>
    w.project(
      (p) =>
        (
          p.db.prepare('SELECT tries FROM landing WHERE item_id = ?').get(id) as
            | { tries: number }
            | undefined
        )?.tries ?? -1,
    );

  it('an agent’s `otea land` keeps the count of waits for the remote', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    writeFileSync(
      join(w.remote, 'hooks', 'pre-receive'),
      '#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/main" ]; then\n    echo "remote: error: GH006: Protected branch update failed" >&2\n    exit 1\n  fi\ndone\nexit 0\n',
      { mode: 0o755 },
    );
    w.approveHeld(id);
    await w.landHere(id);
    expect(tries(id)).toBe(1);
    const byAgent = await w.otea('land', id);
    expect(byAgent.code).not.toBe(0);
    // Asked again, the remote made it wait once more: 2, not 1.
    expect(tries(id)).toBe(2);
  }, 300_000);
});
