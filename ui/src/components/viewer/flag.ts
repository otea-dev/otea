// The review viewer is a prototype, and it is for the harness only (scripts/toast-check): nothing a
// person gets turns it on. The harness's page sets `window.__OTEA_VIEWER__` before the app starts
// (`?viewer=1`); the product's own page never does, so the reader it ships is the one it had.
declare global {
  interface Window {
    __OTEA_VIEWER__?: boolean;
  }
}

export function viewerOn(): boolean {
  return typeof window !== 'undefined' && window.__OTEA_VIEWER__ === true;
}
