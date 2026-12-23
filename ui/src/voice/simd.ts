// Whether this processor can run the models: their runtime is built on WebAssembly's vector
// instructions, which old processors lack. The smallest program that uses one says so. Read by the
// page and by the computer that transcribes (voice-computer.ts).
const PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

// Read off the global: the computer's build has no types of a browser's.
const runtime = globalThis as { WebAssembly?: { validate(bytes: Uint8Array): boolean } };

export const hasSimd = (): boolean => runtime.WebAssembly?.validate(PROBE) === true;
