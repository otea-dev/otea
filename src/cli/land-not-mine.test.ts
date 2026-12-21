import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getItem, updateItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { pendingOf, pendingText } from '../app/pending.ts';
import { guardedBranch } from '../core/board/model.ts';
import { reasonText } from '../core/landing-reason.ts';
import { landWorld, person } from './land-testing.ts';

// The two stops where Otea does not land an approved item and has nothing of its own to say about it:
// what state the item is left in, whose turn it is and what the person and the agent are offered. The
// words of each (src/core/landing-reason.ts, ui/src/i18n) say exactly that.
const now = () => new Date().toISOString();

describe('an approved item whose Rama changed', () => {
  const w = landWorld();

  it('the Rama changed after the handoff: it says so, the land step is the agent’s and the gate holds the push', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    // (the desk and the commands freeze the Rama in a review; a record changed some other way is what
    // the landing must still not take for the branch the person approved)
    w.project((p) => {
      const guard = guardedBranch(liveBoardOf(p, 'Cambios')?.def ?? ({} as never));
      updateItem(p, { id, fields: { [guard?.id ?? '']: 'otra/rama' }, actor: person } as never);
    });
    w.approveHeld(id);
    const result = await w.landHere(id);
    expect(result.kind).toBe('not_mine');
    if (result.kind !== 'not_mine') return;
    // It is not «no commit was recorded»: a commit was, of another branch.
    expect(result.reason.key).toBe('branch_changed_after');
    expect(reasonText(result.reason)).toContain('hand it in again');
    // Otea lands nothing and has no landing to show; the item waits for an agent, nobody of the person's.
    expect(w.view(id)).toBeUndefined();
    w.project((p) => {
      expect(getItem(p, id).turn).toBe('agent');
      expect(pendingText(pendingOf(p, now))).toContain('Nothing waits for the person');
      expect(pendingText(pendingOf(p, now))).toContain('approved, waiting to land');
    });
    // What the agent is offered: the land step, with the gate refusing what was never reviewed, and the
    // way back to the doing step so it is reviewed again.
    const gate = await w.asAgent(id)('check', '--gate', 'push', '--branch', 'otra/rama');
    expect(gate.code).toBe(19);
    expect(gate.err + gate.out).toContain('reviewed again');
  }, 240_000);
});

describe('an approved item with no commit recorded', () => {
  const w = landWorld();

  it('no commit was recorded at the handoff: the land step is the agent’s, with nothing to hold what it pushes to', async () => {
    // A hand-in that went to review by `otea move`, with a diff and a reason and no commit recorded.
    const id = 'CAM-1';
    const agent = w.asAgent(id);
    await agent(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'x',
      '--field',
      'Qué quiero=x',
      '--json',
    );
    await agent('claim', id);
    await agent(
      'update',
      id,
      '--field',
      'Cómo lo valido=existe',
      '--field',
      'Clase de cambio=Otro',
    );
    await agent('handoff', id);
    await agent('next', '--collection', 'Cambios', '--claim', '--copy');
    const patch = join(w.scratch(), 'x.diff');
    writeFileSync(
      patch,
      'diff --git a/q.txt b/q.txt\nnew file mode 100644\n--- /dev/null\n+++ b/q.txt\n@@ -0,0 +1 @@\n+q\n',
    );
    expect((await agent('attach', id, patch, '--role', 'single')).code).toBe(0);
    const moved = await agent('move', id, 'Hacerlo (en revisión)', '--reason', 'hecho; probado');
    expect(moved.code, moved.err).toBe(0);
    w.approveHeld(id);
    const result = await w.landHere(id);
    expect(result).toMatchObject({ kind: 'not_mine', reason: { key: 'no_tip' } });
    if (result.kind !== 'not_mine') return;
    expect(reasonText(result.reason)).toContain('no gate can hold');
    expect(w.view(id)).toBeUndefined();
    w.project((p) => {
      expect(getItem(p, id).turn).toBe('agent');
      expect(pendingText(pendingOf(p, now))).toContain('Nothing waits for the person');
    });
    // The agent lands it as before, and the gate has nothing to hold the push to: it is allowed.
    const gate = await agent('check', '--gate', 'push', '--branch', 'cambio/CAM-1-x');
    expect(gate.code).toBe(0);
  }, 240_000);
});
