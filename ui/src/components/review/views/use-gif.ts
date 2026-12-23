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

const LOADING: GifState = { state: 'loading' };

// What the GIFs of one view hold of their shared limit, by who holds it.
export type GifShare = Map<string, number>;

export function useGif(
  file: Evidence | undefined,
  // None while it is not wanted (not a GIF, or the tab is hidden): its frames are closed.
  url: string | undefined,
  // How many frames the server made of it (all of them, or it is of no use here).
  served: number | undefined,
  phone: boolean,
  share: GifShare,
  who: string,
): GifState {
  const [made, setMade] = useState<{ of: string; state: GifState }>({ of: '', state: LOADING });
  const id = file?.id;
  const size = file?.size ?? 0;
  // What a state was made of. The frames of anything else are being closed by the effect below,
  // in the same commit that would draw them: they are never handed out.
  const of = `${url} ${id} ${size} ${served} ${phone} ${who}`;
  useEffect(() => {
    const setState = (state: GifState) => setMade({ of, state });
    if (!url || id === undefined) {
      setState(LOADING);
      return;
    }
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
      const track = gifTrack(timing.delays);
      const Decode = decoderClass();
      // The server's frames are loaded one at a time: nothing is held for them.
      if (!Decode && served === count) {
        const urlOf = (frame: number) => apiUrl(`/api/evidence/${id}/preview?frame=${frame + 1}`);
        return { state: 'ready', track, source: { kind: 'server', urlOf } };
      }
      if (!live) return LOADING;
      const gif = {
        width: timing.width,
        height: timing.height,
        frames: count,
        size: data.byteLength,
      };
      const held = [...share].reduce((sum, [other, takes]) => sum + (other === who ? 0 : takes), 0);
      const takes = gifMemory(timing.width, timing.height, count);
      const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));
      if (gifPlan(gif, phone) === 'too-big') {
        return { state: 'as-is', why: mv('gif.tooBig', { mb: mb(takes) }) };
      }
      if (gifPlan(gif, phone, held) === 'too-big') {
        return { state: 'as-is', why: mv('gif.tooBigPair', { mb: mb(held + takes) }) };
      }
      if (Decode) {
        // Taken at once, with no wait between the look and the take.
        share.set(who, takes);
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
      return { state: 'as-is', why: mv('gif.noDecoder') };
    };
    setState(LOADING);
    read().then(
      (next) => (live ? setState(next) : drop()),
      () => live && setState({ state: 'as-is', why: mv('gif.failed') }),
    );
    return () => {
      live = false;
      share.delete(who);
      drop();
    };
  }, [url, id, size, served, phone, share, who, of]);
  return made.of === of ? made.state : LOADING;
}
