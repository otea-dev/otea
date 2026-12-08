// The footer signature: the one thing its stylesheet cannot know, when to write. Hover and keyboard focus write it with
// CSS alone (components/Signature.astro). This adds:
//   - data-signing: the one-time draw, held for a moment and then given back to the type. It is told by the close of the
//     page (scripts/spine/close.ts says `close:sign` once the line about Otea's name has resolved); when the close was not
//     played (a jump to the foot, a reload there) or has finished before it, the first time the signature is 80% in view;
//   - data-instant: reduced motion, no hand at all (only the type), followed live.
// The choreography is the owner's, from dotai (site/src/scripts/landing/signature.js).
const IN_VIEW = 0.8;
const HOLD_MS = 2600;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

const sig = document.querySelector<HTMLElement>('[data-sig]');
if (sig) {
  const close = document.querySelector<HTMLElement>('[data-close]');
  let io: IntersectionObserver | undefined;
  let done = false;
  const stop = () => {
    io?.disconnect();
    io = undefined;
  };
  const write = () => {
    if (done || reduce.matches) return;
    done = true;
    stop();
    sig.setAttribute('data-signing', '');
    setTimeout(() => sig.removeAttribute('data-signing'), HOLD_MS);
  };
  const whenSeen = () => {
    if (done || io || reduce.matches || typeof IntersectionObserver === 'undefined') return;
    io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) write();
      },
      { threshold: IN_VIEW },
    );
    io.observe(sig);
  };
  sig.toggleAttribute('data-instant', reduce.matches);
  reduce.addEventListener('change', (e) => {
    sig.toggleAttribute('data-instant', e.matches);
    if (e.matches) stop();
  });
  addEventListener('close:sign', (e) => {
    if ((e as CustomEvent<{ instant?: boolean }>).detail?.instant) whenSeen();
    else write();
  });
  // the close was not played (or the page has none)
  if (!close || close.dataset.state === 'done') whenSeen();
}
