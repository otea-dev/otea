// The person's typing in a scene, as the intro types: a breath at a space, longer at a stop. The person types
// slower than an agent. The box is the app's own (a textarea the scene fills), made read-only while it types so
// the visitor's keys do not mix with the film's.
import type { SceneRun } from './engine.ts';

const gap = (ch: string) => {
  let d = 18 + Math.random() * 16;
  if (ch === ' ') d += 8;
  else if (/[,;:]/.test(ch)) d += 70;
  else if (/[.?!]/.test(ch)) d += 150;
  return d;
};

// Types `text` into `box` letter by letter, on the scene's clock. `after` runs at each step (the box grows, the
// button that sends wakes). `pace` is how many times faster than the person's own typing it goes (a long message
// would keep the thread empty for seconds).
// `from` is how many letters the box already holds (a scene that opens on a message begun).
export async function typeInto(
  run: SceneRun,
  box: HTMLTextAreaElement,
  text: string,
  after?: () => void,
  pace = 1,
  from = 0,
) {
  box.readOnly = true;
  box.focus({ preventScroll: true });
  for (let i = from + 1; i <= text.length; i++) {
    box.value = text.slice(0, i);
    after?.();
    await run.wait(gap(text[i - 1] ?? '') / pace);
  }
}
