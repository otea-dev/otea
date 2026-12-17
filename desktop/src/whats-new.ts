// The one reading of «what is new» lives in src/core/whats-new.ts (the npm package's desk reads the
// same text with the same limits); this is its place for the app, and for the release script, which
// runs this file with node.
export * from '../../src/core/whats-new.ts';
