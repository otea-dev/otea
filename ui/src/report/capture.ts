// The desktop app's picture of its own window (desktop/src/preload.ts). A browser and a phone have
// no bridge: there the person adds a picture of their own.

type Bridge = { window(): Promise<Uint8Array | null> };

const bridge = () => (window as Window & { oteaDesktopCapture?: Bridge }).oteaDesktopCapture;

export const canCapture = (): boolean => bridge() !== undefined;

// Null when there is nothing to capture, or no desktop app.
export async function captureWindow(): Promise<Blob | null> {
  const bytes = await bridge()
    ?.window()
    .catch(() => null);
  return bytes ? new Blob([new Uint8Array(bytes)], { type: 'image/png' }) : null;
}
