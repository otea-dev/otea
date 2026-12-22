import { useEffect, useState } from 'react';
import { apiUrl } from '../../../base.ts';
import type { Evidence } from '../../../types.ts';
import { mv } from '../words-media.ts';
import {
  GIF_FILE_LIMIT,
  gifMemory,
  gifPlan,
  gifTiming,
  gifTrack,
  type Track,
} from './video-math.ts';

// A GIF taken apart into its frames, timed by its own delays, within the memory limit. The frames come
// from the browser's decoder, else from the ones the server made of it at attach; where neither serves,
// or it is too big, the GIF plays as it is and `why` says so.

export type GifState =
  | { state: 'loading' }
  | { state: 'as-is'; why: string }
  | { state: 'ready'; track: Track; source: GifSource };

export type GifSource =
  { kind: 'bitmaps'; frames: ImageBitmap[] } | { kind: 'server'; urlOf: (frame: number) => string };

type Decoder = {
  tracks: { ready: Promise<void> };
  decode(o: { frameIndex: number }): Promise<{ image: ImageBitmapSource & { close(): void } }>;
  close(): void;
};
type DecoderClass = new (init: { data: ArrayBuffer; type: string }) => Decoder;

const decoderClass = () => (window as unknown as { ImageDecoder?: DecoderClass }).ImageDecoder;

export function useGif(
  file: Evidence | undefined,
  url: string | undefined,
  // How many frames the server made of it (all of them, or it is of no use here).
  served: number | undefined,
  phone: boolean,
): GifState {
  const [state, setState] = useState<GifState>({ state: 'loading' });
  const id = file?.id;
  const size = file?.size ?? 0;
  useEffect(() => {
    if (!url || id === undefined) return;
    let live = true;
    let frames: ImageBitmap[] = [];
    const drop = () => {
      for (const frame of frames) frame.close();
      frames = [];
    };
    const read = async (): Promise<GifState> => {
      if (size > GIF_FILE_LIMIT) return { state: 'as-is', why: mv('gif.tooBigFile') };
      const response = await fetch(url);
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.arrayBuffer();
      const timing = gifTiming(new Uint8Array(data));
      if (!timing) return { state: 'as-is', why: mv('gif.failed') };
      const count = timing.delays.length;
      const plan = gifPlan(
        { width: timing.width, height: timing.height, frames: count, size: data.byteLength },
        phone,
      );
      if (plan === 'too-big') {
        const mb = Math.round(gifMemory(timing.width, timing.height, count) / (1024 * 1024));
        return { state: 'as-is', why: mv('gif.tooBig', { mb }) };
      }
      const track = gifTrack(timing.delays);
      const Decode = decoderClass();
      if (Decode) {
        const decoder = new Decode({ data, type: 'image/gif' });
        await decoder.tracks.ready;
        for (let i = 0; i < count && live; i++) {
          const { image } = await decoder.decode({ frameIndex: i });
          frames.push(await createImageBitmap(image));
          image.close();
        }
        decoder.close();
        return { state: 'ready', track, source: { kind: 'bitmaps', frames } };
      }
      if (served === count) {
        const urlOf = (frame: number) => apiUrl(`/api/evidence/${id}/preview?frame=${frame + 1}`);
        return { state: 'ready', track, source: { kind: 'server', urlOf } };
      }
      return { state: 'as-is', why: mv('gif.noDecoder') };
    };
    setState({ state: 'loading' });
    read().then(
      (next) => (live ? setState(next) : drop()),
      () => live && setState({ state: 'as-is', why: mv('gif.failed') }),
    );
    return () => {
      live = false;
      drop();
    };
  }, [url, id, size, served, phone]);
  return state;
}
