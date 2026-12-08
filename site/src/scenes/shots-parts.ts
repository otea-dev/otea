// Small parts of the app's Talk that a captured screen needs to play: its box that grows with what is written
// (ui/src/views/hablar/Composer.tsx), and the branch's `data-fresh` that makes an item draw its own elbow with
// ink when it arrives (ui/src/styles/hablar.css).

// The box grows with what is written, up to its tallest (the style sheet's), then scrolls: the app's own rule.
const MAX_HEIGHT = 168;
export function fitBox(el: HTMLTextAreaElement) {
  const tallest = Number.parseFloat(getComputedStyle(el).maxHeight) || MAX_HEIGHT;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, tallest)}px`;
  el.style.overflowY = el.scrollHeight > tallest ? 'auto' : 'hidden';
}

// A branch the screen shows for the first time draws in, one item after another, as the app draws what a
// request just produced. The mark stays on every later screen, so a re-render never takes the ink away.
export function markFresh(root: Element) {
  for (const li of root.querySelectorAll('.hb-branch > li')) li.setAttribute('data-fresh', '');
}
