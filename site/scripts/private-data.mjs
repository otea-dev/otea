// What no picture of the site may say: a path of somebody's machine, an address of their network, a mail
// address, a device's or a session's token, and whatever words the caller knows to be theirs (the name of
// the account and of the computer that fills the pictures). The captures come from a made-up project, and
// this is what says they stayed so. Asked of the texts a picture is taken of (home-pictures.mjs, over the
// kit) and of the texts the repository keeps of them (pictures-private.test.mjs).

const PRIVATE = [
  // C:\Users\…, also as a JSON string writes it
  /\b[A-Za-z]:\\{1,2}[^\\\s"'<]{2,}/,
  /\/(?:Users|home)\/[A-Za-z0-9._-]+/,
  /\b[A-Za-z0-9._+-]+@[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/i,
  /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b/,
  /\b[a-z0-9-]+\.(?:ts\.net|local)\b/i,
  /otea_(?:session|device)\b|[?&]token=/,
];

const literal = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The first thing of the text that is somebody's own, or undefined. Pictures inside it (data: addresses)
// are not words and are left out.
export function privateIn(text, theirs = []) {
  const words = text.replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, '');
  // a word of theirs that is a part of a web address (a computer named as its owner's public domain is
  // not told apart there) is not taken for the person
  const own = theirs
    .filter((word) => word && word.length > 2)
    .map((word) => new RegExp(`(?<![\\w.-])${literal(word)}(?![\\w-]|\\.[a-z])`, 'i'));
  for (const pattern of [...PRIVATE, ...own]) {
    const found = pattern.exec(words);
    if (found) return found[0];
  }
  return undefined;
}
