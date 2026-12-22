// The files scripts/stage-cli.mjs copies from the checkout's root into stage/otea, which the
// installer carries as resources/otea: the package and its lock (npm ci reads them), the license,
// and the notices of the fonts the UI bundles, which their license asks to ship with them.
export const ROOT_FILES = [
  'package.json',
  'package-lock.json',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
];

// The files of src/ that only the tests use: the tests themselves, their helpers (testing.ts,
// testing-x.ts, x-testing.ts), their setup and their data. None of them is in the installer.
const TEST_ONLY =
  /(^|\/)fixtures(\/|$)|\.test\.tsx?$|(^|\/)(testing(-[\w-]+)?|[\w-]+-testing|test-(setup|hide-consoles|no-spawn|git-stderr))\.(ts|mjs)$/;

// Whether a path under src/ goes into the installer.
export const shipped = (path) => !TEST_ONLY.test(path.replaceAll('\\', '/'));
