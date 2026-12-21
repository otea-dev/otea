// What an agent is told where it reads about screenshots: a before and an after that do not match
// (a page caught half loaded, another window size) tell the person nothing. One text, said in the
// step's instructions of the boards that ask for screenshots, in what `otea next` prints for an
// images part and in the playbooks. A published board keeps its own copy of the instructions;
// `next` is what reaches it.

export const SHOTS_LOADED = {
  en: 'Capture a page only once it has fully loaded (network quiet, fonts and images in, no spinner or skeleton, nothing animating), and take before and after the same way: same window size, same page, same scroll position, same data. If something cannot load, say so in the caption instead of attaching a half page.',
  es: 'Captura una página solo cuando haya cargado por completo (red en reposo, tipografías e imágenes ya puestas, sin indicador de carga ni esqueleto, nada animándose), y toma el antes y el después igual: mismo tamaño de ventana, misma página, misma posición de scroll, mismos datos. Si algo no logra cargar, dilo en el pie en vez de adjuntar una página a medias.',
} as const;

// Where a board asks for screenshots of a web page: the check that measures it at several widths, when
// the person accepted it. The command itself is what `otea next` gives (it is the person's words, and
// the board's text is a copy a published board keeps), so this says only where to look.
export const RESPONSIVE_ADVICE = {
  en: 'For a web page, if the person accepted the Responsive check (Width Lens), otea next gives its command: run it with your page served and hand its folder in with --responsive.',
  es: 'Si es una página web y la persona aceptó la comprobación Responsive (Width Lens), otea next da su comando: córrelo con tu página en marcha y entrega su carpeta con --responsive.',
} as const;
