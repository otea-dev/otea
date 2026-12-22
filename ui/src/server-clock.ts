// The computer's time, as its last answer said it: how old an event is cannot be judged by this
// device's clock, which may run minutes off.

let ahead = 0;

// The Date header of an answer the computer gave just now (never of one kept in a cache).
export function noteServerDate(header: string | null): void {
  const at = header ? Date.parse(header) : Number.NaN;
  if (Number.isFinite(at)) ahead = at - Date.now();
}

export const serverNow = (): number => Date.now() + ahead;
