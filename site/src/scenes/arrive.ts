// A view of the app coming in, as its view host does it (ui/src/app/ViewHost.tsx, `enter`): the head rises into place in
// focus, its tools fade in after it, and, a little after those, the box of Talk resolves. Used when the page's stage
// comes into the screen and the thread, which has been waiting hidden, draws in. Reduced motion is the host's own: a
// short crossfade in place.
import { C } from '../../../ui/src/motion/curves.ts';
import { reduced } from '../../../ui/src/motion/reduced.ts';

export function arrive(root: ParentNode) {
  if (reduced()) {
    root
      .querySelector('.hb')
      ?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift });
    return;
  }
  for (const head of root.querySelectorAll<HTMLElement>('[data-enter="head"]')) {
    head.animate(
      [
        { opacity: 0, transform: 'translateY(6px)', filter: 'blur(1px)' },
        { opacity: 1, transform: 'none', filter: 'blur(0px)' },
      ],
      { duration: 420, delay: 60, easing: C.glide, fill: 'backwards' },
    );
  }
  for (const el of root.querySelectorAll<HTMLElement>('[data-enter="fade"]')) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 360,
      delay: 140,
      easing: C.drift,
      fill: 'backwards',
    });
  }
  // the rows of the list resolve after the lanes: here the box, and the empty thread's line
  const rows = root.querySelectorAll<HTMLElement>('.hb-composer, .hb-pane');
  rows.forEach((el, i) => {
    el.animate(
      [
        { opacity: 0, transform: 'translateY(6px)', filter: 'blur(1px)' },
        { opacity: 1, transform: 'none', filter: 'blur(0px)' },
      ],
      { duration: 440, delay: 200 + i * 90, easing: C.glide, fill: 'backwards' },
    );
  });
}
