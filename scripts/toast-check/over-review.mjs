// A toast raised while a review is open is seen: it stands over the review, covers none of its bar
// or dock buttons, and Tab goes to it and back while the review holds the focus.
import assert from 'node:assert/strict';

const BUTTONS = '.rv-top button, .rvp-top button, .rvp-dock button';

export async function toastOverReview(page, what) {
  await page.locator('.toast .tcap').waitFor();
  // Born: the capsule is at its rest.
  await page.waitForTimeout(1000);
  const at = await page.evaluate((buttons) => {
    const r = document.querySelector('.toast .tcap').getBoundingClientRect();
    const hit = [0.1, 0.5, 0.9].map((x) =>
      document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2),
    );
    return {
      review: !!document.querySelector('.rv'),
      onTop: hit.every((node) => node?.closest('.toast')),
      covers: [...document.querySelectorAll(buttons)]
        .filter((b) => {
          const q = b.getBoundingClientRect();
          return (
            q.width > 0 &&
            q.left < r.right &&
            q.right > r.left &&
            q.top < r.bottom &&
            q.bottom > r.top
          );
        })
        .map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()),
    };
  }, BUTTONS);
  assert.ok(at.review, `${what}: the review is not open`);
  assert.ok(at.onTop, `${what}: the toast is behind the review`);
  assert.deepEqual(at.covers, [], `${what}: the toast covers buttons of the review`);
  const tabTo = async (inside) => {
    for (let i = 0; i < 120; i++) {
      if (await page.evaluate((sel) => !!document.activeElement?.closest(sel), inside)) return true;
      await page.keyboard.press('Tab');
    }
    return false;
  };
  assert.ok(await tabTo('.toast'), `${what}: Tab never reaches the toast`);
  assert.ok(await tabTo('.rv'), `${what}: Tab never comes back to the review`);
}
