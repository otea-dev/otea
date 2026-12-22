// Whether this page can dictate at all: a browser gives the microphone only to a secure page (so
// not over plain HTTP), and the model needs a worker and the browser's cache.
export function voiceSupported(): boolean {
  return (
    globalThis.isSecureContext === true &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof AudioWorkletNode !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof caches !== 'undefined'
  );
}
