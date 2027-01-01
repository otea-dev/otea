// Preloaded (--import, or through NODE_OPTIONS so that what a process starts has it too) in the Otea
// processes: the process's clock reads the time in the file HARD_CLOCK names (milliseconds since
// 1970), moving on from there. HARD_CLOCK_SEEN names a file where each such process says it ran.
import { appendFileSync, readFileSync } from 'node:fs';

const file = process.env.HARD_CLOCK;
if (file) {
  const Real = Date;
  const real = () => Real.now();
  // The bench's own shim keeps the real time for its log.
  globalThis.hardRealNow = real;
  if (process.env.HARD_CLOCK_SEEN)
    appendFileSync(
      process.env.HARD_CLOCK_SEEN,
      `${process.argv.slice(1).join(' ').slice(0, 300)}\n`,
    );
  let read = 0;
  let offset = 0;
  const now = () => {
    const at = real();
    if (at - read > 20) {
      read = at;
      try {
        const [set, when] = readFileSync(file, 'utf8').split(' ').map(Number);
        if (Number.isFinite(set) && Number.isFinite(when)) offset = set - when;
      } catch {
        // Between two writes: the last offset holds.
      }
    }
    return at + offset;
  };
  globalThis.Date = class extends Real {
    constructor(...args) {
      if (args.length === 0) super(now());
      else super(...args);
    }
    static now() {
      return now();
    }
  };
}
