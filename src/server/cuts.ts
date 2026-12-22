// The live streams that stay open only while who opened them is still signed in: a browser's
// session is closed from another tab or from the terminal, or runs out, with the stream still up.
export type Cuts = {
  // Returns how to take it off again, once the stream ended by itself.
  add(keeps: () => boolean, end: () => void): () => void;
  // Ends every stream whose opener is signed in no longer.
  run(): void;
};

export function streamCuts(): Cuts {
  const open = new Set<{ keeps: () => boolean; end: () => void }>();
  return {
    add(keeps, end) {
      const one = { keeps, end };
      open.add(one);
      return () => {
        open.delete(one);
      };
    },
    run() {
      for (const one of open) {
        if (one.keeps()) continue;
        open.delete(one);
        one.end();
      }
    },
  };
}
