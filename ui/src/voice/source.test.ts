import { afterEach, expect, it, vi } from 'vitest';
import { deviceSource } from './source.ts';

afterEach(() => vi.restoreAllMocks());

// The model's runtime needs the processor's vector instructions: without them nothing is worth
// downloading.
it('says a device that cannot run the models before it is asked to download one', async () => {
  vi.spyOn(WebAssembly, 'validate').mockReturnValue(false);
  await expect(deviceSource().held('parakeet')).rejects.toMatchObject({ code: 'cpu' });
});
