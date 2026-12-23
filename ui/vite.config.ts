import { createRequire } from 'node:module';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { thirdPartyNotices } from './src/notices-build.ts';
import { serviceWorker } from './src/offline/sw-build.ts';
import { hoverOnly } from './src/styles/hover-only.ts';
import { phoneByHeight } from './src/styles/phone-media.ts';

// Dictation runs its models on the CPU: ONNX Runtime's plain WebAssembly build (12 MB), not the
// default one with WebGPU (25 MB), for our code and for parakeet.js alike. It loads its two files
// from the paths the dictation worker gives it.
const ORT_WASM = createRequire(import.meta.url)
  .resolve('onnxruntime-web/wasm')
  .replace(/ort\.wasm\.min\.js$/, 'ort.wasm.min.mjs');

export default defineConfig({
  resolve: { alias: [{ find: /^onnxruntime-web$/, replacement: ORT_WASM }] },
  // The installed app's service worker is built beside the app, into /sw.js; the third-party
  // notices go there too, after it, so it never keeps them.
  plugins: [react(), serviceWorker(), thirdPartyNotices()],
  // Hover styles only where a pointer hovers: never stuck under a finger.
  css: { postcss: { plugins: [hoverOnly(), phoneByHeight()] } },
  // A project's API is under its page's path (/p/<id>/api); the pairing calls are at /api.
  server: {
    proxy: {
      '^/p/[^/]+/api': 'http://127.0.0.1:4400',
      '/api': 'http://127.0.0.1:4400',
      '/auth': 'http://127.0.0.1:4400',
    },
  },
});
