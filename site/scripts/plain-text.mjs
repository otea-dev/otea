// The text of a captured piece of HTML, for the tests that read what a screen says. Tags are
// removed until none is left, so a tag rebuilt out of the pieces of another (`<<b>script>`) is
// gone too; the result is only ever compared with text, never put back into a page.
export function stripTags(html, replacement = '') {
  let out = String(html ?? '');
  for (let prev = null; prev !== out; ) {
    prev = out;
    out = out.replace(/<[^<>]*>/g, replacement);
  }
  return out;
}
