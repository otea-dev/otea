import { type PairFile, pairRounds } from '../pairing.ts';
import { viewportOf } from '../viewport.ts';
import type { Part } from './model.ts';
import type { Lang } from './template-words.ts';

// What an agent is told where it reads about screenshots: a before and an after that do not match
// (a page caught half loaded, another window size) tell the person nothing. One text, said in the
// step's instructions of the boards that ask for screenshots, in what `otea next` prints for an
// images part and in the playbooks. A published board keeps its own copy of the instructions;
// `next` is what reaches it.

export const SHOTS_LOADED = {
  en: 'Capture a page only once it has fully loaded (network quiet, fonts and images in, no spinner or skeleton, nothing animating), and take before and after the same way: same window size, same page, same scroll position, same data. If something cannot load, say so in the caption instead of attaching a half page.',
  es: 'Captura una página solo cuando haya cargado por completo (red en reposo, tipografías e imágenes ya puestas, sin indicador de carga ni esqueleto, nada animándose), y toma el antes y el después igual: mismo tamaño de ventana, misma página, misma posición de scroll, mismos datos. Si algo no logra cargar, dilo en el pie en vez de adjuntar una página a medias.',
} as const;

// The review outlines what changed between two rounds only when both captures were taken alike. In
// the first round `otea next` asks for what makes that possible; after a send-back it names the
// earlier captures; and the hand-in says at once when a new one cannot be set beside the one before.
export const FIRST_SHOTS = {
  en: 'Name each capture by page and width (cart-390.png), PNG, not JPEG (false marks), and keep the command that takes it in its caption: if this comes back, you take them again.',
  es: 'Nombra cada captura por página y ancho (carrito-390.png), en PNG, no JPEG (marca de más), y deja en su pie el comando que la toma: si te la devuelven, las tomas igual.',
} as const;

// Whether a part takes pictures of a page: a before and after, or one that says screenshots. A part
// judged blind is compared with nothing, and other images (concept art, a photo) are no captures.
export const picturesOfPage = (part: Part): boolean =>
  part.kind === 'images' &&
  part.show !== 'ab' &&
  (part.show === 'ba' || /screenshot|captura|pantallazo/i.test(`${part.name} ${part.hint ?? ''}`));

export type Sized = { filename: string; width?: number | undefined; height?: number | undefined };

const sizeOf = ({ width, height }: Sized): string | undefined =>
  width && height ? `${width}×${height}` : undefined;

// A file's name as these lines write it. It is the agent's or the person's: with no control or
// direction characters, which would add a line or turn the text around, and no longer than LONG,
// its end kept (the width and the extension are there).
const LONG = 80;
const nameOf = ({ filename }: Sized): string => {
  const plain = [...filename.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')];
  if (plain.length <= LONG) return plain.join('');
  return `${plain.slice(0, LONG - 25).join('')}…${plain.slice(-24).join('')}`;
};

const sized = (file: Sized): string => {
  const size = sizeOf(file);
  return size ? `${nameOf(file)} (${size})` : nameOf(file);
};

// How many files one line names before it says how many more.
const NAMED = 4;

function listed(files: readonly Sized[], lang: Lang): string {
  const names = files.slice(0, NAMED).map(sized).join(', ');
  const more = files.length - NAMED;
  if (more <= 0) return names;
  return `${names} ${lang === 'es' ? `y ${more} más` : `and ${more} more`}`;
}

// Which hand-in the captures are of: after a send-back to an earlier step they are not the ones the
// person saw last, and the step's next review compares with these.
export type HandedIn = { round: number; step: string };

export const retakeLine = (lang: Lang, earlier: readonly Sized[], of: HandedIn): string => {
  const ask =
    lang === 'es'
      ? `Vuelve a tomar las de la ronda ${of.round} de «${of.step}» igual que antes, con el mismo nombre, tamaño de ventana, página, scroll y datos, en PNG, no JPEG (marca de más), para que la persona vea solo lo que cambió:`
      : `Take those of round ${of.round} of «${of.step}» again exactly as before, same name, window size, page, scroll and data, PNG, not JPEG (false marks), so the person sees only what changed:`;
  return `${ask} ${listed(earlier, lang)}`;
};

export type Shot = PairFile &
  Sized & { kind: 'image'; role: 'before' | 'after' | 'single'; module: string | null };

export type ShotFinding =
  // The capture it is compared with, of the last round or of this one, has another width.
  | { why: 'width'; file: Shot; was: Shot; round: 'last' | 'this' }
  // No capture of the last round is compared with it, and some of them have no new take.
  | { why: 'unpaired'; file: Shot; left: Shot[] };

// A drawing or a recording is not taken at a window size.
const isCapture = ({ filename }: Shot) => !/\.(gif|svg)$/i.test(filename);

// What keeps each of the files just attached (`ids`) from being set beside the one it follows.
// `earlier` is the last round handed in and `current` what is attached since: paired as the review
// pairs them (core/pairing.ts), and a before and after of one round when nothing earlier answers.
export function shotFindings(
  earlier: readonly Shot[],
  current: readonly Shot[],
  ids: readonly number[],
): ShotFinding[] {
  const pairs = pairRounds<Shot>(earlier, current);
  const left = pairs.flatMap(({ before, after }) => (before && !after ? [before] : []));
  // The before and after of this round, paired by what their names say once the side is taken out.
  const side = (role: Shot['role']) => current.filter((file) => file.role === role);
  const asCase = (file: Shot): Shot => ({ ...file, role: 'single' });
  const within = pairRounds<Shot>(side('before').map(asCase), side('after').map(asCase));
  const lastOf = (id: number) => pairs.find((pair) => pair.after?.id === id)?.before;
  // The other one of this round's before and after: the review sets the two side by side only while
  // no capture of the last round answers the after. Said once, of the after when both just arrived.
  const beside = (file: Shot): Shot | undefined => {
    const pair = within.find(
      ({ before, after }) => after?.id === file.id || before?.id === file.id,
    );
    const { before, after } = pair ?? {};
    if (!before || !after || lastOf(after.id)) return undefined;
    if (after.id !== file.id && ids.includes(after.id)) return undefined;
    const other = after.id === file.id ? before.id : after.id;
    return current.find(({ id }) => id === other);
  };
  return current.flatMap((file): ShotFinding[] => {
    if (!ids.includes(file.id) || !isCapture(file)) return [];
    const last = lastOf(file.id);
    const was = last ?? beside(file);
    if (was) {
      if (was.sha256 === file.sha256 || !was.width || !file.width || was.width === file.width)
        return [];
      return [{ why: 'width', file, was, round: last ? 'last' : 'this' }];
    }
    // Half of a before and after whose other half arrived with it: that one spoke for the two.
    const half = within.some(
      ({ before, after }) => before?.id === file.id && !!after && ids.includes(after.id),
    );
    if (half) return [];
    const may = left.filter((before) => mayBeNewTake(before, file));
    return may.length === 0 ? [] : [{ why: 'unpaired', file, left: may }];
  });
}

// Whether `file` may be `before` under another name: the same part and side, and not another
// screen's capture (both names saying their viewport, and the widths apart).
function mayBeNewTake(before: Shot, file: Shot): boolean {
  if (before.module !== file.module) return false;
  if (before.role !== 'single' && file.role !== 'single' && before.role !== file.role) return false;
  const was = viewportOf(before.filename);
  const now = viewportOf(file.filename);
  return !(was && now && was !== now && before.width !== file.width);
}

const TOLD = 4;

// What the hand-in says of them, in Otea's words. `handed`: the item is already in the person's
// review, where the agent takes nothing off.
export function shotLines(
  findings: readonly ShotFinding[],
  { id, handed }: { id: string; handed: boolean },
): string[] {
  const lines = findings.slice(0, TOLD).map((found) => {
    const { file } = found;
    const off = `take this one off: otea detach ${id} ${file.id}`;
    if (found.why === 'width') {
      const { was } = found;
      // The width may be the very change (a wider dialog, a drawing): both ways out are said.
      const again = `take it again ${was.width} wide, with the same window size, device scale, page, scroll and data`;
      const todo = handed
        ? `It is handed in as it is. If it is sent back and the width is not what changed, ${again}.`
        : `If the width is what changed, keep it and say so in its caption. If not, ${again}, attach it, and ${off}.`;
      const of = found.round === 'last' ? 'of the last round' : 'of this round';
      return `Different widths: ${nameOf(file)} is ${sizeOf(file) ?? `${file.width} wide`}, and ${nameOf(was)} ${of}, which the person compares it with, is ${sizeOf(was) ?? `${was.width} wide`}, so no change is marked between them. ${todo}`;
    }
    const without = `${listed(found.left, 'en')} ${found.left.length === 1 ? 'has' : 'have'} no new take`;
    const todo = handed
      ? 'It is handed in as it is; if it is a new take of one of them and it is sent back, give it that name.'
      : `If it is a new take of one of them, attach it under that name and ${off}.`;
    return `${sized(file)} is compared with no capture of the last round, and ${without}. ${todo}`;
  });
  const more = findings.length - TOLD;
  if (more <= 0) return lines;
  const rest = findings.slice(TOLD).map(({ file }) => nameOf(file));
  return [...lines, `The same goes for ${more} more: ${rest.join(', ')}.`];
}

// Where a board asks for screenshots of a web page: the check that measures it at several widths, when
// the person accepted it. The command itself is what `otea next` gives (it is the person's words, and
// the board's text is a copy a published board keeps), so this says only where to look.
export const RESPONSIVE_ADVICE = {
  en: 'For a web page, if the person accepted the Responsive check (Width Lens), otea next gives its command: run it with your page served and hand its folder in with --responsive.',
  es: 'Si es una página web y la persona aceptó la comprobación Responsive (Width Lens), otea next da su comando: córrelo con tu página en marcha y entrega su carpeta con --responsive.',
} as const;
