// The «one message, several tasks» scene's captured screens and the words around them. The screens come from the
// real desk (scripts/capture-talk.mjs); these tests keep what the scene plays whole, true to the story it tells,
// and in step with its copy.
//   node --test scripts/talk-frames.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { talk } from '../src/scenes/talk/copy.ts';
import { missingStates, TALK_STATES } from '../src/scenes/talk/manifest.mjs';
import { KEY_FRAMES, STEPS } from '../src/scenes/talk/scene.ts';
import { STALE_MESSAGE, uiSourceHash } from './ui-source-hash.mjs';

const frames = (lang) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../src/scenes/talk/frames/${lang}.json`, import.meta.url)),
      'utf8',
    ),
  );
const view = (lang, name) => frames(lang).states[name].regions.view;
const chipsOf = (html) =>
  [...html.matchAll(/<button type="button" class="hb-chip">(.*?)<\/button>/gs)].map((m) => m[1]);

describe('the manifest', () => {
  test('a capture with every screen is whole, in both languages', () => {
    for (const lang of ['es', 'en']) assert.deepEqual(missingStates(frames(lang).states), [], lang);
  });

  test('a capture that lacks a screen is reported by its name', () => {
    for (const name of TALK_STATES) {
      const { [name]: _gone, ...rest } = frames('es').states;
      assert.deepEqual(missingStates(rest), [name]);
    }
    assert.deepEqual(missingStates(undefined), [...TALK_STATES]);
  });

  test('the stills of reduced motion are screens of the manifest', () => {
    for (const name of KEY_FRAMES) assert.ok(TALK_STATES.includes(name), name);
  });
});

describe('the screens come from the UI as it is', () => {
  test('they were captured from the ui/src that is in the repo now', () => {
    const now = uiSourceHash();
    for (const lang of ['es', 'en']) {
      assert.equal(
        frames(lang).uiSource,
        now,
        `${lang}: ${STALE_MESSAGE.replaceAll('capture:handoff', 'capture:talk').replaceAll('handoff/frames', 'talk/frames')}`,
      );
    }
  });
});

describe('what the screens show is the story', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: one message goes in, and an item stands on each of three boards`, () => {
      const f = frames(lang);
      const ids = f.ids;
      assert.equal(ids.length, 3);
      assert.equal(
        new Set(ids.map((id) => id.split('-')[0])).size,
        3,
        'each item is on a board of its own',
      );
      assert.equal(Object.keys(f.boards).length, 3);
      // the message the scene types is the one the thread then shows, once
      const typed = f.states.empty.typed;
      assert.ok(typed.length > 80, 'the message holds several things');
      assert.ok(view(lang, 'sent').includes(typed), 'the sent screen has the message');
      assert.equal(view(lang, 'empty').includes(typed), false, 'the first screen has none');
      // the rail names the three boards
      const navs = f.states.replied.regions.navs;
      for (const name of Object.values(f.boards))
        assert.ok(navs.includes(name), `the rail names ${name}`);
    });

    test(`${lang}: the branch hangs from the reply: queued first, then taken by an agent each`, () => {
      const f = frames(lang);
      assert.equal(chipsOf(view(lang, 'sent')).length, 0);
      assert.equal(chipsOf(view(lang, 'read')).length, 0);
      const queued = chipsOf(view(lang, 'replied'));
      const taken = chipsOf(view(lang, 'taken'));
      assert.equal(queued.length, 3);
      assert.equal(taken.length, 3);
      for (const [i, id] of f.ids.entries()) {
        assert.ok(
          queued[i].includes(`>${id}<`) && taken[i].includes(`>${id}<`),
          `${id} is on the branch, in order`,
        );
      }
      for (const chip of queued) assert.match(chip, /data-state="hablar\.st\.queued"/);
      // an agent's mark stands on each taken chip, and the three marks are three different agents
      for (const chip of taken)
        assert.match(chip, /data-state="hablar\.st\.working"><span class="mk"/);
      const marks = taken.map((c) => c.match(/class="mk"[^>]*>([^<]+)</)?.[1]);
      assert.equal(new Set(marks).size, 3, `three agents: ${marks}`);
    });

    test(`${lang}: nobody works before the assistant has made the items, and the desk says so`, () => {
      const f = frames(lang);
      // no agent is connected until there is work: the bar's pill says it
      assert.match(f.states.replied.regions.topbar, /Ningún agente|No worker/i);
      assert.doesNotMatch(f.states.taken.regions.topbar, /Ningún agente|No worker/i);
    });

    test(`${lang}: the capture holds nothing of this computer`, () => {
      const text = JSON.stringify(frames(lang));
      // a path of this machine (a drive letter, as JSON writes its backslashes, or a home folder), its network, and any long hex token
      assert.doesNotMatch(
        text,
        /[A-Za-z]:\\\\|\/Users\/|\/home\/|192\.168\.|\.local\b|otea_session|otea_device|token=/,
      );
      assert.doesNotMatch(text, /[0-9a-f]{32,}/, 'no token or key');
    });
  }
});

describe('the words beside the scene', () => {
  test('every step of the scene belongs to exactly one line, in order, in both languages', () => {
    for (const lang of ['es', 'en']) {
      assert.deepEqual(
        talk[lang].beats.flatMap((b) => b.steps),
        [...STEPS],
        lang,
      );
    }
  });

  test('both languages say the same number of things', () => {
    assert.equal(talk.es.beats.length, talk.en.beats.length);
    assert.equal(talk.es.stills.length, KEY_FRAMES.length);
    assert.equal(talk.en.stills.length, KEY_FRAMES.length);
  });

  // The hint names the button by the name the desk gives it.
  test('the hint names Enviar / Send as the desk calls it', () => {
    for (const lang of ['es', 'en']) {
      const label = view(lang, 'empty').match(
        /class="hb-send"[^>]*>\s*<span class="lb">([^<]+)</,
      )?.[1];
      assert.ok(label, `${lang}: the send button is in the first screen`);
      assert.ok(talk[lang].hint.includes(label), `${lang}: the hint names «${label}»`);
    }
  });

  // README: the assistant never does an item itself, and a decision that closes an item or lands code is
  // never relayed. The scene must not say that it does the work, or that it decides for the person.
  test('it never says the assistant does the work or decides', () => {
    for (const lang of ['es', 'en']) {
      const copy = talk[lang];
      const said = JSON.stringify([
        copy.lede,
        copy.note,
        ...copy.stills,
        ...copy.beats.map((b) => b.text),
      ]);
      assert.doesNotMatch(
        said,
        /hace el trabajo|decide por ti|aprueba por ti|does the work|decides for you|approves for you/i,
        lang,
      );
      assert.match(copy.note, /no hace|does not do/, `${lang}: the note says what it does not do`);
    }
  });

  // README and docs/working-with-agents.md: Otea itself starts no agent. The assistant (a session of the person's
  // own agent) launches the workers as background subagents, or, when the harness cannot, tells the person how many
  // sessions to open. A line that says an agent per board takes the tasks must say that too, and none says Otea starts them.
  test('it says who gets the agents going: the assistant launches them or says how many sessions to open, never Otea', () => {
    for (const lang of ['es', 'en']) {
      const copy = talk[lang];
      assert.match(copy.lede, /sesiones|sessions/, `${lang}: the lede`);
      const said = JSON.stringify([
        copy.lede,
        copy.note,
        ...copy.stills,
        ...copy.beats.map((b) => b.text),
      ]);
      assert.doesNotMatch(said, /Otea (lanza|arranca|inicia|starts|launches)/i, lang);
    }
  });

  test('the Spanish keeps the glossary of the app (no «añadir», «elemento», «secretaria», «celular», «móvil»)', () => {
    assert.doesNotMatch(JSON.stringify(talk.es), /añad|elemento|secretaria|celular|móvil/i);
  });
});
