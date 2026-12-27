// «Diagramas» runs Otea's own canvas (ui/src/diagram-live, imported, never copied). Where the canvas asks
// its app for something the site does not have (its server, the app's words, its motion setting, its kit, a
// note's place), the playground answers with a small stand-in of the same shape (diagrams/playground/seams).
import { fileURLToPath } from 'node:url';

const forward = (file) => file.replaceAll('\\', '/');
const repo = forward(fileURLToPath(new URL('../../', import.meta.url)));
const seams = forward(fileURLToPath(new URL('../src/diagrams/playground/seams/', import.meta.url)));

// the app's module (from the repo's root) and the stand-in that answers for it
export const SEAMS = {
  'ui/src/api.ts': 'api.ts',
  'ui/src/i18n/i18n.ts': 'words.ts',
  'ui/src/motion/reduced.ts': 'reduced.ts',
  'ui/src/kit/Button.tsx': 'controls.tsx',
  'ui/src/kit/Icon.tsx': 'controls.tsx',
  'ui/src/kit/Seg.tsx': 'controls.tsx',
  'src/core/note-place.ts': 'note-place.ts',
};

export const diagramSeams = () => ({
  name: 'otea-diagram-seams',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer || !source.startsWith('.')) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    if (!found) return null;
    const own = SEAMS[forward(found.id).slice(repo.length)];
    return own ? `${seams}${own}` : found;
  },
});

// The app builds every :hover under (hover: hover), so a finger never leaves one stuck
// (ui/src/styles/hover-only.ts). The same here, for the app's stylesheets and the playground's only.
export const appHover = (hoverOnly) => {
  const inner = hoverOnly();
  return {
    postcssPlugin: 'otea-app-hover-only',
    Once(root, helpers) {
      if (/\/(ui\/src|src\/diagrams)\//.test(forward(root.source?.input.file ?? '')))
        inner.Once(root, helpers);
    },
  };
};
appHover.postcss = true;
