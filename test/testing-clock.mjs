// A clock a test moves: preloaded into a real otea process (node --import), it adds to Date the number
// of milliseconds the file named by OTEA_SKEW_FILE holds, read again every 50 ms. Timers stay real, so
// a wait that loops every 250 ms reads its deadline from the moved clock and ends when the test moves
// it past it, without the test living through hours.
import { readFileSync } from 'node:fs';

const file = process.env.OTEA_SKEW_FILE;
if (file) {
  const Real = Date;
  let offset = 0;
  const read = () => {
    try {
      offset = Number(readFileSync(file, 'utf8')) || 0;
    } catch {
      // No file yet: the clock is the real one.
    }
  };
  read();
  setInterval(read, 50).unref();
  globalThis.Date = class extends Real {
    constructor(...args) {
      if (args.length === 0) super(Real.now() + offset);
      else super(...args);
    }

    static now() {
      return Real.now() + offset;
    }
  };
}
