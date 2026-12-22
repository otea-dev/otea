// What a page in the app's window may ask the computer for. Electron grants every request unless it
// is told otherwise; the microphone (and the camera) are told here: audio only, and only to the
// desk's own page. Everything else is answered as before.
export interface Asked {
  requestingUrl?: string | undefined;
  mediaTypes?: readonly string[] | undefined;
}

function sameOrigin(one: string | undefined, other: string | undefined): boolean {
  try {
    const a = new URL(one ?? '');
    const b = new URL(other ?? '');
    return (a.protocol === 'http:' || a.protocol === 'https:') && a.origin === b.origin;
  } catch {
    return false;
  }
}

export function permissionRequest(
  permission: string,
  asked: Asked,
  deskUrl: string | undefined,
): boolean {
  if (permission !== 'media') return true;
  const types = asked.mediaTypes ?? [];
  return (
    types.length > 0 &&
    types.every((type) => type === 'audio') &&
    sameOrigin(asked.requestingUrl, deskUrl)
  );
}

export function permissionCheck(
  permission: string,
  requestingOrigin: string,
  details: { mediaType?: string | undefined },
  deskUrl: string | undefined,
): boolean {
  if (permission !== 'media') return true;
  return details.mediaType === 'audio' && sameOrigin(requestingOrigin, deskUrl);
}
