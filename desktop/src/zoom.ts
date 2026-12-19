// The window's zoom. The app has no menu (Menu.setApplicationMenu(null)), which took Electron's own
// zoom shortcuts away, so the keys, the wheel and Preferencias say it here: a browser's steps
// between 50 % and 300 %, one value for every window of the desk, kept in settings.json.
export const ZOOM_STEPS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300] as const;
export const ZOOM_DEFAULT = 100;

export type ZoomMove = 'in' | 'out' | 'reset';

// A percent the settings may hold: a whole number inside the steps' range; anything else is 100 %.
export function readZoom(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return ZOOM_DEFAULT;
  return value >= 50 && value <= 300 ? value : ZOOM_DEFAULT;
}

// The next percent in a direction: the step above or below (a value between two steps goes to the
// one in the direction asked), never past the ends.
export function stepZoom(current: number, move: ZoomMove): number {
  if (move === 'reset') return ZOOM_DEFAULT;
  if (move === 'in') return ZOOM_STEPS.find((step) => step > current) ?? current;
  return [...ZOOM_STEPS].reverse().find((step) => step < current) ?? current;
}

// The wheel gives one notch as a few events at once (Electron's `zoom-changed` came twice for one
// wheel event in a real window) and a touchpad's pinch gives a stream: one step per gap at most.
export function wheelPace(gapMs = 120, now: () => number = Date.now): () => boolean {
  let last = Number.NEGATIVE_INFINITY;
  return () => {
    const at = now();
    if (at - last < gapMs) return false;
    last = at;
    return true;
  };
}

// The slice of Electron's Input the shortcuts read.
export type KeyInput = {
  type: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
  key: string;
  code: string;
};

// Whether a key press is a zoom shortcut: Ctrl (Cmd on a Mac) with + or =, - or _, and 0, the
// numeric pad's too. The character says it when there is one (a layout puts + where it likes);
// the pad's own code covers Num Lock off.
export function zoomKey(input: KeyInput, mac: boolean): ZoomMove | undefined {
  if (input.type !== 'keyDown' || input.alt) return undefined;
  if (mac ? !input.meta || input.control : !input.control || input.meta) return undefined;
  if (input.key === '+' || input.key === '=' || input.code === 'NumpadAdd') return 'in';
  if (input.key === '-' || input.key === '_' || input.code === 'NumpadSubtract') return 'out';
  if (input.key === '0' || input.code === 'Numpad0') return 'reset';
  return undefined;
}
