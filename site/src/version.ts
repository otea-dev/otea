// The version the header shows: the one the npm package `@otea/cli` has, read from the repo's package.json when the
// site is built, never typed here. Only a released number is shown: a development one (0.8.0-dev, what the repo holds
// between releases) names no release, so the header says nothing of a version until a release is cut.
import pkg from '../../package.json' with { type: 'json' };

export const releasedVersion = (version: unknown): string | null =>
  typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? version : null;

export const version = releasedVersion(pkg.version);
