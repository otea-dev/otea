// The handoff scene's captured screens and the words around them. The screens come from the real desk
// (scripts/capture-handoff.mjs); these tests keep what the scene plays whole and in step with its copy.
//   node --test scripts/handoff-frames.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { handoff } from '../src/scenes/handoff/copy.ts';
import { HANDOFF_STATES, missingStates } from '../src/scenes/handoff/manifest.mjs';
import { KEY_FRAMES, STEPS } from '../src/scenes/handoff/scene.ts';
import { STALE_MESSAGE, uiSourceHash } from './ui-source-hash.mjs';

const frames = (lang) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../src/scenes/handoff/frames/${lang}.json`, import.meta.url)),
      'utf8',
    ),
  );
// The task the scene follows: the list has the other two items too, each with its own agent.
const row = (state, id) => state.blocks.find((b) => b.kind === 'row' && b.key === id);

describe('the manifest', () => {
  test('a capture with every screen is whole, in both languages', () => {
    for (const lang of ['es', 'en']) assert.deepEqual(missingStates(frames(lang).states), [], lang);
  });

  test('a capture that lacks a screen is reported by its name', () => {
    for (const name of HANDOFF_STATES) {
      const { [name]: _gone, ...rest } = frames('es').states;
      assert.deepEqual(missingStates(rest), [name]);
    }
    assert.deepEqual(missingStates(undefined), [...HANDOFF_STATES]);
  });

  test('the stills of reduced motion are screens of the manifest', () => {
    for (const name of KEY_FRAMES) assert.ok(HANDOFF_STATES.includes(name), name);
  });
});

describe('the screens come from the UI as it is', () => {
  test('they were captured from the ui/src that is in the repo now', () => {
    const now = uiSourceHash();
    for (const lang of ['es', 'en'])
      assert.equal(frames(lang).uiSource, now, `${lang}: ${STALE_MESSAGE}`);
  });
});

describe('what the screens show is the story', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: the task moves between the lanes in the order the scene tells`, () => {
      const { id, states: s } = frames(lang);
      const at = (name) => `${row(s[name], id)?.lane}/${row(s[name], id)?.look}`;
      assert.equal(at('working'), 'ag/working'); // an agent has it
      assert.equal(at('handed'), 'you/yours'); // handed over: it is yours
      assert.equal(at('review'), 'you/yours');
      assert.equal(at('sent'), 'ag/queued'); // sent back: it waits for an agent
      assert.equal(at('claimed'), 'ag/working'); // an agent took it again
      assert.equal(at('handed2'), 'you/yours'); // handed over again
      assert.equal(at('approved'), 'none/done'); // approved: closed
    });

    test(`${lang}: the sheet offers the two moves, and the notes ask for words`, () => {
      const s = frames(lang).states;
      for (const name of ['review', 'handed2']) {
        const sheet = s[name].sheet ?? '';
        assert.match(
          sheet,
          /<button[^>]*class="btn primary"[^>]*data-move="done"/,
          `${name}: approve`,
        );
        assert.match(sheet, /class="btn quiet"[^>]*data-move=/, `${name}: send back`);
      }
      assert.match(s.notes.sheet ?? '', /<textarea/);
      assert.match(s.notes.sheet ?? '', /class="btn primary" disabled=""/); // Enviar waits for words
      assert.ok((s.notes.typed ?? '').length > 20, 'the note the scene types');
    });

    // the talk scene leaves three items; the other two stay with their agents while this one goes through its rounds
    test(`${lang}: the list is whole in every screen (every section, the three items)`, () => {
      const { id, states } = frames(lang);
      for (const [name, state] of Object.entries(states)) {
        assert.equal(state.blocks.filter((b) => b.kind === 'sec').length, 6, name);
        const rows = state.blocks.filter((b) => b.kind === 'row');
        assert.equal(rows.length, 3, name);
        const others = rows.filter((b) => b.key !== id).map((b) => `${b.lane}/${b.look}`);
        assert.deepEqual(
          others,
          ['ag/working', 'ag/working'],
          `${name}: the other two items stay with their agents`,
        );
      }
    });
  }
});

describe('the words beside the scene', () => {
  test('every step of the scene belongs to exactly one line, in order, in both languages', () => {
    for (const lang of ['es', 'en']) {
      const flat = handoff[lang].beats.flatMap((b) => b.steps);
      assert.deepEqual(flat, [...STEPS], lang);
    }
  });

  test('both languages say the same number of things', () => {
    assert.equal(handoff.es.beats.length, handoff.en.beats.length);
    assert.equal(handoff.es.stills.length, KEY_FRAMES.length);
    assert.equal(handoff.en.stills.length, KEY_FRAMES.length);
  });

  // In round 1 a click on Aprobar is ignored and the cursor shows Devolver…: the scene waits for that step.
  // The hint says so, by the name the desk gives the button, so the ignored click reads as intended.
  test('the hint names Devolver…, the step the first round waits for, as the desk calls it', () => {
    for (const lang of ['es', 'en']) {
      const sheet = frames(lang).states.review.sheet ?? '';
      const label = sheet
        .match(/<button[^>]*class="btn quiet"[^>]*data-move="[^"]*"[^>]*>([^<]+)</)?.[1]
        ?.trim();
      assert.ok(label, `${lang}: the send-back button is in the review screen`);
      assert.ok(handoff[lang].hint.includes(label), `${lang}: the hint names «${label}»`);
    }
  });

  // README and docs/desk.md: an agent may pass on the person's words (the desk shows it as relayed); only
  // a decision that closes an item or lands code is never relayed. So no line may say that no command, or
  // nobody but the person, can send a task back or approve it, nor that an approval always closes.
  test('it never says that no command can approve or send back, nor that approving always closes', () => {
    for (const lang of ['es', 'en']) {
      const copy = handoff[lang];
      const said = JSON.stringify([
        copy.note,
        copy.hint,
        copy.lede,
        ...copy.stills,
        ...copy.beats.map((b) => b.text),
      ]);
      assert.doesNotMatch(said, /ningún comando|no command|sin comando/i, lang);
      assert.doesNotMatch(
        said,
        /[Ll]a tarea se cierra|The task closes/,
        `${lang}: the closing is the tasks board's`,
      );
    }
  });

  test('the Spanish keeps the glossary of the app (no «añadir», «elemento», «secretaria», «celular», «móvil»)', () => {
    const text = JSON.stringify(handoff.es);
    assert.doesNotMatch(text, /añad|elemento|secretaria|celular|móvil/i);
  });
});
