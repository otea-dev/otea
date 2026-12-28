// The desktop app's picture of its own window (desktop/src/preload.ts). A browser and a phone have
// no bridge: there the person adds a picture of their own.

type Bridge = { window(): Promise<Uint8Array | null> };

const bridge = () => (window as Window & { oteaDesktopCapture?: Bridge }).oteaDesktopCapture;

export const canCapture = (): boolean => bridge() !== undefined;

// A browser that can ask which tab to share. The desktop app has its own picture of its window.
export const canShare = (): boolean =>
  !canCapture() && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

const frames = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

// The person picked the screen or another window.
const notTheTab = () => Object.assign(new Error('not a tab'), { name: 'NotTheTab' });

// One frame of the tab the person picks, with Otea's own window out of the page meanwhile, and the
// sharing stopped at once. Null when they cancel; thrown when it could not be taken, and before
// anything is drawn when what they picked is not a browser tab (or the browser does not say).
export async function shareScreen(): Promise<Blob | null> {
  const page = document.documentElement;
  let stream: MediaStream | undefined;
  page.setAttribute('data-report-shot', '');
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
      // Chromium only, ignored elsewhere: this tab is offered first.
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      monitorTypeSurfaces: 'exclude',
    } as DisplayMediaStreamOptions);
    if (stream.getVideoTracks()[0]?.getSettings().displaySurface !== 'browser') throw notTheTab();
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    // A frame or two more, so the first one that shows Otea's window is not taken.
    await frames();
    await new Promise((done) => setTimeout(done, 300));
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (!blob || !canvas.width) throw new Error('no frame');
    return blob;
  } catch (error) {
    if ((error as { name?: string }).name === 'NotAllowedError') return null;
    throw error;
  } finally {
    for (const track of stream?.getTracks() ?? []) track.stop();
    page.removeAttribute('data-report-shot');
  }
}

// Null when there is nothing to capture, or no desktop app.
export async function captureWindow(): Promise<Blob | null> {
  const bytes = await bridge()
    ?.window()
    .catch(() => null);
  return bytes ? new Blob([new Uint8Array(bytes)], { type: 'image/png' }) : null;
}
