import { type ComponentType, type LazyExoticComponent, lazy } from 'react';

// `React.lazy` keeps a load that failed: drawn again, it throws the same error without asking for
// the file. A view asked for here is made anew once its failure has been shown (`loadAgain`), so
// the next time it is drawn (Retry, or the card come to again) its code is asked for again.

const failed = new Set<() => void>();

export function loadAgain(): void {
  for (const anew of failed) anew();
  failed.clear();
}

// Returns the view to draw now: the same one until its load has failed.
// biome-ignore lint/suspicious/noExplicitAny: what React.lazy itself takes
export function lazyAgain<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
): () => LazyExoticComponent<T> {
  const make = () =>
    lazy(() =>
      load().catch((error: unknown) => {
        failed.add(anew);
        throw error;
      }),
    );
  let view = make();
  const anew = () => {
    view = make();
  };
  return () => view;
}
