import { defineConfig, mergeConfig } from 'vite';
import base from '../../ui/vite.config.ts';

// The harness page of the toast check (run.mjs): the desk's own plugins and CSS pipeline, served
// from this folder, which reaches the app's sources outside its root.
export default defineConfig(
  mergeConfig(base, { root: import.meta.dirname, server: { fs: { strict: false } } }),
);
