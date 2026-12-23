// The numbers of notes and questions never stand over a zone's name, a box's name or one another.
// Each keeps its own place when that is free, else takes the nearest free one. Measured on the page:
// how large a name and a number are changes with the distance they are seen from.

const clear = (a: DOMRect, b: DOMRect) =>
  a.right <= b.left + 0.5 ||
  b.right <= a.left + 0.5 ||
  a.bottom <= b.top + 0.5 ||
  b.bottom <= a.top + 0.5;

// Where else a number may go, in its own widths.
const SEATS = [
  [0.7, 0],
  [0, 1],
  [1.1, 0],
  [1.1, 1],
  [-1.1, 0],
  [0, -1.1],
  [2.2, 0],
  [0, 2],
  [2.2, 1],
  [1.1, 2],
  [3.3, 0],
] as const;

export function settlePins(view: HTMLElement, k: number): void {
  const pins = [...view.querySelectorAll<HTMLElement | SVGGElement>('.dl-pin, .dl-pin-svg')];
  if (!pins.length) return;
  for (const pin of pins) {
    pin.style.removeProperty('--px');
    pin.style.removeProperty('--py');
  }
  const taken = [...view.querySelectorAll('.dl-zone-name, .dl-title')]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0);
  for (const pin of pins) {
    const own = pin.getBoundingClientRect();
    if (!own.width) continue;
    const free = (dx: number, dy: number) => {
      const at = new DOMRect(own.x + dx, own.y + dy, own.width, own.height);
      return taken.every((r) => clear(at, r));
    };
    let [dx, dy] = [0, 0];
    if (!free(0, 0)) {
      const seat = SEATS.find(([x, y]) => free(x * own.width, y * own.width));
      if (seat) [dx, dy] = [seat[0] * own.width, seat[1] * own.width];
    }
    taken.push(new DOMRect(own.x + dx, own.y + dy, own.width, own.height));
    if (!dx && !dy) continue;
    // Back to the pin's own units: an element's are scaled with its box, a drawing's with the world.
    const scale = pin instanceof HTMLElement ? own.width / pin.offsetWidth : k;
    pin.style.setProperty('--px', `${dx / scale}px`);
    pin.style.setProperty('--py', `${dy / scale}px`);
  }
}
