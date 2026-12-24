// A picture with a dark take is a <picture> whose dark <source data-dark> follows the page's theme,
// not the system's: its media is switched on and off here.
export function pictures(scope = document) {
  const media = document.documentElement.dataset.theme === 'dark' ? 'all' : 'not all';
  for (const s of scope.querySelectorAll('source[data-dark]'))
    if (s.media !== media) s.media = media;
}
