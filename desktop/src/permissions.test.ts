import { describe, expect, it } from 'vitest';
import { permissionCheck, permissionRequest } from './permissions.ts';

const desk = 'http://127.0.0.1:4400/p/alpha/';

describe('the microphone in the desktop app', () => {
  it('is given to the desk page, for audio only', () => {
    expect(permissionRequest('media', { requestingUrl: desk, mediaTypes: ['audio'] }, desk)).toBe(
      true,
    );
    expect(permissionCheck('media', 'http://127.0.0.1:4400', { mediaType: 'audio' }, desk)).toBe(
      true,
    );
  });

  it.each([
    ['another origin', 'http://127.0.0.1:5180/', ['audio']],
    ['a file page', 'file:///C:/otea/picker.html', ['audio']],
    ['the camera', desk, ['video']],
    ['the camera with it', desk, ['audio', 'video']],
    ['no kind said', desk, []],
  ] as const)('is refused to %s', (_name, requestingUrl, mediaTypes) => {
    expect(permissionRequest('media', { requestingUrl, mediaTypes: [...mediaTypes] }, desk)).toBe(
      false,
    );
  });

  it('is refused before any project is open', () => {
    expect(
      permissionRequest('media', { requestingUrl: desk, mediaTypes: ['audio'] }, undefined),
    ).toBe(false);
    expect(permissionCheck('media', 'http://127.0.0.1:4400', { mediaType: 'video' }, desk)).toBe(
      false,
    );
  });

  it('changes nothing for what is not the microphone or the camera', () => {
    expect(permissionRequest('clipboard-sanitized-write', { requestingUrl: desk }, desk)).toBe(
      true,
    );
    expect(permissionCheck('notifications', 'http://127.0.0.1:4400', {}, desk)).toBe(true);
  });
});
