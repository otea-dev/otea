import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { getItem, moveItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { pendingOf } from '../app/pending.ts';
import { stateOf } from '../core/board/engine.ts';
import { waitsForPerson } from '../core/waiting.ts';
import { selectEvents } from '../store/queries.ts';
import { landWorld, person, until, type World } from './land-testing.ts';

// A landing is judged again right before each push: what the person did while it ran (sent the item
// back, turned the setting off) stops it before anything leaves their computer, and when the remote
// already took it, the person is told that main holds it although they sent it back, never silence.

// A check that tells it is running, and goes on only when the test lets it.
function gate(w: World): { gate: string; in: string; go: string } {
  const dir = w.scratch();
  const file = join(dir, 'gate.mjs');
  const inside = join(dir, 'in').replace(/\\/g, '/');
  const go = join(dir, 'go').replace(/\\/g, '/');
  writeFileSync(
    file,
    `import { existsSync, writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(inside)}, 'x');
const stop = Date.now() + 120000;
while (!existsSync(${JSON.stringify(go)}) && Date.now() < stop) await new Promise((r) => setTimeout(r, 50));
`,
  );
  w.project(
    (p) =>
      void setChecks(
        p,
        '*',
        { checks: [{ name: 'gate', run: `node "${file.replace(/\\/g, '/')}"` }] },
        person,
      ),
  );
  return { gate: file, in: inside, go };
}

// The person sends the item back to the step before its landing while it is being landed.
function sendBack(w: World, id: string): void {
  w.project((p) => {
    const board = liveBoardOf(p, 'Cambios');
    const first = board?.def.steps.find(({ name }) => name === 'Hacerlo');
    if (!first) throw new Error('no Hacerlo');
    moveItem(p, {
      id,
      to: stateOf({ step: first.id, phase: 'doing' }),
      actor: person,
      channel: 'ui',
      reason: 'No: not like this',
    });
  });
}

describe('a landing the person changes their mind about while it runs', () => {
  const w = landWorld();

  it('stops before the push when the item was sent back during its checks, and leaves main alone', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const branch = w.git('-C', w.treeOf(id), 'rev-parse', '--abbrev-ref', 'HEAD');
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    w.moveRemote({ 'other.txt': 'changed elsewhere\n' });
    const held = gate(w);
    w.approveHeld(id);
    const before = w.remoteMain();
    const landing = w.landHere(id);
    expect(await until(() => existsSync(held.in), 60_000), 'the checks never ran').toBe(true);
    sendBack(w, id);
    writeFileSync(held.go, 'x');
    const result = await landing;
    expect(result.kind, JSON.stringify(result)).not.toBe('landed');
    expect(w.remoteMain()).toBe(before);
    expect(w.git('-C', w.remote, 'branch', '--list')).not.toContain(w.treeOf(id));
    expect(w.done(id)).toBe(false);
    // The branch of the item went up as the agent handed it in, never with the merge made for the landing.
    expect(w.onRemote('rev-parse', `refs/heads/${branch}`)).toBe(tip);
  }, 300_000);

  it('stops before the push when the setting was turned off during its checks, and lets go of the hold', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.moveRemote({ 'other.txt': 'changed elsewhere\n' });
    const held = gate(w);
    w.approveHeld(id);
    const before = w.remoteMain();
    const landing = w.landHere(id);
    expect(await until(() => existsSync(held.in), 60_000), 'the checks never ran').toBe(true);
    w.project((p) => void setPaperwork(p, 'agent', person));
    writeFileSync(held.go, 'x');
    const result = await landing;
    expect(result.kind, JSON.stringify(result)).toBe('not_mine');
    expect(w.remoteMain()).toBe(before);
    expect(w.done(id)).toBe(false);
    // Otea's hold ended with its landing: an agent may land it now.
    w.project((p) => expect(getItem(p, id).lease?.holder).not.toBe('otea'));
  }, 300_000);

  it('says that main holds it when the remote took the push before the send-back reached it', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    // The person's own pre-push hook is what the push waits at: the send-back comes while it holds.
    const dir = w.scratch();
    const inside = join(dir, 'hook-in').replace(/\\/g, '/');
    const go = join(dir, 'hook-go').replace(/\\/g, '/');
    writeFileSync(
      join(w.repo.dir, '.git', 'hooks', 'pre-push'),
      `#!/bin/sh\necho x > "${inside}"\nn=0\nwhile [ ! -f "${go}" ] && [ $n -lt 1200 ]; do sleep 0.1; n=$((n+1)); done\nexit 0\n`,
      { mode: 0o755 },
    );
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    w.approveHeld(id);
    const landing = w.landHere(id);
    expect(await until(() => existsSync(inside), 60_000), 'the push never started').toBe(true);
    sendBack(w, id);
    writeFileSync(go, 'x');
    await landing;
    // Main took what the person approved, and the person is told so.
    expect(w.remoteMain()).toBe(tip);
    w.project((p) => {
      const item = getItem(p, id);
      expect(item.heldInMain?.commit).toBe(tip);
      expect(item.heldInMain?.base).toBe('main');
      expect(waitsForPerson(item, Date.now())).toBe(true);
      const entry = pendingOf(p).entries.find(({ ref }) => ref === id);
      expect(entry?.kind).toBe('step');
      expect(entry?.text).toContain('although you sent it back');
      expect(entry?.text).toContain(tip.slice(0, 7));
      expect(selectEvents(p.db, id).some(({ type }) => type === 'landed_against_send_back')).toBe(
        true,
      );
    });
    // And the landing never says it landed.
    expect(w.done(id)).toBe(false);
  }, 300_000);
});
