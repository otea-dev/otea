// cut.ts reads the process table with the CLI's own reading (../../src/cli/owner.ts), which also
// imports the agents' presence for a watch the app never uses. Saying that import does nothing by
// itself leaves it, and the database behind it, out of the bundle; used, it would be taken in.
// build.mjs and the test of what the app bundles (src/bundled-paths.test.ts) build with it.
import { join } from 'node:path';

export const unusedPresence = {
  name: 'unused-presence',
  setup: (b) =>
    b.onResolve({ filter: /\/app\/presence\.ts$/ }, (args) => ({
      path: join(args.resolveDir, args.path),
      sideEffects: false,
    })),
};
