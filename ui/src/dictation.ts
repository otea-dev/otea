// The computer's own dictation, which writes into any text box and few people know is there. Otea
// only says how to open it: it never hears the person. A phone's keyboard has its own microphone,
// and Linux has no dictation every desktop shares, so neither is told anything.
export type Dictation = 'windows' | 'mac';

export function dictationOf(platform: string, maxTouchPoints: number): Dictation | null {
  if (/^Win/.test(platform)) return 'windows';
  // An iPad says it is a Mac; only its touch screen tells.
  if (/^Mac/.test(platform) && maxTouchPoints < 2) return 'mac';
  return null;
}
