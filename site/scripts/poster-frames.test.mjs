// The pictures the landing shows while a scene loads (public/scene-posters, scripts/capture-posters.mjs): one for each
// scene, language and theme, taken from the ui/src that is in the repo now.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { uiSourceHash } from './ui-source-hash.mjs';

const dir = fileURLToPath(new URL('../public/scene-posters/', import.meta.url));

// (the first and the third demo are objects on the page's ground: their picture is a PNG with no ground; the second is a desk, a JPEG)
const ext = (scene) => (scene === 'handoff' ? 'jpg' : 'png');

test('every scene has its picture in each language and theme, and none is empty', () => {
  for (const scene of ['talk', 'handoff', 'phone'])
    for (const lang of ['es', 'en'])
      for (const theme of ['dark', 'light']) {
        const name = `${scene}-${lang}-${theme}.${ext(scene)}`;
        assert.ok(
          existsSync(`${dir}${name}`),
          `${name} is missing: run npm --prefix site run capture:posters`,
        );
        assert.ok(statSync(`${dir}${name}`).size > 4000, `${name} is empty`);
      }
});

// A phone's screen gets the scene in the app's own phone layout (talk and handoff): its first frame has its own picture.
test('the scenes that have a phone form have its picture too, in each language and theme', () => {
  for (const scene of ['talk', 'handoff', 'phone'])
    for (const lang of ['es', 'en'])
      for (const theme of ['dark', 'light']) {
        const name = `${scene}-${lang}-${theme}-phone.${ext(scene)}`;
        assert.ok(
          existsSync(`${dir}${name}`),
          `${name} is missing: run npm --prefix site run capture:posters`,
        );
        assert.ok(statSync(`${dir}${name}`).size > 4000, `${name} is empty`);
      }
});

test('they were taken from the ui/src that is in the repo now', () => {
  const taken = JSON.parse(readFileSync(`${dir}source.json`, 'utf8')).uiSource;
  assert.equal(
    taken,
    uiSourceHash(),
    'The scene pictures are older than ui/src. Run `npm --prefix site run build && npm --prefix site run capture:posters` and commit site/public/scene-posters/.',
  );
});
