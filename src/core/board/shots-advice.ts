// What an agent is told where it reads about screenshots: a before and an after that do not match
// (a page caught half loaded, another window size) tell the person nothing. One text, said in the
// step's instructions of the boards that ask for screenshots, in what `otea next` prints for an
// images part and in the playbooks. A published board keeps its own copy of the instructions;
// `next` is what reaches it.

export const SHOTS_LOADED = {
  en: 'Capture a page only once it has fully loaded (network quiet, fonts and images in, no spinner or skeleton, nothing animating), and take before and after the same way: same window size, same page, same scroll position, same data. If something cannot load, say so in the caption instead of attaching a half page.',
  es: 'Captura una página solo cuando haya cargado por completo (red en reposo, tipografías e imágenes ya puestas, sin indicador de carga ni esqueleto, nada animándose), y toma el antes y el después igual: mismo tamaño de ventana, misma página, misma posición de scroll, mismos datos. Si algo no logra cargar, dilo en el pie en vez de adjuntar una página a medias.',
} as const;
