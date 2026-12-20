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

// What goes up with the branch before main: the approved commit, or a chain of merges of the base into it
// (each with the line already built as its first parent and a commit of the base as its second), and
// nothing else.
describe('the branch that goes up before main', () => {
  const w = landWorld();

  it('is refused with a commit nobody reviewed on it, and nothing goes up', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const branch = w.git('-C', w.treeOf(id), 'rev-parse', '--abbrev-ref', 'HEAD');
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    w.approveHeld(id);
    // After the approval the branch got a commit that nobody reviewed (not pushed), and main moved.
    writeFileSync(join(w.treeOf(id), 'other.txt'), 'not reviewed\n');
    w.git('-C', w.treeOf(id), 'add', '-A');
    w.git('-C', w.treeOf(id), 'commit', '-q', '-m', 'after the approval');
    w.moveRemote({ 'elsewhere.txt': 'x\n' });
    const result = await w.landHere(id);
    expect(result.kind, JSON.stringify(result)).not.toBe('landed');
    expect(w.onRemote('rev-parse', `refs/heads/${branch}`)).toBe(tip);
    expect(w.done(id)).toBe(false);
  }, 300_000);

  it('takes a second merge of the base on top of the first one a cut try made', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.approveHeld(id);
    // A try that was cut after merging the base once (main moved), and main moved again since.
    w.moveRemote({ 'elsewhere.txt': 'one\n' });
    w.git('-C', w.treeOf(id), 'fetch', '-q', 'origin');
    w.git('-C', w.treeOf(id), 'merge', '-q', '--no-edit', 'origin/main');
    w.moveRemote({ 'elsewhere2.txt': 'two\n' });
    const result = await w.landHere(id);
    expect(result.kind, JSON.stringify(result)).toBe('landed');
    expect(w.onRemote('show', 'main:elsewhere.txt')).toBe('one');
    expect(w.onRemote('show', 'main:elsewhere2.txt')).toBe('two');
    expect(w.onRemote('show', 'main:shared.txt')).toBe('two');
  }, 300_000);
});

// Checks that all need a screen run nothing on a merge: it lands, and the person is told, in plain
// words, that no check ran on it.
describe('a merge no check could run on', () => {
  const w = landWorld();

  it('lands and says so on the item', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.project(
      (p) =>
        void setChecks(
          p,
          '*',
          { checks: [{ name: 'looks', run: 'node nope.mjs', when: 'manual' }] },
          person,
        ),
    );
    w.moveRemote({ 'other.txt': 'changed elsewhere\n' });
    w.approveHeld(id);
    const result = await w.landHere(id);
    expect(result.kind, JSON.stringify(result)).toBe('landed');
    const closing = w.project((p) =>
      selectEvents(p.db, id)
        .filter(({ type, data }) => type === 'transitioned' && String(data.to) === 'done')
        .at(-1),
    );
    expect(closing?.data.reasonOf).toMatchObject({ key: 'merge_unchecked_manual' });
    expect(String(closing?.data.reason)).toContain('ran no check on the merge');
  }, 300_000);
});

// A repository that asks every commit to be signed cannot take the merge Otea makes in silence (the
// signing program may ask for a passphrase): Otea stops before the merge and tells the person.
describe('a repository that requires signed commits', () => {
  const w = landWorld();

  it('stops before the merge it cannot sign in silence, and tells the person', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.git('config', 'commit.gpgsign', 'true');
    w.moveRemote({ 'other.txt': 'changed elsewhere\n' });
    const before = w.remoteMain();
    w.approveHeld(id);
    const result = await w.landHere(id);
    expect(result).toMatchObject({ kind: 'stopped', state: 'waiting-person' });
    if (result.kind === 'stopped') expect(result.reason.key).toBe('signing_required');
    expect(w.remoteMain()).toBe(before);
    expect(w.view(id)).toMatchObject({ by: 'person', state: 'waiting-person' });
  }, 300_000);
});
