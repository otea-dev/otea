// What the docs' components need to know about the repo's docs, read once when the build starts (astro.config.mjs puts it in
// `vite.define`): the built code cannot read docs/ itself, it does not run from this folder.
declare const __ENGLISH_ONLY__: string[];
declare const __ONLY_ENGLISH_BADGE__: string;

/** The docs pages that exist in English only (no docs/<page>.es.md): the Spanish site marks them. */
export const englishOnly: string[] = __ENGLISH_ONLY__;
/** The badge's words. */
export const onlyEnglish: string = __ONLY_ENGLISH_BADGE__;
