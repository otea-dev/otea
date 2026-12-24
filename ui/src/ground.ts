// The ground of Otea in this browser: dotted (as it comes) or plain, for who reads better with nothing behind the
// words. Every dotted ground of the styles takes its dot from `--ground-dot`, and the plain one makes it transparent
// (styles/tokens.css); index.html says it before the first frame.
export type Ground = 'dotted' | 'plain';

const KEY = 'otea.ground';

export function groundPref(): Ground {
  try {
    return localStorage.getItem(KEY) === 'plain' ? 'plain' : 'dotted';
  } catch {
    return 'dotted';
  }
}

export function applyGround(ground: Ground = groundPref()): void {
  const data = document.documentElement.dataset;
  if (ground === 'plain') data.ground = 'plain';
  else delete data.ground;
}

export function setGround(ground: Ground): void {
  try {
    localStorage.setItem(KEY, ground);
  } catch {
    // a browser that keeps nothing still switches for this page
  }
  applyGround(ground);
}
