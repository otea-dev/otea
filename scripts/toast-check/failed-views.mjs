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
  const tell = (node) => {
    if (told.has(node)) return;
    // What a phone's card hides while it says it is offline is no failure: the file did not arrive.
    const hidden = node.closest('.rvp-content[hidden]');
    if (hidden?.parentElement?.querySelector('.rvp-unshown[data-why="offline"]')) return;
    told.add(node);
    console.warn(`${mark}: ${(node.textContent ?? '').replace(/\s+/g, ' ').trim()}`);
  };
  const look = () => {
    for (const node of document.querySelectorAll(selector)) {
      // In a card's content: judged once the card has had the time to say why it hides it.
      if (node.closest('.rvp-content')) setTimeout(tell, 200, node);
      else tell(node);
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
