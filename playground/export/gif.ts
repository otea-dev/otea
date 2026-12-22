// A GIF encoder, small and enough for a diagram: one palette taken from the drawing's own colours,
// each frame only the rectangle that changed (what did not is transparent), identical frames joined,
// looping for ever.

export type Palette = { colors: Uint32Array; index: (color: number) => number };

const distance = (a: number, b: number): number => {
  const r = (a & 255) - (b & 255);
  const g = ((a >>> 8) & 255) - ((b >>> 8) & 255);
  const bl = ((a >>> 16) & 255) - ((b >>> 16) & 255);
  return 2 * r * r + 4 * g * g + 3 * bl * bl;
};

// Colours as a canvas gives them (RGBA bytes read as one little-endian number), from the frames
// sampled: the ones named first, then the most used that are not close to one already in.
export function paletteOf(
  samples: readonly Uint32Array[],
  named: readonly number[] = [],
  most = 255,
): Palette {
  const count = new Map<number, number>();
  for (const pixels of samples)
    for (let i = 0; i < pixels.length; i++) {
      const c = (pixels[i] as number) & 0xffffff;
      count.set(c, (count.get(c) ?? 0) + 1);
    }
  const chosen: number[] = [];
  const add = (c: number, apart: number) => {
    if (chosen.length >= most) return;
    if (chosen.every((x) => distance(x, c) > apart)) chosen.push(c);
  };
  for (const c of named) add(c & 0xffffff, 0);
  const used = [...count].sort((a, b) => b[1] - a[1]);
  // The wide colours first, then the soft edges of letters and lines, ever closer together.
  for (const apart of [400, 120, 40, 12, 0]) {
    for (const [c, n] of used) {
      if (chosen.length >= most) break;
      if (n > 1) add(c, apart);
    }
  }
  if (!chosen.length) chosen.push(0);
  const colors = Uint32Array.from(chosen);
  const known = new Map<number, number>();
  const index = (color: number): number => {
    const c = color & 0xffffff;
    let i = known.get(c);
    if (i !== undefined) return i;
    let best = Number.POSITIVE_INFINITY;
    i = 0;
    for (let k = 0; k < colors.length; k++) {
      const d = distance(colors[k] as number, c);
      if (d < best) {
        best = d;
        i = k;
      }
    }
    known.set(c, i);
    return i;
  };
  return { colors, index };
}

class Bytes {
  private parts: Uint8Array[] = [];
  private block = new Uint8Array(65536);
  private at = 0;
  length = 0;
  byte(b: number): void {
    if (this.at === this.block.length) this.flush();
    this.block[this.at++] = b;
    this.length++;
  }
  short(v: number): void {
    this.byte(v & 255);
    this.byte((v >>> 8) & 255);
  }
  ascii(s: string): void {
    for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i));
  }
  private flush(): void {
    this.parts.push(this.block.subarray(0, this.at));
    this.block = new Uint8Array(65536);
    this.at = 0;
  }
  done(): Uint8Array<ArrayBuffer> {
    this.flush();
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

function lzw(out: Bytes, pixels: Uint8Array): void {
  const minSize = 8;
  const clear = 1 << minSize;
  const end = clear + 1;
  out.byte(minSize);
  const block = new Uint8Array(255);
  let filled = 0;
  let bits = 0;
  let held = 0;
  let size = minSize + 1;
  const flush = () => {
    if (!filled) return;
    out.byte(filled);
    for (let i = 0; i < filled; i++) out.byte(block[i] as number);
    filled = 0;
  };
  const code = (c: number) => {
    held |= c << bits;
    bits += size;
    while (bits >= 8) {
      block[filled++] = held & 255;
      held >>>= 8;
      bits -= 8;
      if (filled === 255) flush();
    }
  };
  let table = new Map<number, number>();
  let next = end + 1;
  code(clear);
  let prefix = pixels[0] as number;
  for (let i = 1; i < pixels.length; i++) {
    const k = pixels[i] as number;
    const key = (prefix << 8) | k;
    const found = table.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    code(prefix);
    table.set(key, next++);
    if (next > 1 << size && size < 12) size++;
    if (next >= 4096) {
      code(clear);
      table = new Map();
      next = end + 1;
      size = minSize + 1;
    }
    prefix = k;
  }
  code(prefix);
  code(end);
  if (bits > 0) block[filled++] = held & 255;
  flush();
  out.byte(0);
}

const TRANSPARENT = 255;

export type GifWriter = {
  // A frame of the whole picture, shown for `ms`.
  add: (pixels: Uint32Array, ms: number) => void;
  // The last one stays this much longer.
  hold: (ms: number) => void;
  done: () => Uint8Array<ArrayBuffer>;
  size: () => number;
};

export function gifWriter(width: number, height: number, palette: Palette): GifWriter {
  const out = new Bytes();
  out.ascii('GIF89a');
  out.short(width);
  out.short(height);
  out.byte(0xf7);
  out.byte(0);
  out.byte(0);
  for (let i = 0; i < 256; i++) {
    const c = i < palette.colors.length ? (palette.colors[i] as number) : 0;
    out.byte(c & 255);
    out.byte((c >>> 8) & 255);
    out.byte((c >>> 16) & 255);
  }
  out.byte(0x21);
  out.byte(0xff);
  out.byte(11);
  out.ascii('NETSCAPE2.0');
  out.byte(3);
  out.byte(1);
  out.short(0);
  out.byte(0);

  let shown: Uint8Array | undefined;
  // The frame waiting to be written: more time is added to it while nothing changes.
  let held:
    | { x: number; y: number; w: number; h: number; pixels: Uint8Array; ms: number }
    | undefined;
  let spent = 0;
  let owed = 0;
  const write = () => {
    if (!held) return;
    spent += held.ms;
    // Delays are hundredths of a second: what rounding drops is carried on.
    const delay = Math.max(2, Math.round((spent - owed * 10) / 10));
    owed += delay;
    out.byte(0x21);
    out.byte(0xf9);
    out.byte(4);
    // Kept on the screen for the next one to draw over, with a transparent colour.
    out.byte(0b00000101);
    out.short(delay);
    out.byte(TRANSPARENT);
    out.byte(0);
    out.byte(0x2c);
    out.short(held.x);
    out.short(held.y);
    out.short(held.w);
    out.short(held.h);
    out.byte(0);
    lzw(out, held.pixels);
    held = undefined;
  };
  const indexed = new Uint8Array(width * height);
  let last: Uint32Array | undefined;
  const add = (pixels: Uint32Array, ms: number) => {
    let x0 = width;
    let y0 = height;
    let x1 = -1;
    let y1 = -1;
    const before = shown;
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++, i++) {
        if (last && last[i] === pixels[i]) continue;
        const index = palette.index(pixels[i] as number);
        if (before && before[i] === index) continue;
        indexed[i] = index;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    last = pixels.slice();
    if (x1 < 0) {
      if (held) held.ms += ms;
      return;
    }
    write();
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const frame = new Uint8Array(w * h);
    shown ??= new Uint8Array(width * height);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y + y0) * width + x + x0;
        const same = before && before[i] === indexed[i];
        frame[y * w + x] = same ? TRANSPARENT : (indexed[i] as number);
      }
    for (let y = y0; y <= y1; y++)
      shown.set(indexed.subarray(y * width + x0, y * width + x1 + 1), y * width + x0);
    held = { x: x0, y: y0, w, h, pixels: frame, ms };
  };
  return {
    add,
    hold: (ms) => {
      if (held) held.ms += ms;
    },
    done: () => {
      write();
      out.byte(0x3b);
      return out.done();
    },
    size: () => out.length + (held ? held.pixels.length / 12 : 0),
  };
}
