import { describe, expect, it } from 'vitest';
import { timeText } from '../time.ts';
import type { Missing } from './engine.ts';
import {
  boardText,
  FRESH_RULE,
  handedText,
  idleText,
  type NextInput,
  nextText,
  noWayText,
  refusalText,
} from './next.ts';
import { requestsBoard } from './templates.ts';
import { creatures, step, tareasDeRepo } from './testing.ts';

describe('nextText of a Done item that names no branch', () => {
  // A board with a protected branch, where this item left Rama empty (P5-R2-6): nothing to merge.
  it('says nothing of a branch, on a board with a land step and on one without', () => {
    const landing = tareasDeRepo();
    landing.steps.push(step('sland', 'Integrar', { reviewer: 'none' }));
    for (const def of [tareasDeRepo(), landing]) {
      const text = nextText(def, {
        id: 'TAR-1',
        title: 'Notas',
        round: 0,
        fields: {},
        evidence: {},
        position: { closed: 'done' },
        missing: [],
      });
      expect(text).toBe(`TAR-1 · ${def.item} · Done\nClosed: nothing left to do.`);
    }
  });
});

describe('nextText of a round sent back on an item with a branch', () => {
  const sentBack = {
    note: 'Cubre el caso vacío.',
    by: { kind: 'human' as const, name: 'Ana' },
    at: '2026-11-12T10:04:00.000Z',
    step: 'Implementar',
    round: 1,
  };
  const input = (fbranch: string): NextInput => ({
    id: 'TAR-3',
    title: 'Notas',
    round: 2,
    fields: { frepo: 'api', fbranch },
    evidence: {},
    position: { step: 'simpl', phase: 'doing' as const },
    missing: [],
    sentBack,
  });

  // F3: a new agent picked a sent-back item up and edited the main checkout.
  it('names the branch to continue on, not the main checkout', () => {
    const text = nextText(tareasDeRepo(), input('feat/notas'));
    expect(text).toMatch(/Continue on feat\/notas/);
  });

  it('says nothing of a branch to continue on when the item has none', () => {
    expect(nextText(tareasDeRepo(), input(''))).not.toMatch(/Continue on/);
  });

  it('does not send the doer to the protected base itself', () => {
    const guarded = tareasDeRepo();
    const guard = guarded.parts.fbranch?.guard;
    if (guard) guard.base = 'main';
    expect(nextText(guarded, input('main'))).not.toMatch(/Continue on/);
  });

  it('tells the doer only, not a reviewer of the resubmitted round', () => {
    const text = nextText(tareasDeRepo(), {
      ...input('feat/notas'),
      position: { step: 'simpl', phase: 'review' as const },
    });
    expect(text).not.toMatch(/Continue on/);
  });

  it('says nothing when the round was not sent back', () => {
    const { sentBack: _sent, ...fresh } = input('feat/notas');
    expect(nextText(tareasDeRepo(), fresh)).not.toMatch(/Continue on/);
  });
});

const def = creatures();

const base = {
  id: 'CRI-12',
  title: 'Tortuga musgosa',
  round: 1,
  fields: { fdesc: 'Una tortuga con musgo en el caparazón', fbiome: 'cswamp' },
  evidence: {},
};

describe('nextText', () => {
  // Field study 3: a worker on a Spanish board read the one English heading of its step's
  // instructions, among the board's own words in Spanish.
  it("names the step's last instructions in the board's language", () => {
    const at = { ...base, position: { step: 'sconcept', phase: 'doing' as const }, missing: [] };
    expect(nextText(def, at)).toContain('\nAntes de entregarlo\n');
    expect(nextText(def, at)).not.toContain('Before you hand it off');
    expect(boardText(def)).toContain('Antes de entregarlo');
    const english = { ...def, title: 'Title' };
    expect(nextText(english, at)).toContain('\nBefore you hand it off\n');
  });

  // Where the message goes is told where the hand-in is something to read, in the board's language.
  it('says what the note holds on a step that hands a long text on a board with no branches', () => {
    for (const [lang, heading, note] of [
      [
        'en',
        '\nThe text and the note\n  The text (field or file) stands alone',
        '--note "<your message to the person>"',
      ],
      [
        'es',
        '\nEl texto y la nota\n  El texto (campo o archivo) va solo',
        '--note "<tu mensaje a la persona>"',
      ],
    ] as const) {
      const requests = requestsBoard(lang);
      const step = requests.steps.find(({ doer }) => doer !== 'you');
      const at = {
        ...base,
        fields: {},
        position: { step: step?.id ?? '', phase: 'doing' as const },
        missing: [],
      };
      expect(nextText(requests, at)).toContain(heading);
      // The board asks for no note: the command has it all the same, or the message never arrives.
      expect(nextText(requests, at)).toContain(note);
      const { position } = at;
      const others = [
        nextText(requests, { ...at, brief: true }),
        nextText(requests, { ...at, position: { ...position, phase: 'review' } }),
        nextText(requests, { ...at, handIn: { command: 'otea x', after: 'y' } }),
        ...(['any', 'none'] as const).map((reviewer) =>
          nextText({ ...requests, steps: requests.steps.map((s) => ({ ...s, reviewer })) }, at),
        ),
      ];
      for (const text of others) {
        expect(text).not.toContain(heading);
        expect(text).not.toContain(note);
      }
    }
  });

  it('names the item it is part of, and where to read it', () => {
    const text = nextText(def, {
      ...base,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [],
      parent: { id: 'IDE-1', title: 'Pantano vivo', board: 'Ideas', step: 'Planificar' },
    });
    expect(text).toContain(
      '\nPart of\n  IDE-1 · Pantano vivo (Ideas, Planificar): what it decided is in otea show IDE-1\n',
    );
  });

  // A task made from an Idea never named it (IDEA-14): next says what it implements.
  it('names what the item implements, and where to read it', () => {
    const text = nextText(def, {
      ...base,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [],
      implements: [{ id: 'IDE-1', title: 'Pantano vivo', board: 'Ideas' }],
    });
    expect(text).toContain(
      '\nImplements\n  IDE-1 · Pantano vivo (Ideas): what it decided is in otea show IDE-1\n',
    );
  });

  it('leaves out of Starts with what an earlier step left empty', () => {
    const text = nextText(def, {
      ...base,
      evidence: { eart: 2 },
      position: { step: 'sanimate', phase: 'doing' },
      missing: [],
    });
    expect(text).toContain('  Arte conceptual (from Concepto): 2 files');
    expect(text).not.toContain('Barro (from Concepto)');
  });

  it('asks for every box of a required checklist, as its handoff does', () => {
    const text = nextText(def, {
      ...base,
      position: { step: 'sanimate', phase: 'doing' },
      missing: [{ ref: 'fsteps', name: 'Comprobaciones', reason: 'missing', fresh: false }],
    });
    expect(text).toContain('Comprobaciones: required (missing); tick every one of Silueta, Paleta');
    expect(text).not.toContain('any of Silueta');
  });

  it('names the values a level and a yes or no take in the language of the board', () => {
    const board = creatures();
    board.parts.fsev = { id: 'fsev', name: 'Gravedad', kind: 'level', hint: '', options: [] };
    board.parts.fok = { id: 'fok', name: 'Revisado', kind: 'yesno', hint: '', options: [] };
    const animate = board.steps.find(({ id }) => id === 'sanimate');
    animate?.hand.push(
      { ref: 'fsev', req: 'no', fresh: false },
      { ref: 'fok', req: 'no', fresh: false },
    );
    const text = nextText(board, {
      ...base,
      position: { step: 'sanimate', phase: 'doing' },
      missing: [],
    });
    expect(text).toContain('Gravedad: optional; one of baja, media, alta, crítica');
    expect(text).toContain('Revisado: optional; sí or no');
    expect(text).not.toContain('one of low');
  });

  it('names what each field to estimate takes', () => {
    const board = creatures();
    board.parts.fsev = { id: 'fsev', name: 'Esfuerzo', kind: 'level', hint: '', options: [] };
    board.analysis = { ...board.analysis, effort: 'fsev' };
    const text = nextText(board, {
      ...base,
      position: { step: 'sanimate', phase: 'doing' },
      missing: [],
    });
    expect(text).toContain('The person weighs items by Esfuerzo');
    expect(text).toContain('    Esfuerzo: one of baja, media, alta, crítica');
  });

  it('hands in with the plain command to an agent that did not start the new way', () => {
    const text = nextText(def, {
      ...base,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [{ ref: 'eart', name: 'Arte conceptual', reason: 'missing', fresh: true }],
    });
    expect(text.split('When you finish\n')[1]).toBe('  otea handoff CRI-12');
    expect(text).not.toContain('--wait');
  });

  it('says, word for word, what an agent doing a step reads', () => {
    const text = nextText(def, {
      ...base,
      oneCommand: true,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [{ ref: 'eart', name: 'Arte conceptual', reason: 'missing', fresh: true }],
    });
    expect(text).toBe(
      [
        'CRI-12 · Criatura · Concepto, round 1',
        'Your turn: do this step.',
        'Claim it first: otea claim CRI-12 (otea next --claim takes and claims the next in one call).',
        '',
        'About this board',
        '  Cada criatura del pantano.',
        '',
        'Starts with',
        '  Título: Tortuga musgosa',
        '  Descripción: Una tortuga con musgo en el caparazón',
        '  Bioma: Pantano',
        '',
        'When you take it',
        '  Pinta desde la Descripción.',
        '',
        'Handoff',
        '  ✗ Arte conceptual: required, new this round (missing)',
        '      what goes here: 3 vistas',
        '  · Barro: required when Bioma is Pantano',
        '',
        'Antes de entregarlo',
        '  Adjunta el Arte conceptual.',
        '',
        'Next',
        '  Animar or Done: the person picks when approving it',
        '',
        'When you finish',
        '  otea handoff CRI-12',
        '  Also here: --attach [<part>=]<file>[::<command that made it>], --shot <png>, --field "<name>=<value>", --reply <n>=<answer>. Run it in the foreground and read its answer: a refusal hands nothing in and says what to run again; once handed in, it gives the command that waits for the person.',
      ].join('\n'),
    );
  });

  it('starts a round that was sent back with the note, who sent it, when and from which review', () => {
    const text = nextText(def, {
      ...base,
      round: 2,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [
        { ref: 'eart', name: 'Arte conceptual', reason: 'not_new', fresh: true },
        { ref: 'note', name: 'note', reason: 'missing', fresh: true, hint: '', sentBack: true },
      ],
      sentBack: {
        note: 'Más barro en las patas.\nY la concha más oscura.',
        by: { kind: 'agent', name: 'scout' },
        at: '2026-11-12T10:04:00.000Z',
        step: 'Animar',
        round: 1,
      },
    });
    const lines = text.split('\n');
    expect(lines.slice(0, 7)).toEqual([
      'CRI-12 · Criatura · Concepto, round 2',
      'Your turn: do this step.',
      'Claim it first: otea claim CRI-12 (otea next --claim takes and claims the next in one call).',
      '',
      'Sent back to you: "Más barro en las patas.',
      '  Y la concha más oscura."',
      '  by scout, 2026-11-12 10:04 UTC, from the review of Animar round 1',
    ]);
    expect(text).toContain(
      '\nHandoff\n  ✗ Note: required (what you changed since it was sent back)\n',
    );
    expect(text).toContain(
      '  otea handoff CRI-12 --note "<what you changed since it was sent back>"',
    );
  });

  // A part asked only on a condition the item's own value rules out is read at every turn that
  // follows: its line says when it would be asked, and its hint waits until it is.
  it('gives the hint of a conditional part only while the item may be asked for it', () => {
    const board = creatures();
    const mud = board.parts.eswamp;
    if (mud) mud.hint = 'una foto del barro';
    const at = (fbiome: string) =>
      nextText(board, {
        ...base,
        fields: { ...base.fields, fbiome },
        position: { step: 'sconcept', phase: 'doing' },
        missing: [],
      });
    const asked = '  · Barro: required when Bioma is Pantano';
    for (const open of ['cswamp', '']) expect(at(open)).toContain('una foto del barro');
    expect(at('cwood')).toContain(asked);
    expect(at('cwood')).not.toContain('una foto del barro');
    // A step that hands in the field it depends on may still change it: the hint stays.
    const step = board.steps.find(({ id }) => id === 'sconcept');
    if (step) step.hand = [...(step.hand ?? []), { ref: 'fbiome', req: 'always', fresh: false }];
    expect(at('cwood')).toContain('una foto del barro');
  });

  // The estimate was a call of its own before the hand-in: the one command takes it.
  it('asks for the estimates in the one command, and in a call of its own only without it', () => {
    const board = creatures();
    board.parts.fsev = { id: 'fsev', name: 'Esfuerzo', kind: 'level', hint: '', options: [] };
    board.analysis = { ...board.analysis, effort: 'fsev' };
    const input: NextInput = {
      ...base,
      position: { step: 'sanimate', phase: 'doing' },
      missing: [],
    };
    const one = nextText(board, { ...input, oneCommand: true });
    expect(one).toContain('  otea handoff CRI-12 --field "Esfuerzo=<…>"');
    expect(one).toContain('The person weighs items by Esfuerzo: estimate them in the hand-in');
    expect(one).not.toContain('otea update CRI-12');
    expect(nextText(board, input)).toContain('otea update CRI-12 --field "Esfuerzo=…"');
  });

  // P1-F7: «required, new this round (not new this round)» said the same words twice, one of them
  // denying the other. The part says it asks for a new file each round; what lacks says the file
  // there is is the one from the round before.
  it('says an evidence from an earlier round is not new without contradicting itself', () => {
    const text = nextText(def, {
      ...base,
      round: 2,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [{ ref: 'eart', name: 'Arte conceptual', reason: 'not_new', fresh: true }],
    });
    expect(text).toContain(
      '  ✗ Arte conceptual: required, new this round (only the one from an earlier round is attached)',
    );
    expect(text).not.toContain('(not new this round)');
  });

  it('names the person who sent it back as the person', () => {
    const text = nextText(def, {
      ...base,
      round: 2,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [],
      sentBack: {
        note: 'Otra pose',
        by: { kind: 'human', name: 'fede' },
        at: '2026-11-12T10:04:00.000Z',
        step: 'Concepto',
        round: 1,
      },
    });
    expect(text).toContain(
      '\nSent back to you: "Otra pose"\n  by the person, 2026-11-12 10:04 UTC, from the review of Concepto round 1\n',
    );
    expect(text).toContain('  ✓ Note: required (what you changed since it was sent back)');
  });

  it('points at the notes when the send-back went with them alone (P4-7)', () => {
    const text = nextText(def, {
      ...base,
      round: 2,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [],
      sentBack: {
        note: '',
        by: { kind: 'human', name: 'fede' },
        at: '2026-11-12T10:04:00.000Z',
        step: 'Concepto',
        round: 1,
      },
    });
    expect(text).toContain(
      '\nSent back to you with the notes from the person above: answer each\n  by the person,',
    );
    expect(text).not.toContain('""');
  });

  // P1-F1: what an agent relayed as the person's word is not «by the person» for the next agent.
  it('says a send-back an agent relayed was relayed, never by the person', () => {
    const text = nextText(def, {
      ...base,
      round: 2,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [],
      sentBack: {
        note: 'Otra pose',
        by: { kind: 'human', name: 'human' },
        relayedBy: 'orch-a',
        at: '2026-11-12T10:04:00.000Z',
        step: 'Concepto',
        round: 1,
      },
    });
    expect(text).toContain(
      '\nSent back to you: "Otra pose"\n  relayed by orch-a, 2026-11-12 10:04 UTC, from the review of Concepto round 1\n',
    );
    expect(text).not.toContain('by the person');
  });

  it('never offers an agent the review of a step it did in this round', () => {
    const text = nextText(def, {
      ...base,
      round: 2,
      position: { step: 'sanimate', phase: 'review' },
      missing: [],
      me: 'kiln',
      did: ['kiln'],
    });
    expect(text).toBe(
      'CRI-12 · Criatura · Animar, round 2\nYou did this step in this round: another agent reviews it. Pick another item.',
    );
  });

  it('tells an agent reviewer how to approve or ask for another round', () => {
    const text = nextText(def, {
      ...base,
      round: 2,
      position: { step: 'sanimate', phase: 'review' },
      missing: [],
      evidence: { eart: 2, eanim: 1 },
      me: 'scout',
      did: ['kiln'],
    });
    expect(text).toContain('CRI-12 · Criatura · Animar, round 2');
    expect(text).toContain('Your turn: review this step (kiln did it).');
    expect(text).toContain('  Arte conceptual (from Concepto): 2 files');
    expect(text).toContain('When you review it\n  Mira el bucle.');
    expect(text).toContain(
      'When you finish\n  otea approve CRI-12\n  otea send-back CRI-12 --reason "what to change"',
    );
    expect(text).toContain(
      'Next\n  Pulir, once you approve it; a send-back returns it to Concepto',
    );
  });

  it('lets an agent that picks the way say so', () => {
    const picks = creatures();
    const concept = picks.steps[0];
    if (concept) concept.reviewer = 'none';
    const text = nextText(picks, {
      ...base,
      position: { step: 'sconcept', phase: 'doing' },
      missing: [],
    });
    expect(text).toContain('Next\n  Animar or Done: you pick with --way and say why');
    expect(text).toContain('  otea handoff CRI-12 --way "<Animar|Done>" --reason "why"');
  });

  it('keeps an agent off a step the person does or reviews', () => {
    expect(
      nextText(def, { ...base, position: { step: 'spolish', phase: 'doing' }, missing: [] }),
    ).toBe('CRI-12 · Criatura · Pulir, round 1\nThe person does this step: pick another item.');
    expect(
      nextText(def, { ...base, position: { step: 'sconcept', phase: 'review' }, missing: [] }),
    ).toBe(
      'CRI-12 · Criatura · Concepto, round 1\nWaiting for the person to review it: pick another item.',
    );
    expect(nextText(def, { ...base, position: { closed: 'done' }, missing: [] })).toBe(
      'CRI-12 · Criatura · Done\nClosed: nothing left to do.',
    );
  });
});

describe('nextText with a lease', () => {
  const doing = { ...base, position: { step: 'sconcept', phase: 'doing' as const }, missing: [] };
  const until = '2026-11-13T03:09:49.806Z';

  it('sends an agent to another item while another agent holds this one, never saying it is its turn', () => {
    const text = nextText(def, {
      ...doing,
      me: 'inv-b',
      holder: { name: 'inv-a', expiresAt: until },
    });
    expect(text).toBe(
      `CRI-12 · Criatura · Concepto, round 1\nHeld by inv-a until ${timeText(until)}: pick another item.`,
    );
  });

  it('reads as usual to the holder itself', () => {
    const text = nextText(def, {
      ...doing,
      me: 'inv-a',
      holder: { name: 'inv-a', expiresAt: until },
    });
    expect(text).toContain('Your turn: do this step.');
    expect(text).not.toContain('Held by');
  });

  it('says whom the person left a stuck item for', () => {
    expect(nextText(def, { ...doing, me: 'inv-b', leftFor: 'resumidor' })).toBe(
      'CRI-12 · Criatura · Concepto, round 1\nLeft for resumidor: pick another item.',
    );
    const mine = nextText(def, { ...doing, me: 'resumidor', leftFor: 'resumidor' });
    expect(mine).toContain('Your turn: do this step.\nThe person left it for you.');
  });

  it('tells an agent to claim an item nobody holds before it starts', () => {
    const text = nextText(def, { ...doing, me: 'inv-a' });
    expect(text.split('\n').slice(0, 3)).toEqual([
      'CRI-12 · Criatura · Concepto, round 1',
      'Your turn: do this step.',
      'Claim it first: otea claim CRI-12 (otea next --claim takes and claims the next in one call).',
    ]);
    const review = nextText(def, {
      ...base,
      position: { step: 'sanimate', phase: 'review' },
      missing: [],
      me: 'scout',
    });
    expect(review).toContain('Claim it first: otea claim CRI-12 ');
  });

  it('tells the holder until when it holds the item, and how to keep it', () => {
    const text = nextText(def, {
      ...doing,
      me: 'inv-a',
      holder: { name: 'inv-a', expiresAt: until },
    });
    expect(text.split('\n')[2]).toBe(
      `You hold it until ${timeText(until)}; your otea calls keep it; before a command that may take over 10 min: otea heartbeat CRI-12 --ttl 45m --doing "<what>".`,
    );
    expect(text).not.toContain('Claim it first');
  });
});

describe('nextText, what the item starts with', () => {
  const doing = { ...base, position: { step: 'sconcept', phase: 'doing' as const }, missing: [] };

  it('gives every line of a value, indented under its name', () => {
    const text = nextText(def, {
      ...doing,
      fields: {
        ...base.fields,
        fdesc: 'Una tortuga con musgo.\nCamina lento.\n\nVive en el barro.',
      },
    });
    expect(text).toContain(
      [
        '  Descripción: Una tortuga con musgo.',
        '    Camina lento.',
        '    ',
        '    Vive en el barro.',
        '  Bioma: Pantano',
      ].join('\n'),
    );
  });

  // A request cut in two cost a second command that printed the whole item and this text again, so
  // the one who takes it reads it whole; only --brief and a very long value are cut.
  it('gives the request whole, and points to otea show in brief or when it is very long', () => {
    const line = (words: number, brief?: true) => {
      const long = `${'Musgo verde. '.repeat(words)}FIN`;
      const text = nextText(def, {
        ...doing,
        fields: { ...base.fields, fdesc: long },
        ...(brief ? { brief } : {}),
      });
      return text.split('\n').find((each) => each.startsWith('  Descripción: ')) ?? '';
    };
    expect(line(120).endsWith('FIN')).toBe(true);
    for (const [cut, most] of [
      [line(120, true), 560],
      [line(300), 2060],
    ] as const) {
      expect(cut.endsWith('… (the whole of it: otea show CRI-12)')).toBe(true);
      expect(cut.length).toBeLessThan(most);
    }
  });
});

describe('idleText', () => {
  const quiet = { ...def, idle: '' };

  it('says once that there is nothing to do', () => {
    expect(idleText([{ def: quiet, waitingForYou: 0 }])).toBe(
      'Nothing to do on Criaturas right now.',
    );
  });

  it('names every board on one line, then each board’s own words for idle time', () => {
    const tasks = { ...quiet, name: 'Tareas', idle: 'Revisa los tests.', cap: { on: true, n: 2 } };
    expect(
      idleText([
        { def: quiet, waitingForYou: 0 },
        { def: tasks, waitingForYou: 3 },
      ]),
    ).toBe(
      [
        'Nothing to do on Criaturas or Tareas right now.',
        '',
        'On Tareas, when there is nothing to do',
        '  Revisa los tests.',
        '',
        'New items on Tareas',
        '  Do not add items: 3 already wait for the person (the cap is 2).',
      ].join('\n'),
    );
  });
});

describe('noWayText', () => {
  it('lists the ways an item may go from its step, forward and back', () => {
    const back = {
      ...def,
      steps: def.steps.map((step) =>
        step.id === 'sanimate' ? { ...step, ways: [...step.ways, 'sconcept'] } : step,
      ),
    };
    expect(noWayText(back, 'CRI-12', 'sanimate', 'Triar')).toBe(
      'CRI-12 has no way "Triar" from Animar. From Animar it goes on to Pulir, or back to Concepto (otea handoff CRI-12 --way "Concepto" --reason "why").',
    );
    expect(noWayText(def, 'CRI-12', 'sconcept', 'Nowhere')).toBe(
      'CRI-12 has no way "Nowhere" from Concepto. From Concepto it goes on to Animar or Done.',
    );
  });
});

describe('refusalText', () => {
  const hinted: Missing = {
    ref: 'note',
    name: 'note',
    reason: 'missing',
    fresh: true,
    hint: 'qué cambió en esta ronda',
  };
  const video: Missing = { ref: 'evid', name: 'Vídeo', reason: 'missing', fresh: true };

  it.each<[string, string, Missing[], string]>([
    [
      'says exactly why a handoff was refused and what to do',
      'CRI-12',
      [
        { ref: 'eart', name: 'Arte conceptual', reason: 'not_new', fresh: true },
        { ref: 'fsteps', name: 'Comprobaciones', reason: 'unchecked', fresh: false },
      ],
      // P7-F8: a part new in each round that holds only earlier files says to attach it again.
      `Not handed off CRI-12: missing Arte conceptual (new this round) and Comprobaciones (every box ticked).\nAttach or fill them with otea attach CRI-12 / otea update CRI-12, then call handoff again.\n${FRESH_RULE}`,
    ],
    [
      'asks for the note a sent-back round needs, saying why',
      'CRI-12',
      [{ ref: 'note', name: 'note', reason: 'missing', fresh: true, hint: '', sentBack: true }],
      'Not handed off CRI-12: missing a note (it was sent back: say what you changed).\nCall handoff again with --note "<what you changed since it was sent back>".',
    ],
    [
      'asks for the note in its own words, alone',
      'REV-2',
      [hinted],
      'Not handed off REV-2: missing a note.\nCall handoff again with --note "<qué cambió en esta ronda>".',
    ],
    [
      'asks for the note in its own words, with the parts',
      'REV-2',
      [video, hinted],
      [
        'Not handed off REV-2: missing Vídeo (new this round) and a note.',
        'Attach or fill them with otea attach REV-2 / otea update REV-2, then call handoff again with --note "<qué cambió en esta ronda>".',
      ].join('\n'),
    ],
  ])('%s', (_, id, missing, expected) => {
    expect(refusalText(id, missing)).toBe(expected);
  });
});

describe('handedText', () => {
  it('says where a handoff left the item', () => {
    expect(handedText(def, 'CRI-12', { step: 'sconcept', phase: 'review' })).toBe(
      'Handed off. CRI-12 waits for the person to review Concepto.',
    );
    expect(handedText(def, 'CRI-12', { step: 'sanimate', phase: 'review' })).toBe(
      'Handed off. CRI-12 waits for another agent to review Animar.',
    );
    expect(handedText(def, 'CRI-12', { step: 'sanimate', phase: 'doing' })).toBe(
      'Handed off. CRI-12 moves on to Animar.',
    );
    expect(handedText(def, 'CRI-12', { closed: 'done' })).toBe('Handed off. CRI-12 is Done.');
  });
});

describe('boardText', () => {
  it('says the board’s own words: about, idle time, the cap, the values of its fields and each step’s instructions', () => {
    const board = { ...def, idle: 'Ordena el @[eart].', cap: { on: true, n: 2 } };

    expect(boardText(board)).toBe(
      [
        'Criaturas: steps for each Criatura',
        '',
        'About this board',
        '  Cada criatura del pantano.',
        '',
        'When there is nothing to do',
        '  Ordena el Arte conceptual.',
        '',
        'New items',
        '  Add items only while fewer than 2 wait for the person.',
        '',
        'What its fields take',
        '  Bioma: one of Pantano, Bosque',
        '  Comprobaciones: any of Silueta, Paleta',
        '',
        // The fields the board's form takes, so no option it lacks is tried (P1-12).
        'To add one',
        '  otea create --collection Criaturas --title "<title>" --field "Descripción=…" --field "Bioma=…" (Bioma may wait)',
        '',
        '1. Concepto: any agent does it; the person reviews it',
        '   When you take it',
        '     Pinta desde la Descripción.',
        '   Antes de entregarlo',
        '     Adjunta el Arte conceptual.',
        '',
        '2. Animar: any agent does it; another agent reviews it, never the one that did it',
        '   When you take it',
        '     Parte del Arte conceptual de Concepto.',
        '   When you review it',
        '     Mira el bucle.',
        '',
        '3. Pulir: the person does it',
        '',
        'Run otea next to get the item to take now.',
      ].join('\n'),
    );
  });

  it('names the values of a level and a yes or no in the language of the board', () => {
    const board = creatures();
    board.parts.fsev = { id: 'fsev', name: 'Gravedad', kind: 'level', hint: '', options: [] };
    board.parts.fok = { id: 'fok', name: 'Revisado', kind: 'yesno', hint: '', options: [] };
    board.steps[0]?.hand.push(
      { ref: 'fsev', req: 'no', fresh: false },
      { ref: 'fok', req: 'no', fresh: false },
    );
    const text = boardText(board);

    expect(text).toContain('  Gravedad: one of baja, media, alta, crítica');
    expect(text).toContain('  Revisado: sí or no');
  });

  it('leaves out a field no step uses', () => {
    const board = creatures();
    const options = [{ id: 'oa', name: 'A' }];
    board.parts.fold = { id: 'fold', name: 'Antiguo', kind: 'choice', hint: '', options };

    expect(boardText(board)).not.toContain('Antiguo');
  });

  it('says how the person weighs the items on the Matrix, and only on a board that has it', () => {
    const board = creatures();
    expect(boardText(board)).not.toContain('Matrix');
    board.parts.feffort = { id: 'feffort', name: 'Esfuerzo', kind: 'level', hint: '', options: [] };
    board.parts.fimp = { id: 'fimp', name: 'Impacto', kind: 'level', hint: '', options: [] };
    board.analysis = { effort: 'feffort', impact: 'fimp' };
    expect(boardText(board)).toContain(
      [
        '',
        'The Matrix',
        '  The person weighs this board’s items on the Matrix, Esfuerzo × Impacto, and fixes the order you take them in: otea next offers them in that order. Estimate Esfuerzo and Impacto on every item you create (otea create … --field "Esfuerzo=…"), the person’s own included, and on every item you take that lacks them (with the hand-in, or otea update <id> --field "Esfuerzo=…"); the person corrects you.',
      ].join('\n'),
    );
    // P4-R3-4: the person's own to-dos were never estimated, since no agent takes them; the
    // example of how to add one gives the Matrix's fields too.
    expect(boardText(board)).toContain(
      '  otea create --collection Criaturas --title "<title>" --field "Descripción=…" --field "Bioma=…" --field "Esfuerzo=…" --field "Impacto=…" (Bioma may wait)',
    );
  });
});

describe('nextText of an item whose words ask for a diagram', () => {
  const def = tareasDeRepo();
  def.steps.push(step('sdos', 'Después'));
  const said = (more: Partial<NextInput> = {}) =>
    nextText(def, {
      id: 'TAR-4',
      title: 'Un diagrama del alta',
      round: 1,
      fields: {},
      evidence: {},
      position: {
        step: def.steps.find(({ doer }) => doer !== 'you')?.id ?? '',
        phase: 'doing' as const,
      },
      missing: [],
      ...more,
    });
  const later = { position: { step: 'sdos', phase: 'doing' as const } };
  const asked = /asks for a diagram|pide un diagrama/;

  it('says so on the step that makes it, and on no later one', () => {
    expect(said()).toMatch(asked);
    expect(said(later)).not.toMatch(asked);
  });

  it('says so on any step where the person’s note asks, also once there is one', () => {
    const note = { note: 'Hacé un diagrama.', by: { kind: 'human' as const, name: 'Ana' } };
    const approved = { ...note, at: '2026-11-12T10:04:00.000Z', step: 'Implementar', round: 1 };
    expect(said({ ...later, approved })).toMatch(asked);
    // A diagram in hand silences the item's words, not a later note that asks for another.
    expect(said({ hasDiagram: true })).not.toMatch(asked);
    expect(said({ ...later, hasDiagram: true, approved })).toMatch(asked);
    expect(said({ hasDiagram: true, approved })).toMatch(asked);
  });
});
