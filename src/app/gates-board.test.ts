import { describe, expect, it } from 'vitest';
import { cambios, step, tareasDeRepo } from '../core/board/testing.ts';
import { appendEvent, updateItemState } from '../store/queries.ts';
import { addCollection } from './collections.ts';
import { checkGate } from './gates.ts';
import { createItem, showItem, updateItem } from './items.ts';
import { markMerged } from './merged.ts';
import { memoryContext, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 12, 9, 0, tick++)).toISOString();

function repoTask(base?: string) {
  const ctx = memoryContext();
  const def = tareasDeRepo();
  const guard = def.parts.fbranch?.guard;
  if (guard && base !== undefined) guard.base = base;
  publishAs(ctx, def, 'brt', now);
  publishAs(ctx, cambios(), 'bcam', now);
  const parent = createItem(
    ctx,
    { collection: 'Cambios', title: 'Nube', fields: { fwhat: 'x' }, actor: you },
    now,
  );
  const task = createItem(
    ctx,
    {
      collection: 'Tareas de repo',
      title: 'API',
      fields: { frepo: 'api', fbranch: 'feat/x' },
      parent: parent.id,
      actor: you,
    },
    now,
  );
  return { ctx, id: task.id, parent: parent.id };
}

describe('gates on a board', () => {
  it('matches the protected branch and its repo by their hidden ids, and answers in words', () => {
    const { ctx, id } = repoTask();
    updateItemState(ctx.db, id, 'simpl', now());

    const push = checkGate(ctx, 'push', { branch: 'feat/x', repo: 'api' });
    expect(push).toMatchObject({ allowed: true, items: [{ id, allowed: true }] });
    expect(push.items[0]?.text).toBe(`push allowed: ${id} is being done in Implementar.`);
    expect(checkGate(ctx, 'push', { branch: 'feat/x', repo: 'web' }).items).toEqual([]);
    expect(checkGate(ctx, 'push', { branch: 'feat/y' }).items).toEqual([]);
  });

  it('refuses a push while the step is reviewed, and a merge until Done', () => {
    const { ctx, id } = repoTask();
    updateItemState(ctx.db, id, 'simpl__review', now());

    const push = checkGate(ctx, 'push', { branch: 'feat/x', repo: 'api' });
    expect(push.allowed).toBe(false);
    expect(push.items[0]?.text).toBe(
      `push refused: ${id} waits for the person to review Implementar; its branch can be pushed only while Implementar is being done.`,
    );
    // P5-R3-13: the other refusals had a line for the person in the board's language; this one
    // was English only.
    expect(push.person).toBe(
      `Para la persona: ${id} espera la revisión de Implementar, y su rama no cambia mientras se revisa: así lo que apruebas es lo que se sube. Revísalo en el escritorio de Otea. Si el cambio es tuyo, súbelo tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.`,
    );
    const merge = checkGate(ctx, 'merge', { branch: 'feat/x', repo: 'api' });
    expect(merge.items[0]?.text).toBe(
      `merge refused: ${id} is in the review of Implementar, round 1; its branch can be merged only once ${id} is Done.`,
    );
    updateItemState(ctx.db, id, 'done', now());
    expect(checkGate(ctx, 'merge', { branch: 'feat/x', repo: 'api' })).toMatchObject({
      allowed: true,
    });
  });

  it('reads --field by the part’s name', () => {
    const { ctx, id } = repoTask();
    expect(checkGate(ctx, 'push', { Rama: 'feat/x' }).items.map((item) => item.id)).toEqual([id]);
  });
  it('refuses an unknown --field name instead of matching nothing', () => {
    const { ctx } = repoTask();
    expect(() => checkGate(ctx, 'push', { branch: 'feat/x', Rpo: 'api' })).toThrow(
      expect.objectContaining({ code: 'invalid_fields' }),
    );
  });

  it('fails closed when a collection still on a preset cannot be read', () => {
    const { ctx } = repoTask();
    addCollection(ctx, { name: 'Lost', preset: 'tasks' });
    createItem(ctx, { collection: 'Lost', title: 'x', actor: you });
    ctx.db.prepare("UPDATE collections SET preset = 'gone' WHERE name = 'Lost'").run();
    expect(() => checkGate(ctx, 'push', { branch: 'feat/x' })).toThrow();
  });

  it('keeps the protected branch frozen for an agent outside the steps that push it', () => {
    const { ctx, id } = repoTask();
    const claude = { kind: 'agent' as const, name: 'claude' };
    updateItemState(ctx.db, id, 'simpl__review', now());
    expect(() =>
      updateItem(ctx, { id, fields: { Rama: 'feat/other' }, actor: claude }, now),
    ).toThrow(expect.objectContaining({ code: 'forbidden' }));
    expect(() => updateItem(ctx, { id, fields: { Repo: 'web' }, actor: claude }, now)).toThrow(
      expect.objectContaining({ code: 'forbidden' }),
    );
    expect(checkGate(ctx, 'push', { branch: 'feat/x', repo: 'api' }).allowed).toBe(false);
    updateItemState(ctx.db, id, 'simpl', now());
    expect(
      updateItem(ctx, { id, fields: { Rama: 'feat/y' }, actor: claude }, now).fields,
    ).toMatchObject({
      fbranch: 'feat/y',
    });
  });

  // P5-R3-2: show read «Gates: push allowed» on an item whose Rama was empty, though no push of it
  // could be its own.
  it('blocks the push in show while the item leaves its protected branch empty', () => {
    const { ctx, id } = repoTask();
    const claude = { actor: { kind: 'agent' as const, name: 'claude' }, channel: 'cli' as const };
    updateItemState(ctx.db, id, 'simpl', now());
    expect(showItem(ctx, id, claude, now).gates).toEqual({ push: true, merge: false });
    // Left empty, as on a board where Rama is optional or asked only on a condition.
    ctx.db
      .prepare("UPDATE items SET fields = json_set(fields, '$.fbranch', '') WHERE id = ?")
      .run(id);
    expect(showItem(ctx, id, claude, now).gates).toEqual({ push: false, merge: false });
  });

  describe('with the base branch protected', () => {
    it('leaves the base alone when the board does not protect it', () => {
      const { ctx } = repoTask();
      expect(checkGate(ctx, 'push', { branch: 'main', repo: 'api' })).toMatchObject({
        allowed: true,
        items: [],
      });
    });

    // P5-R3-2: a branch no item named (refresh-2026) went to the client's remote before any
    // approval, «no item with a push gate matches; push allowed». Where a board protects the base,
    // a push takes only the branches items name, and the base under its own rule.
    it('refuses a push of a branch no item names, with the person’s way past it', () => {
      const { ctx, id } = repoTask('main');
      const stray = checkGate(ctx, 'push', { branch: 'refresh-2026', repo: 'api' });
      expect(stray).toMatchObject({ allowed: false, items: [] });
      expect(stray.refusal).toBe(
        'push refused: no item names the branch refresh-2026, and Tareas de repo protects main: a push in this project takes only the branch of an item, while its step allows it, or main, as the board lets it. Push the branch of the item you work on, as otea next shows it under Branch; to push refresh-2026 for an item, set it on that item first, in a step that pushes it: otea update <id> --field "Rama=refresh-2026". Once the person approved the item, its Rama is frozen on its land step: take it back for review to change it.',
      );
      expect(stray.person).toBe(
        'Para la persona: si la rama es tuya, pásala por el tablero (pídele a tu agente un ítem con esa rama y apruébalo en Otea) o súbela tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.',
      );
      expect(checkGate(ctx, 'push', { branch: 'feat/x', repo: 'web' }).allowed).toBe(false);
      updateItemState(ctx.db, id, 'simpl', now());
      expect(checkGate(ctx, 'push', { branch: 'feat/x', repo: 'api' })).toMatchObject({
        allowed: true,
        items: [{ id, allowed: true }],
      });
      // A merge is no push: an unnamed branch merged into the base is the base rule's to refuse.
      expect(checkGate(ctx, 'merge', { branch: 'refresh-2026', repo: 'api' })).toMatchObject({
        allowed: true,
        items: [],
      });
    });

    it('lets a branch no item names through, with a note, where no board protects a base', () => {
      const { ctx } = repoTask();
      const check = checkGate(ctx, 'push', { branch: 'refresh-2026', repo: 'api' });
      expect(check).toMatchObject({ allowed: true, items: [] });
      expect(check.refusal).toBeUndefined();
      expect(check.note).toBe('no item with a push gate matches');
    });

    it('refuses a push to the base that brings in no item’s branch', () => {
      const { ctx } = repoTask('main');
      const check = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, () => ['scratch']);
      expect(check).toMatchObject({ allowed: false, items: [] });
      expect(check.refusal).toBe(
        'push refused: main is the base branch Tareas de repo protects; it takes only the branch of an item of Tareas de repo that is Done, and this push brings in none.',
      );
      expect(checkGate(ctx, 'push', { branch: 'main', repo: 'api' }).allowed).toBe(false);
    });

    // P8-R3-4: a force push that rewinds main was told it «brings in none», as if it added nothing.
    it('says a push that rewinds the base removes commits from it', () => {
      const { ctx } = repoTask('main');
      const check = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, () => ({
        branches: [],
        rewrites: () => true,
      }));
      expect(check).toMatchObject({ allowed: false, items: [] });
      expect(check.refusal).toBe(
        'push refused: this push removes commits from main, the base branch Tareas de repo protects; main only takes the branch of an item of Tareas de repo that is Done, added on top of what it has.',
      );
    });

    // P5-R3-3: a board that commits approved work straight on main, in its land step, records each
    // commit on its item (Commit en main); git push origin main was still refused, «this push
    // brings in none», though every commit it brought was an approved item's.
    describe('the commits approved items record as their own', () => {
      const LOGO = 'abc1234aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      const EXTRA = 'def5678bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
      const SUBJECTS: Record<string, string> = { [LOGO]: 'Logo 2026', [EXTRA]: 'Retoques' };
      // A push of main bringing `commits`, none of them on a branch any item names.
      const bringing =
        (...commits: string[]) =>
        () => ({
          branches: [],
          outside: () => commits.map((commit) => ({ commit, subject: SUBJECTS[commit] ?? '' })),
        });
      // The repo task, its branch left empty, with its commit written in one of its fields.
      const recorded = (state: string, value = 'Hecho en abc1234') => {
        const made = repoTask('main');
        made.ctx.db
          .prepare(
            "UPDATE items SET fields = json_set(fields, '$.fbranch', '', '$.fwhat', ?) WHERE id = ?",
          )
          .run(value, made.id);
        updateItemState(made.ctx.db, made.id, state, now());
        return made;
      };

      it('takes a push of the base whose every commit an approved or Done item records', () => {
        const { ctx, id } = recorded('done');
        const check = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, bringing(LOGO));
        expect(check).toMatchObject({ allowed: true, items: [{ id, allowed: true }] });
        expect(check.items[0]?.text).toBe(
          `push allowed: ${id} is Done and records abc1234 as its own; main takes it.`,
        );
      });

      it('names, for the agent and for the person, each commit no approved item records', () => {
        const { ctx } = recorded('done');
        const check = checkGate(
          ctx,
          'push',
          { branch: 'main', repo: 'api' },
          bringing(LOGO, EXTRA),
        );
        expect(check).toMatchObject({ allowed: false });
        expect(check.refusal).toBe(
          'push refused: main would take 1 commit that no approved item holds on its branch or records as its own: def5678 (Retoques). Tareas de repo protects main: it takes only the branches of approved items, as they were pushed, and the commits an approved or Done item records by its id. If an approved item made it, record it on that item: while it is landed, in the field its step asks for (otea update <id> --field "<field>=def5678"); once it is Done, with otea merged <id> --commit def5678. Recording a commit does not approve it: where the item\'s handoff recorded the commit the person approved, the push must hold exactly that, as it is or squashed, rebased or merged onto main. If no approved item made it, push nothing of it: ask the person, otea ask <id> "<question>".',
        );
        expect(check.person).toBe(
          'Para la persona: esta subida lleva a main 1 cambio que ningún ítem aprobado reconoce como suyo: def5678 «Retoques». La revisión de Otea, que corre en su hook de git, frena lo que no aprobaste. Si es de un ítem que ya aprobaste, pídele a tu agente que anote ese cambio en el ítem; si el ítem espera tu revisión, revísalo en el escritorio de Otea; luego vuelve a subir. Si el cambio es tuyo, súbelo tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.',
        );
      });

      it('takes no commit from an item still in review, nor from a dropped one', () => {
        for (const state of ['simpl__review', 'dropped']) {
          const { ctx } = recorded(state);
          const check = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, bringing(LOGO));
          expect(check.allowed, state).toBe(false);
          expect(check.refusal, state).toContain('abc1234 (Logo 2026)');
        }
      });

      it('takes the commit otea merged recorded on a Done item, and only a whole id prefix', () => {
        const { ctx, id } = recorded('done', 'sin hash');
        markMerged(ctx, { id, actor: you, channel: 'cli', commit: 'abc1234' }, now);
        expect(
          checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, bringing(LOGO)).allowed,
        ).toBe(true);
        const short = recorded('done', 'abc12').ctx;
        expect(
          checkGate(short, 'push', { branch: 'main', repo: 'api' }, bringing(LOGO)).allowed,
        ).toBe(false);
      });

      // A record says whose a commit is; it approves nothing. Where the item's handoff recorded the
      // commit the person approved, the push is held to it (landsAs); where it recorded none there
      // is nothing to compare with.
      describe('when the item’s handoff recorded what the person approved', () => {
        const withTip = (made: ReturnType<typeof recorded>, branch = 'main') =>
          appendEvent(made.ctx.db, {
            itemId: made.id,
            type: 'transitioned',
            actor: { kind: 'agent', name: 'quill' },
            at: now(),
            data: {
              from: 'simpl',
              to: 'simpl__review',
              tip: { branch, commit: 'a'.repeat(40), tree: 'b'.repeat(40) },
            },
          });
        const bringingLanded = (landsAs?: () => boolean) => () => ({
          ...bringing(LOGO)(),
          ...(landsAs ? { landsAs } : {}),
        });
        const push = (ctx: ReturnType<typeof recorded>['ctx'], landsAs?: () => boolean) =>
          checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, bringingLanded(landsAs));

        it('takes the commits when the push holds exactly the approved work', () => {
          const made = recorded('done');
          withTip(made);
          updateItemState(made.ctx.db, made.id, 'done', now());
          expect(push(made.ctx, () => true).allowed).toBe(true);
        });

        it('refuses them when it holds anything else, and when it cannot tell', () => {
          const made = recorded('done');
          withTip(made);
          updateItemState(made.ctx.db, made.id, 'done', now());
          const other = push(made.ctx, () => false);
          expect(other.allowed).toBe(false);
          expect(other.refusal).toContain('would not hold exactly what the person approved of');
          expect(other.refusal).toContain("Writing a commit's id on an item does not approve it");
          expect(push(made.ctx).allowed).toBe(false);
        });

        it('refuses the push of an item with an approved commit together with one with none', () => {
          const made = recorded('done');
          withTip(made);
          updateItemState(made.ctx.db, made.id, 'done', now());
          const second = createItem(
            made.ctx,
            {
              collection: 'Tareas de repo',
              title: 'Web',
              fields: { frepo: 'api', fbranch: 'feat/y' },
              parent: made.parent,
              actor: you,
            },
            now,
          );
          made.ctx.db
            .prepare(
              "UPDATE items SET fields = json_set(fields, '$.fbranch', '', '$.fwhat', ?) WHERE id = ?",
            )
            .run('Hecho en def5678', second.id);
          updateItemState(made.ctx.db, second.id, 'done', now());
          const check = checkGate(made.ctx, 'push', { branch: 'main', repo: 'api' }, () => ({
            ...bringing(LOGO, EXTRA)(),
            landsAs: () => true,
          }));
          expect(check.allowed).toBe(false);
          expect(check.refusal).toContain('have no approved commit to compare with');
          // Never «push the first ones first» when they may sit on top of the others.
          expect(check.refusal).not.toContain('on their own first');
          expect(check.refusal).toContain('sit on top of the others');
          expect(check.refusal).toContain('otea ask');
        });

        // A git older than 2.38 cannot make the merge in memory the comparison needs: the refusal says
        // that, not that the commits hold more than was approved, and names a way out.
        it('says an old git could not compare, instead of that the push holds unreviewed changes', () => {
          const made = recorded('done');
          withTip(made);
          updateItemState(made.ctx.db, made.id, 'done', now());
          const check = checkGate(made.ctx, 'push', { branch: 'main', repo: 'api' }, () => ({
            ...bringing(LOGO)(),
            landsAs: () => false,
            oldGit: () => '2.37.1',
          }));
          expect(check.allowed).toBe(false);
          expect(check.refusal).toContain('older than 2.38');
          expect(check.refusal).toContain('Update git');
          expect(check.refusal).not.toContain('nobody reviewed');
        });
      });
    });

    it('refuses a push to the base that brings in an item in review, and allows it once Done', () => {
      const { ctx, id } = repoTask('main');
      updateItemState(ctx.db, id, 'simpl__review', now());
      const brings = () => ['feat/x'];

      const check = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, brings);
      expect(check).toMatchObject({ allowed: false, items: [{ id, allowed: false }] });
      expect(check.items[0]?.text).toBe(
        `push refused: ${id} is in Implementar, round 1; main takes its branch only once ${id} is Done.`,
      );
      expect(checkGate(ctx, 'push', { branch: 'main', repo: 'web' }, brings).allowed).toBe(false);
      updateItemState(ctx.db, id, 'done', now());
      const done = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, brings);
      expect(done).toMatchObject({ allowed: true, items: [{ id, allowed: true }] });
      expect(done.items[0]?.text).toBe(`push allowed: ${id} is Done; main takes its branch.`);
    });

    it('checks a merge into the base like a push to it', () => {
      const { ctx, id } = repoTask('main');
      const merge = checkGate(ctx, 'merge', { branch: 'main', repo: 'api' }, () => ['feat/x']);
      expect(merge.items[0]?.text).toBe(
        `merge refused: ${id} is in Propuesta, round 1; main takes its branch only once ${id} is Done.`,
      );
      expect(checkGate(ctx, 'merge', { branch: 'main' }, () => ['feat/z']).refusal).toBe(
        'merge refused: main is the base branch Tareas de repo protects; it takes only the branch of an item of Tareas de repo that is Done, and this merge brings in none.',
      );
    });

    it('takes the Done item of one board when another board protects the same base', () => {
      const { ctx, id } = repoTask('main');
      const fixes = tareasDeRepo();
      fixes.name = 'Cambios de base';
      fixes.item = 'Cambio de base';
      const guard = fixes.parts.fbranch?.guard;
      if (guard) guard.base = 'main';
      publishAs(ctx, fixes, 'barr', now);
      updateItemState(ctx.db, id, 'done', now());

      const merge = checkGate(ctx, 'merge', { branch: 'main', repo: 'api' }, () => ['feat/x']);
      expect(merge).toMatchObject({ allowed: true, items: [{ id, allowed: true }] });
      expect(merge.refusal).toBeUndefined();
      const none = checkGate(ctx, 'merge', { branch: 'main', repo: 'api' }, () => ['feat/z']);
      expect(none.allowed).toBe(false);
      expect(none.refusal).toBe(
        'merge refused: main is the base branch Tareas de repo and Cambios de base protect; it takes only the branch of an item of Tareas de repo or Cambios de base that is Done, and this merge brings in none.',
      );
    });

    it('leaves a dropped duplicate on the same branch out of a merge into the base', () => {
      const { ctx, id, parent } = repoTask('main');
      const twin = createItem(
        ctx,
        {
          collection: 'Tareas de repo',
          title: 'API otra vez',
          fields: { frepo: 'api', fbranch: 'feat/x' },
          parent,
          actor: you,
        },
        now,
      );
      updateItemState(ctx.db, twin.id, 'dropped', now());
      updateItemState(ctx.db, id, 'done', now());

      const merge = checkGate(ctx, 'merge', { branch: 'main', repo: 'api' }, () => ['feat/x']);
      expect(merge).toMatchObject({ allowed: true, items: [{ id, allowed: true }] });
      updateItemState(ctx.db, id, 'dropped', now());
      const dropped = checkGate(ctx, 'merge', { branch: 'main', repo: 'api' }, () => ['feat/x']);
      expect(dropped.allowed).toBe(false);
      expect(dropped.items).toEqual([]);
    });

    it('lets the agent merge into the base while it lands an item you approved', () => {
      const ctx = memoryContext();
      const def = tareasDeRepo();
      const guard = def.parts.fbranch?.guard;
      if (guard) guard.base = 'main';
      def.steps.push(step('sland', 'Integrar', { reviewer: 'none' }));
      publishAs(ctx, def, 'brt', now);
      publishAs(ctx, cambios(), 'bcam', now);
      const parent = createItem(
        ctx,
        { collection: 'Cambios', title: 'Nube', fields: { fwhat: 'x' }, actor: you },
        now,
      );
      const task = createItem(
        ctx,
        {
          collection: 'Tareas de repo',
          title: 'API',
          fields: { frepo: 'api', fbranch: 'feat/x' },
          parent: parent.id,
          actor: you,
        },
        now,
      );
      updateItemState(ctx.db, task.id, 'simpl', now());
      const brings = () => ['feat/x'];
      expect(checkGate(ctx, 'merge', { branch: 'main', repo: 'api' }, brings).allowed).toBe(false);

      updateItemState(ctx.db, task.id, 'sland', now());
      const merge = checkGate(ctx, 'merge', { branch: 'main', repo: 'api' }, brings);
      expect(merge).toMatchObject({ allowed: true, items: [{ id: task.id, allowed: true }] });
      expect(merge.items[0]?.text).toBe(
        `merge allowed: ${task.id} is being landed in Integrar, after the person's approval; main takes its branch.`,
      );
    });

    // A board with a land step (Integrar): the person's approval, not Done, lets the branch in.
    function landBoard(branch: string, push?: string[]) {
      const ctx = memoryContext();
      const def = tareasDeRepo();
      const guard = def.parts.fbranch?.guard;
      if (guard) {
        guard.base = 'main';
        if (push) guard.push = push;
      }
      def.steps.push(step('sland', 'Integrar', { reviewer: 'none' }));
      publishAs(ctx, def, 'brt', now);
      publishAs(ctx, cambios(), 'bcam', now);
      const parent = createItem(
        ctx,
        { collection: 'Cambios', title: 'Nube', fields: { fwhat: 'x' }, actor: you },
        now,
      );
      const task = createItem(
        ctx,
        {
          collection: 'Tareas de repo',
          title: 'API',
          fields: { frepo: 'api', fbranch: branch },
          parent: parent.id,
          actor: you,
        },
        now,
      );
      return { ctx, id: task.id };
    }

    it('says a refused merge is allowed once landed in Integrar, not only once Done (P1-8)', () => {
      const { ctx, id } = landBoard('feat/x');
      updateItemState(ctx.db, id, 'simpl', now());

      const own = checkGate(ctx, 'merge', { branch: 'feat/x', repo: 'api' });
      expect(own.items[0]?.text).toBe(
        `merge refused: ${id} is in Implementar, round 1; its branch can be merged only once the person approved ${id}: while it is being landed in Integrar, or once it is Done.`,
      );
      const base = checkGate(ctx, 'merge', { branch: 'main', repo: 'api' }, () => ['feat/x']);
      expect(base.items[0]?.text).toBe(
        `merge refused: ${id} is in Implementar, round 1; main takes its branch only once the person approved ${id}: while it is being landed in Integrar, or once it is Done.`,
      );
      const none = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, () => []);
      expect(none.refusal).toBe(
        'push refused: main is the base branch Tareas de repo protects; it takes only the branch of an item of Tareas de repo the person approved (being landed in Integrar, or Done), and this push brings in none.',
      );
    });

    // Main-only boards (P2S-1, P2S-4): the item's branch is the base itself. A push of the base
    // is checked against the open items on it, by their own step: allowed while one of the steps
    // that push it is being done, so a board that pushes only in Integrar means "main, but only
    // after my approval".
    it('lets an item that works straight on the base push it in the steps that push it', () => {
      const { ctx, id } = landBoard('main');
      updateItemState(ctx.db, id, 'simpl', now());
      expect(checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, () => [])).toMatchObject({
        allowed: true,
        items: [{ id, allowed: true }],
      });
      updateItemState(ctx.db, id, 'simpl__review', now());
      expect(checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, () => []).allowed).toBe(false);
      updateItemState(ctx.db, id, 'sland', now());
      expect(checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, () => []).allowed).toBe(true);
      // Once it is Done it no longer speaks for the base: a later push brings in no item.
      updateItemState(ctx.db, id, 'done', now());
      expect(checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, () => []).allowed).toBe(false);
    });

    it('refuses a push of the base until the person approved, when only Integrar pushes it', () => {
      const { ctx, id } = landBoard('main', ['sland']);
      updateItemState(ctx.db, id, 'simpl', now());
      const early = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, () => []);
      expect(early.allowed).toBe(false);
      expect(early.items[0]?.text).toBe(
        `push refused: ${id} is in Implementar; its branch can be pushed only while Integrar is being done.`,
      );
      updateItemState(ctx.db, id, 'sland', now());
      expect(checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, () => []).allowed).toBe(true);
    });

    it('lets the Done item’s branch merge when a dropped duplicate shares it', () => {
      const { ctx, id, parent } = repoTask();
      const twin = createItem(
        ctx,
        {
          collection: 'Tareas de repo',
          title: 'API otra vez',
          fields: { frepo: 'api', fbranch: 'feat/x' },
          parent,
          actor: you,
        },
        now,
      );
      updateItemState(ctx.db, twin.id, 'dropped', now());
      updateItemState(ctx.db, id, 'done', now());
      const merge = checkGate(ctx, 'merge', { branch: 'feat/x', repo: 'api' });
      expect(merge).toMatchObject({ allowed: true, items: [{ id, allowed: true }] });
      updateItemState(ctx.db, id, 'dropped', now());
      expect(checkGate(ctx, 'merge', { branch: 'feat/x', repo: 'api' }).allowed).toBe(false);
    });

    it('lets a board that leaves the base alone land its approved item into it', () => {
      // Errores lands its fix straight into main, which Entregas and Cambios protect: their
      // protection holds for their items, never for an item of a board that does not protect main.
      const { ctx } = repoTask('main');
      const fixes = tareasDeRepo();
      fixes.name = 'Arreglos';
      fixes.item = 'Arreglo';
      fixes.steps.push(step('sland', 'Integrar', { reviewer: 'none' }));
      publishAs(ctx, fixes, 'barr', now);
      const fix = createItem(
        ctx,
        {
          collection: 'Arreglos',
          title: 'Strings',
          fields: { frepo: 'api', fbranch: 'fix/strings' },
          actor: you,
        },
        now,
      );
      const brings = () => ['fix/strings'];
      updateItemState(ctx.db, fix.id, 'simpl', now());
      const early = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, brings);
      expect(early).toMatchObject({ allowed: false, items: [{ id: fix.id, allowed: false }] });
      expect(early.refusal).toBeUndefined();

      updateItemState(ctx.db, fix.id, 'sland', now());
      const push = checkGate(ctx, 'push', { branch: 'main', repo: 'api' }, brings);
      expect(push).toMatchObject({ allowed: true, items: [{ id: fix.id, allowed: true }] });
      expect(push.items[0]?.text).toBe(
        `push allowed: ${fix.id} is being landed in Integrar, after the person's approval; main takes its branch.`,
      );
      expect(checkGate(ctx, 'push', { branch: 'main', repo: 'web' }, brings).allowed).toBe(false);
    });

    it('still gates the item’s own branch as before', () => {
      const { ctx, id } = repoTask('main');
      updateItemState(ctx.db, id, 'simpl', now());
      expect(checkGate(ctx, 'push', { branch: 'feat/x', repo: 'api' })).toMatchObject({
        allowed: true,
        items: [{ id }],
      });
    });
  });
});
