import { type RefObject, useLayoutEffect } from 'react';

// The two pills of the desk's bar are as wide as each other, as wide as the one that asks more, so
// their inner edges stand the same distance from the mark. What each asks is measured with the pill
// let loose (`data-measure`, shell.css) and handed back as `--pill-w`; the style sheet keeps the
// floor, the cap of its side and the transition. Measured again when a pill's words change and when
// a font arrives. The phone's bar is not touched.
export function useEvenPills(bar: RefObject<HTMLElement | null>, phone: boolean) {
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || phone) return;
    let asked = 0;
    const measure = () => {
      const pills = [...el.querySelectorAll<HTMLElement>('.tb-start > .pill, .tb-end > .apill')];
      let widest = 0;
      for (const pill of pills) {
        pill.setAttribute('data-measure', '');
        widest = Math.max(widest, Math.ceil(pill.getBoundingClientRect().width));
        pill.removeAttribute('data-measure');
        // The loose width is dropped here, with no transition from it.
        void pill.offsetWidth;
      }
      if (!widest || widest === asked) return;
      asked = widest;
      el.style.setProperty('--pill-w', `${widest}px`);
      el.setAttribute('data-even', '');
    };
    measure();
    const seen =
      typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(measure);
    // A pill that arrives, its words, and the weight a quiet one is written in.
    seen?.observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
      attributeFilter: ['data-quiet', 'data-stale'],
    });
    document.fonts?.addEventListener('loadingdone', measure);
    // A measure taken before the fonts were there is taken again once they are.
    const again = () => {
      asked = 0;
      measure();
    };
    void document.fonts?.ready.then(again);
    return () => {
      seen?.disconnect();
      document.fonts?.removeEventListener('loadingdone', measure);
      el.removeAttribute('data-even');
      el.style.removeProperty('--pill-w');
    };
  }, [bar, phone]);
}
