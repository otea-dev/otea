// The phone's forms of the talk and handoff scenes: the app's own phone layout, captured from a phone browser
// (scripts/capture-talk.mjs and capture-handoff.mjs with --form phone), played by the same steps as the desk's.
// These tests keep the captured screens whole, fresh and clean, and the scripts in step with the desk's: a page that
// follows the scene (the beats, the lights) must not be able to tell the two forms apart.
//   node --test scripts/phone-forms.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { handoff } from '../src/scenes/handoff/copy.ts';
import {
  HANDOFF_STATES,
  missingStates as missingHandoff,
  PHONE_HANDOFF_STATES,
} from '../src/scenes/handoff/manifest.mjs';
import { KEY_FRAMES as HANDOFF_KEYS, STEPS as HANDOFF_STEPS } from '../src/scenes/handoff/scene.ts';
import { talk } from '../src/scenes/talk/copy.ts';
import { missingStates as missingTalk, TALK_STATES } from '../src/scenes/talk/manifest.mjs';
import { KEY_FRAMES as TALK_KEYS, STEPS as TALK_STEPS } from '../src/scenes/talk/scene.ts';
import { uiSourceHash } from './ui-source-hash.mjs';

const LANGS = ['es', 'en'];
const file = (path) => fileURLToPath(new URL(`../src/scenes/${path}`, import.meta.url));
const frames = (scene, lang, form = 'phone') =>
  JSON.parse(
    readFileSync(file(`${scene}/frames/${form === 'phone' ? 'phone-' : ''}${lang}.json`), 'utf8'),
  );
const source = (path) => readFileSync(file(path), 'utf8');

describe('the manifests', () => {
  test('a phone capture with every screen is whole, in both languages', () => {
    for (const lang of LANGS) {
      assert.deepEqual(missingTalk(frames('talk', lang).states), [], `talk ${lang}`);
      assert.deepEqual(
        missingHandoff(frames('handoff', lang).states, PHONE_HANDOFF_STATES),
        [],
        `handoff ${lang}`,
      );
    }
  });

  test('the phone has every screen the desk has, by the same name (and the item it opens again)', () => {
    assert.deepEqual(PHONE_HANDOFF_STATES.slice(0, HANDOFF_STATES.length), HANDOFF_STATES);
    assert.deepEqual(PHONE_HANDOFF_STATES.slice(HANDOFF_STATES.length), ['review2']);
    for (const lang of LANGS) {
      assert.deepEqual(
        Object.keys(frames('talk', lang).states),
        Object.keys(frames('talk', lang, 'desk').states),
        `talk ${lang}`,
      );
      assert.deepEqual(
        Object.keys(frames('handoff', lang).states).filter((n) => n !== 'review2'),
        Object.keys(frames('handoff', lang, 'desk').states),
        `handoff ${lang}`,
      );
    }
  });

  test('a phone capture that lacks a screen is reported by its name', () => {
    for (const name of PHONE_HANDOFF_STATES) {
      const { [name]: _gone, ...rest } = frames('handoff', 'es').states;
      assert.deepEqual(missingHandoff(rest, PHONE_HANDOFF_STATES), [name]);
    }
    for (const name of TALK_STATES) {
      const { [name]: _gone, ...rest } = frames('talk', 'es').states;
      assert.deepEqual(missingTalk(rest), [name]);
    }
  });

  test('the stills of reduced motion are screens of the phone captures', () => {
    for (const name of TALK_KEYS) assert.ok(frames('talk', 'es').states[name], `talk ${name}`);
    for (const name of HANDOFF_KEYS)
      assert.ok(frames('handoff', 'es').states[name], `handoff ${name}`);
  });
});

describe('the screens come from the UI as it is', () => {
  test('the phone captures were taken from the ui/src that is in the repo now', () => {
    const now = uiSourceHash();
    for (const lang of LANGS) {
      for (const scene of ['talk', 'handoff']) {
        assert.equal(
          frames(scene, lang).uiSource,
          now,
          `${scene} ${lang}: the phone screens were taken from an older ui/src. Run \`npm --prefix site run capture:${scene} -- --form phone\` ` +
            `(it needs a built UI: \`npm run build:ui\` at the repo root) and commit site/src/scenes/${scene}/frames/phone-*.json.`,
        );
      }
    }
  });

  test('they were taken from a phone, not from the desk', () => {
    for (const lang of LANGS) {
      assert.equal(frames('talk', lang).form, 'phone');
      assert.equal(frames('handoff', lang).form, 'phone');
      assert.match(
        frames('talk', lang).states.empty.regions.tabbar,
        /data-tab="hablar"/,
        'the phone has its bar of tabs',
      );
      assert.equal(frames('handoff', lang).states.working.tabbar.includes('data-tab="toca"'), true);
    }
  });
});

describe("what the phone shows is the desk's story", () => {
  const chipsOf = (html) =>
    [...html.matchAll(/<button type="button" class="hb-chip">(.*?)<\/button>/gs)].map((m) => m[1]);
  for (const lang of LANGS) {
    test(`${lang}: talk: the same message, the same three items on three boards, each taken by its own agent`, () => {
      const phone = frames('talk', lang);
      const desk = frames('talk', lang, 'desk');
      assert.deepEqual(phone.ids, desk.ids);
      assert.deepEqual(phone.boards, desk.boards);
      assert.equal(
        phone.states.empty.typed,
        desk.states.empty.typed,
        'the message the scene types',
      );
      assert.ok(
        phone.states.sent.regions.view.includes(phone.states.empty.typed),
        'the thread holds it once sent',
      );
      assert.equal(phone.states.empty.regions.view.includes(phone.states.empty.typed), false);
      const queued = chipsOf(phone.states.replied.regions.view);
      const taken = chipsOf(phone.states.taken.regions.view);
      assert.equal(queued.length, 3);
      assert.equal(taken.length, 3);
      for (const [i, id] of phone.ids.entries())
        assert.ok(queued[i].includes(`>${id}<`) && taken[i].includes(`>${id}<`), id);
      for (const chip of queued) assert.match(chip, /data-state="hablar\.st\.queued"/);
      const marks = taken.map((c) => c.match(/class="mk"[^>]*>([^<]+)</)?.[1]);
      assert.equal(new Set(marks).size, 3, `three agents: ${marks}`);
      assert.deepEqual(
        [...marks].sort(),
        [...taken.map((c) => c.match(/class="mk"[^>]*>([^<]+)</)?.[1])].sort(),
      );
      assert.match(
        phone.states.replied.regions.topbar,
        /Ningún agente|No worker/i,
        'nobody works before the items exist',
      );
      assert.doesNotMatch(phone.states.taken.regions.topbar, /Ningún agente|No worker/i);
    });

    test(`${lang}: handoff: the task goes through the two rounds the desk tells, on the phone's screens`, () => {
      const { id, states: s } = frames('handoff', lang);
      assert.equal(id, frames('handoff', lang, 'desk').id);
      const row = (name) => s[name].blocks.find((b) => b.kind === 'row' && b.key === id);
      // the phone folds the agents' items into a line: the task is a row only while it is yours
      assert.equal(row('working'), undefined);
      for (const name of ['handed', 'review', 'handed2', 'review2'])
        assert.equal(`${row(name)?.lane}/${row(name)?.look}`, 'you/yours', name);
      for (const name of ['sent', 'claimed', 'approved']) assert.equal(row(name), undefined, name);
      // the item's page stands over the list in the two reviews and while the note is written, and nowhere else
      for (const name of Object.keys(s))
        assert.equal(!!s[name].sheet, ['review', 'notes', 'review2'].includes(name), name);
      for (const name of ['review', 'review2']) {
        assert.match(s[name].sheet, /class="btn quiet"[^>]*>[^<]*…/, `${name}: send back…`);
        assert.match(s[name].sheet, /class="btn primary"/, `${name}: approve`);
      }
      // the note is asked for in a sheet from below, and Enviar waits for words
      assert.match(s.notes.layer, /<textarea class="p-sb-area"/);
      assert.match(s.notes.layer, /class="btn primary" disabled=""/);
      assert.ok((s.notes.typed ?? '').length > 20, 'the note the scene types');
      assert.equal(
        s.notes.typed,
        frames('handoff', lang, 'desk').states.notes.typed,
        'the same note as the desk',
      );
      // what the app says it did: a toast with Deshacer, on the way back and on the way out
      assert.match(s.sent.layer, /class="pop e-top toast"/);
      assert.match(s.approved.layer, /class="pop e-top toast"/);
      // round two is round two
      assert.match(s.handed2.blocks.find((b) => b.key === id).content, /ronda 2|round 2/);
    });

    test(`${lang}: nobody works the other two items by name, and the three agents keep their items`, () => {
      const text = JSON.stringify(frames('handoff', lang).states);
      assert.doesNotMatch(text, /(asistente|assistant) (te lo entrega|hands it to you|did it)/);
    });
  }
});

describe('the captures hold nothing of this computer', () => {
  for (const scene of ['talk', 'handoff']) {
    for (const lang of LANGS) {
      test(`${scene} ${lang}: no path, address, token or key`, () => {
        const text = JSON.stringify(frames(scene, lang));
        // a path of this machine (a drive letter, as JSON writes its backslashes, or a home folder), its network, and any long hex token
        assert.doesNotMatch(
          text,
          /[A-Za-z]:\\\\|\/Users\/|\/home\/|192\.168\.|\.local\b|otea_session|otea_device|token=/,
        );
        assert.doesNotMatch(text, /[0-9a-f]{32,}/, 'no token or key');
        assert.doesNotMatch(text, /harbor-pc|C:\/|D:\//i, 'no name of this computer');
      });
    }
  }
});

// ── the script: the phone says what the desk says, in the same order ──
// A page that follows the scene (the beats, the lights that leave the demo when a decision is pressed) listens to the steps and
// the decisions of the frame. The phone's script is its own (its screens are other ones), but it must announce the same
// steps in the same order and ask for the same decisions with the same names.
const steps = (src) => [...src.matchAll(/run\.step\('([a-z0-9-]+)'\)/g)].map((m) => m[1]);

// Each decision of a script: the step it is under, the names of its options and the one that moves the scene on.
function decisions(src) {
  const out = [];
  let step = null;
  const token = /run\.step\('([a-z0-9-]+)'\)|run\.decide\(\{/g;
  for (let m = token.exec(src); m; m = token.exec(src)) {
    if (m[1]) {
      step = m[1];
      continue;
    }
    // the object literal of the call: up to its matching brace
    let depth = 1;
    let i = token.lastIndex;
    while (depth > 0 && i < src.length) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
      i++;
    }
    const body = src.slice(token.lastIndex, i - 1);
    const options = body.match(/options:\s*\{/);
    // the options' names: the literal split at its top-level commas, each piece's first word (`approve: move(0)`, `send`)
    const keys = [];
    if (options?.index !== undefined) {
      let d = 1;
      let piece = '';
      for (let j = options.index + options[0].length; d > 0 && j < body.length; j++) {
        const c = body[j];
        if (c === '{' || c === '(' || c === '[') d++;
        else if (c === '}' || c === ')' || c === ']') d--;
        if (d === 0 || (d === 1 && c === ',')) {
          const key = piece.match(/^\s*([\w$]+)/)?.[1];
          if (key) keys.push(key);
          piece = '';
        } else piece += c;
      }
    }
    out.push({ step, keys, pick: body.match(/pick:\s*'([a-zA-Z-]+)'/)?.[1] });
  }
  return out;
}

describe('the phone announces what the desk announces', () => {
  test("the handoff: the same steps, in the same order, as the desk's script", () => {
    const desk = steps(source('handoff/scene.ts'));
    const phone = steps(source('handoff/phone-scene.ts'));
    assert.deepEqual(desk, [...HANDOFF_STEPS], 'the desk plays the steps it declares');
    assert.deepEqual(phone, desk);
  });

  test('the handoff: the same decisions, under the same steps, with the same names and the same choice', () => {
    const desk = decisions(source('handoff/scene.ts'));
    const phone = decisions(source('handoff/phone-scene.ts'));
    assert.deepEqual(
      desk.map((d) => d.step),
      ['review', 'decide-1', 'decide-send', 'decide-2'],
      'the desk asks four times (this guard sees them)',
    );
    assert.deepEqual(
      desk.map((d) => d.keys),
      [['open'], ['approve', 'sendBack'], ['send'], ['approve', 'sendBack']],
      'the guard reads the names of the options',
    );
    assert.deepEqual(phone, desk);
  });

  test("the talk plays one script on both forms: the phone imports the desk's", () => {
    assert.match(
      source('talk/phone-frame.ts'),
      /import \{(?=[^}]*\bplay\b)(?=[^}]*\bREST\b)(?=[^}]*\bSTEPS\b)[^}]*\} from '\.\/scene\.ts'/,
    );
    assert.match(source('talk/phone-frame.ts'), /scene: 'talk'/);
    assert.deepEqual(steps(source('talk/scene.ts')), [...TALK_STEPS]);
    assert.match(source('handoff/phone-frame.ts'), /scene: 'handoff'/);
    assert.match(source('handoff/phone-frame.ts'), /steps: STEPS/);
  });

  test('the beats of the copy cover the steps of both forms, in both languages, whatever the form', () => {
    for (const lang of LANGS) {
      assert.deepEqual(
        talk[lang].beats.flatMap((b) => b.steps),
        [...TALK_STEPS],
        `talk ${lang}`,
      );
      assert.deepEqual(
        handoff[lang].beats.flatMap((b) => b.steps),
        [...HANDOFF_STEPS],
        `handoff ${lang}`,
      );
      assert.deepEqual(
        steps(source('handoff/phone-scene.ts')),
        handoff[lang].beats.flatMap((b) => b.steps),
        `handoff phone ${lang}`,
      );
    }
  });

  test('the stills of the two forms are the same key frames', () => {
    // the page asks for `?still=<name>` of the form it shows: both forms have the same names
    for (const lang of LANGS) {
      for (const name of HANDOFF_KEYS)
        assert.ok(
          frames('handoff', lang).states[name] && frames('handoff', lang, 'desk').states[name],
          name,
        );
      for (const name of TALK_KEYS)
        assert.ok(
          frames('talk', lang).states[name] && frames('talk', lang, 'desk').states[name],
          name,
        );
    }
  });
});

describe('the words of the phone form', () => {
  test('both scenes have a phone form in both languages, and the page asks for it by its own address', () => {
    for (const lang of LANGS) {
      for (const [name, copy] of [
        ['talk', talk[lang]],
        ['handoff', handoff[lang]],
      ]) {
        assert.ok(copy.phone?.hint && copy.phone.hintTouch && copy.phone.frame, `${name} ${lang}`);
        assert.doesNotMatch(
          JSON.stringify(copy.phone),
          /escritorio|desk/i,
          `${name} ${lang}: the phone's words do not name the desk`,
        );
      }
    }
    for (const [component, base] of [
      ['TalkScene', 'talk'],
      ['HandoffScene', 'handoff'],
    ]) {
      const src = readFileSync(
        fileURLToPath(new URL(`../src/components/${component}.astro`, import.meta.url)),
        'utf8',
      );
      assert.match(
        src,
        new RegExp(
          `phoneFrame=\\{lang === 'es' \\? '/scene/${base}/phone/' : '/en/scene/${base}/phone/'\\}`,
        ),
      );
    }
  });

  test('the hints name the buttons as the phone calls them', () => {
    for (const lang of LANGS) {
      const { states } = frames('handoff', lang);
      const label = states.review.sheet.match(/class="btn quiet"[^>]*>([^<]+)</)?.[1]?.trim();
      assert.ok(label, `${lang}: the send-back button of the phone's review`);
      assert.ok(
        handoff[lang].phone.hint.includes(label) && handoff[lang].phone.hintTouch.includes(label),
        `${lang}: names «${label}»`,
      );
      const send = frames('talk', lang).states.empty.regions.view.match(
        /class="hb-send"[^>]*>\s*<span class="lb">([^<]+)</,
      )?.[1];
      assert.ok(send, `${lang}: Enviar / Send is on the phone's Talk`);
      assert.ok(
        talk[lang].phone.hint.includes(send) && talk[lang].phone.hintTouch.includes(send),
        `${lang}: names «${send}»`,
      );
    }
  });
});
