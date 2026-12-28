// @vitest-environment happy-dom
// Sharing a tab: the browser lets the person pick something else, which is never drawn. The sharing
// itself is a stand-in: nothing here ever asks a real browser for the screen.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shareScreen } from './capture.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function share(displaySurface: string | undefined) {
  const stop = vi.fn();
  const track = { stop, getSettings: () => ({ displaySurface }) };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const asked = vi.fn(async () => stream);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia: asked },
  });
  const played = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  return { asked, stop, played };
}

describe('shareScreen', () => {
  it.each(['monitor', 'window', undefined])(
    'refuses a %s, stops sharing at once and draws nothing',
    async (surface) => {
      const { asked, stop, played } = share(surface);

      await expect(shareScreen()).rejects.toMatchObject({ name: 'NotTheTab' });
      expect(stop).toHaveBeenCalled();
      expect(played).not.toHaveBeenCalled();
      expect(asked).toHaveBeenCalledWith(
        expect.objectContaining({ monitorTypeSurfaces: 'exclude' }),
      );
    },
  );
});
