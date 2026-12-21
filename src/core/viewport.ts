// The viewport a screenshot was taken at, read from its name (an agent names them after the size it
// shot: «antes-390.png», «despues_1280x800.png», «movil-antes.png»): phone, tablet or desktop, null
// when the name says nothing. Evidence carries no dimensions, and a before shot at 1280 beside an
// after shot at 390 judges nothing (field study 4: the compare paired them). One reading for the
// desk, the phone and the pairing of rounds (pairing.ts).
export type Viewport = 'phone' | 'tablet' | 'desktop';

export const byWidth = (width: number): Viewport | null =>
  width < 280 || width > 3840 || (width >= 2000 && width <= 2035)
    ? null
    : width <= 600
      ? 'phone'
      : width <= 1024
        ? 'tablet'
        : 'desktop';

export function viewportOf(filename: string): Viewport | null {
  const name = filename.toLowerCase().replace(/\.[a-z0-9]+$/, '');
  const size = /(?:^|[^0-9])(\d{3,4})\s*[x×]\s*\d{3,4}(?![0-9])/.exec(name);
  if (size) return byWidth(Number(size[1]));
  const width = /(?:^|[-_.\s])(\d{3,4})(?:px)?(?=$|[-_.\s])/.exec(name);
  if (width) {
    const found = byWidth(Number(width[1]));
    if (found) return found;
  }
  if (
    /(?:^|[-_.\s])(?:movil|móvil|mobile|phone|celular|cel|telefono|teléfono)(?=$|[-_.\s])/.test(
      name,
    )
  )
    return 'phone';
  if (/(?:^|[-_.\s])tablet(?=$|[-_.\s])/.test(name)) return 'tablet';
  if (/(?:^|[-_.\s])(?:desktop|escritorio|compu|laptop|pc)(?=$|[-_.\s])/.test(name))
    return 'desktop';
  return null;
}
