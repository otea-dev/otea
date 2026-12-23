// Text while the person speaks, over a model that only takes a finished clip:
//
//  - Every STEP of audio (when the model is free) the last WINDOW of the current phrase is
//    transcribed again and shown as provisional text. Windows overlap, so each new one is merged
//    into the text so far (mergeWindow).
//  - A pause (an energy detector) or the end closes the phrase: the whole phrase is transcribed
//    once more and that text is firm. It replaces the phrase's provisional text.
//  - A phrase that runs on is cut at its quietest moment of the last seconds.
//  - `eager` (a model fast enough to spend a pass): a third of a second into a pause the phrase is
//    already asked for, the very audio its final pass would take. The words are shown as they come,
//    and are firm once the pause says the phrase ended, with no second pass.
//
// The model takes one clip at a time: finals go first, then those, then the newest provisional. A
// model that fails ends the session with its error; the firm text stays (firm()). The audio lives
// in this object's memory and goes with it, and only the phrase being spoken is held: what was
// already sent to the model is let go, however long the person speaks.

export const RATE = 16000;
const FRAME = 320; // 20 ms
const WINDOW = 5 * RATE;
const STEP = 1.2 * RATE;
const SILENCE = 0.6 * RATE;
const MAX_PHRASE = 20 * RATE;
const MIN_PROVISIONAL = 0.8 * RATE;
const PREROLL = 0.3 * RATE;
const TAIL = 0.2 * RATE;
// Eager: the quiet after which the phrase is asked for, and after which no provisional pass starts.
const EARLY = 0.3 * RATE;
const PAUSING = 0.06 * RATE;

export interface Part {
  text: string;
  firm: boolean;
}

export interface LiveDeps {
  transcribe(audio: Float32Array): Promise<string>;
  onText(parts: Part[]): void;
  onError?(error: unknown): void;
  eager?: boolean;
}

const norm = (word: string): string =>
  word
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]/gu, '');

export const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);

// The same word, or a one-letter difference in a word of four letters or more (cambio, cambios).
function same(x: string, y: string): boolean {
  if (x === y) return true;
  if (x.length < 4 || y.length < 4 || Math.abs(x.length - y.length) > 1) return false;
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  const rest = (s: string) => s.slice(i + 1);
  return rest(x) === rest(y) || rest(x) === y.slice(i) || x.slice(i) === rest(y);
}

// Joins a new window's words to the provisional words so far. The overlap is the run of the
// window (its first words may be cut in half, so up to three are skipped) that lines up with the
// tail of what is shown; the window's version of it wins. With no overlap found the window is
// appended: a repeated word is better than a lost one, and the firm text replaces it anyway.
export function mergeWindow(shown: string[], win: string[], windowIsAll: boolean): string[] {
  if (shown.length === 0 || windowIsAll) return win;
  if (win.length === 0) return shown;
  const a = shown.map(norm);
  const w = win.map(norm);
  let best: { p: number; s: number; hits: number; len: number } | null = null;
  for (let s = 0; s <= Math.min(3, win.length - 1); s++) {
    for (let p = Math.max(0, shown.length - 30); p < shown.length; p++) {
      const len = Math.min(shown.length - p, win.length - s);
      if (len < 2) continue;
      let hits = 0;
      for (let k = 0; k < len; k++) if (same(a[p + k] ?? '', w[s + k] ?? '')) hits++;
      const ok =
        len >= 3 ? hits >= Math.ceil(len * 0.75) : hits === len && p + len === shown.length;
      if (!ok) continue;
      if (!best || hits > best.hits || (hits === best.hits && len > best.len)) {
        best = { p, s, hits, len };
      }
    }
  }
  if (!best) return [...shown, ...win];
  const head = shown.slice(0, best.p);
  let tail = win.slice(best.s);
  // A window starts anywhere, often inside a word: when its first word does not agree with the
  // one it lines up with, keep the word already shown and take the window from the next.
  if (best.s === 0 && !same(a[best.p] ?? '', w[0] ?? '')) {
    head.push(shown[best.p] ?? '');
    tail = win.slice(1);
  }
  return [...head, ...tail];
}

interface Phrase {
  start: number;
  closed: boolean;
  lastSpeech: number;
  words: string[];
  firm: boolean;
  // Asked for during a pause: the audio up to `end`, and its words once they came.
  ahead: { end: number; job: Job; words?: string[] } | null;
}

interface Job {
  final: boolean;
  // The whole phrase, asked for before its end is sure.
  ahead: boolean;
  phrase: Phrase;
  audio: Float32Array;
  from: number;
}

export class LiveSession {
  // The samples from `base` to `len` (both counted from the start of the session), and the energy
  // of each frame of them.
  private buf = new Float32Array(RATE * 30);
  private base = 0;
  private len = 0;
  private frameAt = 0;
  private energies: number[] = [];
  private noise = 0.004;
  private run = 0;
  private open: Phrase | null = null;
  private phrases: Phrase[] = [];
  private lastStepAt = 0;
  private queue: Job[] = [];
  private working = false;
  private idle: (() => void)[] = [];
  private failure: { error: unknown } | null = null;
  private dropped = false;
  private readonly deps: LiveDeps;

  constructor(deps: LiveDeps) {
    this.deps = deps;
  }

  feed(chunk: Float32Array): void {
    if (this.failure || this.dropped) return;
    this.compact();
    const held = this.len - this.base;
    if (held + chunk.length > this.buf.length) {
      const bigger = new Float32Array(Math.max(this.buf.length * 2, held + chunk.length));
      bigger.set(this.buf.subarray(0, held));
      this.buf = bigger;
    }
    this.buf.set(chunk, held);
    this.len += chunk.length;
    while (this.frameAt + FRAME <= this.len) {
      this.frame(this.frameAt);
      this.frameAt += FRAME;
    }
    this.step();
  }

  // The room taken for audio, in samples.
  heldSamples(): number {
    return this.buf.length;
  }

  // The audio from `from` to `to`, as a copy of its own.
  private clip(from: number, to: number): Float32Array {
    return this.buf.slice(from - this.base, to - this.base);
  }

  // Lets go of what no phrase needs any more: all before the open one, or before the little kept
  // ahead of the next. A second of it at a time, so the copy is rare.
  private compact(): void {
    const needed = this.open ? this.open.start : this.frameAt - PREROLL - 3 * FRAME;
    const from = Math.floor(Math.max(0, needed) / FRAME) * FRAME;
    if (from - this.base < RATE) return;
    this.buf.copyWithin(0, from - this.base, this.len - this.base);
    this.energies.splice(0, (from - this.base) / FRAME);
    this.base = from;
  }

  // The text of the phrases already closed and transcribed whole.
  firm(): string {
    return this.phrases
      .filter((p) => p.firm)
      .map((p) => p.words.join(' '))
      .join(' ');
  }

  // The first sample not yet written firm (or, with no phrase open, what is kept ahead of the
  // next): what has to be heard again if this session is lost.
  pendingFrom(): number {
    const waiting = this.phrases.find((p) => !p.firm);
    return waiting ? waiting.start : Math.max(0, this.frameAt - PREROLL - 3 * FRAME);
  }

  // After it broke: whether there is audio no firm word stands for. None of it is tried again.
  unheard(): 'gone' | null {
    return this.len - this.pendingFrom() > RATE / 2 ? 'gone' : null;
  }

  // Throws the session away: nothing more is transcribed or said.
  cancel(): void {
    this.dropped = true;
    this.queue = [];
    this.buf = new Float32Array(0);
    this.energies = [];
    for (const resolve of this.idle.splice(0)) resolve();
  }

  // The recording ended: closes the phrase that is open, waits for the model, gives the text.
  async stop(): Promise<string> {
    // What was asked for in the pause is the phrase: after it there is only quiet.
    if (this.open) this.close(this.open, this.open.ahead?.end ?? this.len);
    if (!this.failure && !this.dropped && (this.working || this.queue.length > 0)) {
      await new Promise<void>((resolve) => this.idle.push(resolve));
    }
    if (this.failure) throw this.failure.error;
    return this.phrases
      .map((p) => p.words.join(' '))
      .filter(Boolean)
      .join(' ');
  }

  private frame(at: number): void {
    let sum = 0;
    for (let i = at - this.base; i < at - this.base + FRAME; i++) {
      const v = this.buf[i] ?? 0;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / FRAME);
    this.energies.push(rms);
    // The noise floor follows the quiet frames down at once and drifts up slowly.
    this.noise =
      rms < this.noise ? Math.max(rms, 0.0005) : this.noise + (rms - this.noise) * 0.0005;
    const voiced = rms > Math.max(0.012, this.noise * 4);
    const end = at + FRAME;
    if (voiced) {
      this.run++;
      // The pause was not the end: what was asked for in it is not the phrase.
      if (this.open?.ahead) this.forgetAhead(this.open);
      if (this.open) this.open.lastSpeech = end;
      else if (this.run >= 3) {
        this.open = this.newPhrase(Math.max(0, end - this.run * FRAME - PREROLL), end);
      }
    } else {
      this.run = 0;
    }
    const phrase = this.open;
    if (!phrase) return;
    if (end - phrase.lastSpeech >= SILENCE) {
      this.close(phrase, Math.min(this.len, phrase.lastSpeech + TAIL));
    } else if (end - phrase.start > MAX_PHRASE) {
      this.cutQuietest(phrase, end);
    } else if (this.deps.eager && !phrase.ahead && end - phrase.lastSpeech >= EARLY) {
      this.askAhead(phrase, phrase.lastSpeech + TAIL);
    }
  }

  private askAhead(phrase: Phrase, end: number): void {
    const audio = this.clip(phrase.start, end);
    if (audio.length < 0.3 * RATE) return;
    const job: Job = { final: false, ahead: true, phrase, audio, from: phrase.start };
    phrase.ahead = { end, job };
    this.queue = this.queue.filter((queued) => queued.final || queued.phrase !== phrase);
    this.queue.push(job);
    this.pump();
  }

  private forgetAhead(phrase: Phrase): void {
    this.queue = this.queue.filter((job) => job !== phrase.ahead?.job);
    phrase.ahead = null;
  }

  private newPhrase(start: number, lastSpeech: number): Phrase {
    const phrase: Phrase = {
      start,
      closed: false,
      lastSpeech,
      words: [],
      firm: false,
      ahead: null,
    };
    this.phrases.push(phrase);
    return phrase;
  }

  // A phrase that never pauses: cut where it was quietest in the seconds just gone.
  private cutQuietest(phrase: Phrase, now: number): void {
    const from = Math.max(
      Math.floor(phrase.start / FRAME) + 1,
      Math.floor((now - 4 * RATE) / FRAME),
    );
    const to = Math.floor((now - RATE) / FRAME);
    const energy = (f: number) => this.energies[f - this.base / FRAME] ?? 1;
    let quietest = to;
    for (let f = from; f < to; f++) {
      if (energy(f) < energy(quietest)) quietest = f;
    }
    const cut = (quietest + 1) * FRAME;
    const spoken = phrase.lastSpeech;
    phrase.lastSpeech = Math.min(spoken, cut);
    this.close(phrase, cut);
    this.open = this.newPhrase(cut, spoken);
  }

  private close(phrase: Phrase, end: number): void {
    phrase.closed = true;
    if (this.open === phrase) this.open = null;
    this.run = 0;
    const { ahead } = phrase;
    // Asked for already, this very audio: its words, there or on their way, are the final ones.
    if (ahead?.end === end) {
      ahead.job.final = true;
      if (ahead.words) this.settle(phrase, ahead.words);
      return;
    }
    if (ahead) this.forgetAhead(phrase);
    const audio = this.clip(phrase.start, end);
    if (audio.length < 0.3 * RATE) {
      this.phrases = this.phrases.filter((p) => p !== phrase);
      this.emit();
      return;
    }
    this.queue = this.queue.filter((job) => job.final || job.phrase !== phrase);
    this.queue.push({ final: true, ahead: false, phrase, audio, from: phrase.start });
    this.pump();
  }

  private settle(phrase: Phrase, words: string[]): void {
    phrase.words = words;
    phrase.firm = true;
    if (words.length === 0) this.phrases = this.phrases.filter((p) => p !== phrase);
    this.emit();
  }

  private step(): void {
    const phrase = this.open;
    if (!phrase || this.working) return;
    // In a pause the whole phrase is coming: a window would only hold it back.
    if (this.deps.eager && (phrase.ahead || this.frameAt - phrase.lastSpeech >= PAUSING)) return;
    // A phrase's first words come as soon as there is enough to hear; the next ones by the step.
    if (this.len - phrase.start < MIN_PROVISIONAL) return;
    if (this.lastStepAt > phrase.start && this.len - this.lastStepAt < STEP) return;
    this.lastStepAt = this.len;
    const from = Math.max(phrase.start, this.len - WINDOW);
    this.queue = this.queue.filter((job) => job.final || job.ahead);
    const audio = this.clip(from, this.len);
    this.queue.push({ final: false, ahead: false, phrase, audio, from });
    this.pump();
  }

  private pump(): void {
    if (this.working || this.failure || this.dropped) return;
    let at = this.queue.findIndex((job) => job.final);
    if (at < 0) at = this.queue.findIndex((job) => job.ahead);
    const job = this.queue.splice(Math.max(at, 0), 1)[0];
    if (!job) {
      for (const resolve of this.idle.splice(0)) resolve();
      return;
    }
    this.working = true;
    this.deps.transcribe(job.audio).then(
      (text) => {
        this.working = false;
        if (this.dropped) return;
        this.arrived(job, text);
        this.step();
        this.pump();
      },
      (error: unknown) => {
        this.working = false;
        if (this.dropped) return;
        this.failure = { error };
        for (const resolve of this.idle.splice(0)) resolve();
        this.deps.onError?.(error);
      },
    );
  }

  private arrived(job: Job, text: string): void {
    const phrase = job.phrase;
    const words = wordsOf(text);
    if (job.final) {
      this.settle(phrase, words);
      return;
    }
    if (job.ahead) {
      // Speaking went on since: these are not its words.
      if (phrase.ahead?.job !== job) return;
      phrase.ahead.words = words;
      phrase.words = words;
    } else {
      // Closed meanwhile (its final is on the way), or heard whole already.
      if (phrase.closed || phrase.ahead?.words) return;
      phrase.words = mergeWindow(phrase.words, words, job.from <= phrase.start);
    }
    this.emit();
  }

  private emit(): void {
    this.deps.onText(
      this.phrases
        .filter((p) => p.words.length > 0)
        .map((p) => ({ text: p.words.join(' '), firm: p.firm })),
    );
  }
}
