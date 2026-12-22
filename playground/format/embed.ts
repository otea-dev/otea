// The diagram carried inside a picture: a text chunk of a PNG, the metadata of an SVG. Read back
// from files that may be anything: lengths are checked before they are used, nothing is inflated and
// the SVG is never parsed as a document.

import { IMAGE_BYTES, LIMITS } from './diagram.ts';

const KEYWORD = 'otea-diagram';
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC[(c ^ b) & 255] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export const isPng = (bytes: Uint8Array): boolean => PNG.every((b, i) => bytes[i] === b);

// An iTXt chunk (UTF-8, not compressed) right after the header chunk.
export function embedInPng(png: Uint8Array, text: string): Uint8Array<ArrayBuffer> {
  if (!isPng(png)) throw new Error('not a PNG');
  const enc = new TextEncoder();
  const head = enc.encode(`${KEYWORD}\0\0\0\0\0`);
  const words = enc.encode(text);
  const data = new Uint8Array(head.length + words.length);
  data.set(head);
  data.set(words, head.length);
  const chunk = new Uint8Array(data.length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(enc.encode('iTXt'), 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  // 8 bytes of signature and the 25 of IHDR.
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, 33));
  out.set(chunk, 33);
  out.set(png.subarray(33), 33 + chunk.length);
  return out;
}

export function textOfPng(png: Uint8Array): string | undefined {
  if (!isPng(png) || png.length > IMAGE_BYTES) return undefined;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const latin = new TextDecoder('latin1');
  for (let at = 8; at + 12 <= png.length; ) {
    const length = view.getUint32(at);
    if (length > png.length - at - 12) return undefined;
    if (latin.decode(png.subarray(at + 4, at + 8)) === 'iTXt') {
      const data = png.subarray(at + 8, at + 8 + length);
      const zero = data.indexOf(0);
      if (zero > 0 && latin.decode(data.subarray(0, zero)) === KEYWORD && data[zero + 1] === 0) {
        // keyword, flag, method, language, translated keyword.
        const language = data.indexOf(0, zero + 3);
        const translated = data.indexOf(0, language + 1);
        if (language < 0 || translated < 0) return undefined;
        const words = data.subarray(translated + 1);
        return words.length <= LIMITS.bytes ? new TextDecoder().decode(words) : undefined;
      }
    }
    at += length + 12;
  }
  return undefined;
}

const toBase64 = (text: string): string => {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
};

export const svgMetadata = (text: string): string =>
  `<metadata><otea:diagram xmlns:otea="https://otea.dev/ns/diagram">${toBase64(text)}</otea:diagram></metadata>`;

export function textOfSvg(svg: string): string | undefined {
  if (svg.length > IMAGE_BYTES) return undefined;
  const open = svg.indexOf('<otea:diagram');
  if (open < 0) return undefined;
  const from = svg.indexOf('>', open) + 1;
  const to = svg.indexOf('</otea:diagram>', from);
  if (from <= 0 || to < 0 || to - from > LIMITS.bytes * 2) return undefined;
  try {
    const bin = atob(svg.slice(from, to).replace(/\s+/g, ''));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}
