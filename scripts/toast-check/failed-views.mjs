// What a browser check must never pass over: a view that threw is contained in its own place, and
// React says it only to console.error, so no step fails for it. The page itself says when a failed
// state shows, at any step: a view's boundary (data-view-failed), the page's (data-page-failed), a
// file that cannot be shown on the desk or on a phone's card.

export const FAILED_VIEW = [
  '[data-view-failed]',
  '[data-page-failed]',
  '.rv-cant[data-kind="failed"]',
  '.rvp-unshown[data-why="failed"]',
  '.rvp-unshown[data-why="stale"]',
].join(', ');

export const MARK = '[otea-check] failed view';

// Runs in the page, so it takes all it needs as its argument.
export function reportFailedViews([selector, mark]) {
  const told = new WeakSet();
  const look = () => {
    for (const node of document.querySelectorAll(selector)) {
      if (told.has(node)) continue;
      told.add(node);
      console.warn(`${mark}: ${(node.textContent ?? '').replace(/\s+/g, ' ').trim()}`);
    }
  };
  new MutationObserver(look).observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
  });
  look();
}

// Every failed view the page shows from here on, and every error it threw, goes into `errors`.
export async function watchFailedViews(page, errors) {
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.text().startsWith(MARK)) errors.push(message.text());
  });
  await page.addInitScript(reportFailedViews, [FAILED_VIEW, MARK]);
}
