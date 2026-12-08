// The «desk to phone» scene's captured screens and the words around them. The screens come from the real desk and
// the real phone UI (scripts/capture-phone.mjs); these tests keep what the scene plays whole, true to the story it
// tells, free of anything of the computer it was taken on, and in step with its copy.
//   node --test scripts/phone-frames.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { phone } from '../src/scenes/phone/copy.ts';
import { missingStates, PHONE_STATES } from '../src/scenes/phone/manifest.mjs';
import { KEY_FRAMES, STEPS } from '../src/scenes/phone/scene.ts';
import { STALE_MESSAGE, uiSourceHash } from './ui-source-hash.mjs';

const capture = (lang) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../src/scenes/phone/frames/${lang}.json`, import.meta.url)),
      'utf8',
    ),
  );
const CODE = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/;

describe('the manifest', () => {
  test('a capture with every screen is whole, in both languages', () => {
    for (const lang of ['es', 'en']) assert.deepEqual(missingStates(capture(lang)), [], lang);
  });

  test('a capture that lacks a screen is reported by where it lies and its name', () => {
    for (const [where, names] of Object.entries(PHONE_STATES)) {
      for (const name of names) {
        const cut = structuredClone(capture('es'));
        delete cut[where].states[name];
        assert.deepEqual(missingStates(cut), [`${where}/${name}`]);
      }
    }
    assert.equal(missingStates(undefined).length, Object.values(PHONE_STATES).flat().length);
  });

  test('the stills of reduced motion are screens of the manifest', () => {
    const all = Object.values(PHONE_STATES).flat();
    for (const name of KEY_FRAMES) assert.ok(all.includes(name), name);
  });
});

describe('the screens come from the UI as it is', () => {
  test('they were captured from the ui/src that is in the repo now', () => {
    const now = uiSourceHash();
    for (const lang of ['es', 'en']) {
      const message = STALE_MESSAGE.replaceAll('capture:handoff', 'capture:phone').replaceAll(
        'handoff/frames',
        'phone/frames',
      );
      assert.equal(capture(lang).uiSource, now, `${lang}: ${message}`);
    }
  });
});

describe('what the screens show is the story', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: the desk's code is the one the phone pairs with`, () => {
      const c = capture(lang);
      const onDesk = c.desk.states.qr.layer;
      assert.match(onDesk, /<svg class="qr"/, 'the desk draws a QR');
      const deskCode = onDesk.match(CODE)?.[0];
      assert.ok(deskCode, 'the dialog says the pairing code');
      assert.equal(
        c.phone.states.pair.root.match(CODE)?.[0],
        deskCode,
        'the phone shows the code the QR carried',
      );
      assert.ok(
        onDesk.replace(/<[^>]+>/g, '').includes(c.lan),
        'the dialog says where the QR points',
      ); // its address breaks at the dots
      assert.ok(c.phone.states.pair.root.includes(c.lan), 'the phone says where it pairs');
    });

    test(`${lang}: the phone pairs, opens Otea, opens the task and approves it`, () => {
      const p = capture(lang).phone.states;
      assert.match(p.pair.root, /pair-route ask/);
      assert.match(p.pair.root, /type="submit" class="btn primary"/);
      assert.match(p.paired.root, /pair-route paired/);
      assert.equal(p.toca.blocks.filter((b) => b.kind === 'row').length, 1);
      assert.equal(
        p.toca.blocks.find((b) => b.kind === 'row').look,
        'yours',
        'the task waits for the person',
      );
      assert.match(p.toca.tabbar, /class="tbadge">1</, 'the bar counts it');
      assert.match(p.review.sheet, /<button type="button" class="btn quiet"[^>]*>/, 'Devolver…');
      assert.match(p.review.sheet, /<button type="button" class="btn primary">/, 'Aprobar');
      assert.equal(
        p.approved.blocks.filter((b) => b.kind === 'row').length,
        0,
        'nothing is left to review',
      );
      assert.equal(p.approved.sheet, null, 'the page went back');
      assert.match(p.approved.layer, /toast/, 'the desk says what it closed, with Deshacer');
    });

    test(`${lang}: the capture holds nothing of the computer it was taken on, and no key`, () => {
      const text = JSON.stringify(capture(lang));
      // a path of this machine (a drive letter, as JSON writes its backslashes, or a home folder), a session, and any long hex token
      assert.doesNotMatch(
        text,
        /[A-Za-z]:\\\\|\/Users\/|\/home\/|\.local\b|otea_session|otea_device|token=/,
      );
      assert.doesNotMatch(text, /[0-9a-f]{32,}/, 'no token or key');
      const addresses = new Set(text.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g));
      assert.deepEqual([...addresses], [capture(lang).lan], 'the only address is the made-up one');
    });
  }
});

describe('the words beside the scene', () => {
  test('every step of the scene belongs to exactly one line, in order, in both languages', () => {
    for (const lang of ['es', 'en'])
      assert.deepEqual(
        phone[lang].beats.flatMap((b) => b.steps),
        [...STEPS],
        lang,
      );
  });

  test('both languages say the same number of things', () => {
    assert.equal(phone.es.beats.length, phone.en.beats.length);
    assert.equal(phone.es.stills.length, KEY_FRAMES.length);
    assert.equal(phone.en.stills.length, KEY_FRAMES.length);
  });

  // docs/phone.md: the local network is the default way, plain HTTP, same Wi-Fi; Tailscale is optional and is what
  // reaches Otea away from home and what push needs. The scene pairs on the local network and must say so, and never
  // that Tailscale is needed.
  test('it says the phone pairs on the same network and that Tailscale is optional, never required', () => {
    for (const lang of ['es', 'en']) {
      const copy = phone[lang];
      assert.match(`${copy.lede} ${copy.note}`, /misma red|same network/, lang);
      assert.match(copy.note, /opcional|optional/, lang);
      assert.doesNotMatch(
        JSON.stringify(copy),
        /necesitas Tailscale|requiere Tailscale|you need Tailscale|requires Tailscale/i,
        lang,
      );
    }
  });

  // README: approve, send back and answer from the phone. It must not claim the phone does more (it cannot
  // change settings of the project, and the scene shows only approving).
  test('it never says the phone does what only the desk does', () => {
    for (const lang of ['es', 'en']) {
      const said = JSON.stringify([
        phone[lang].lede,
        phone[lang].note,
        ...phone[lang].beats.map((b) => b.text),
      ]);
      assert.doesNotMatch(said, /configurar|configure|settings|ajustes/i, lang);
    }
  });

  test('the Spanish keeps the glossary of the app (no «añadir», «elemento», «secretaria», «celular», «móvil»)', () => {
    assert.doesNotMatch(JSON.stringify(phone.es), /añad|elemento|secretaria|celular|móvil/i);
  });
});
