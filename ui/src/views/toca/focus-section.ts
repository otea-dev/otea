// A link to Atasco (`#/atasco`, a push notice, an old bookmark) lands on Te toca with its Atasco
// section in view: the section has no page of its own. The route says where to look once Te toca
// has drawn; the view takes the request and scrolls there.

let asked: string | null = null;

// Remembers which section of Te toca (its block key, `sec:atasco`) to bring into view.
export function askForSection(key: string): void {
  asked = key;
}

// The request, once: the first view that asks for it gets it.
export function takeSectionRequest(): string | null {
  const key = asked;
  asked = null;
  return key;
}
