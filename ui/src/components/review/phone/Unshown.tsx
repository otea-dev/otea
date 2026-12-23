import { Icon } from '../../../kit/Icon.tsx';
import { Reload } from '../views/Reload.tsx';
import { mv } from '../words-media.ts';

// A file that cannot be shown: why, what can be done and, where trying again may help, the button.
// It is never counted as seen.

export type Why = 'freed' | 'changed' | 'offline' | 'failed' | 'large' | 'stale';

// A file the view offered to download, with the words it offered it in.
export type UnshownLink = { href: string; label: string };

export function Unshown({
  why,
  onRetry,
  links = [],
  round,
}: {
  why: Why;
  // The round of a file removed to free space.
  round?: number | undefined;
  onRetry?: (() => void) | undefined;
  // Where the files the card cannot show can be taken from.
  links?: readonly UnshownLink[] | undefined;
}) {
  return (
    <div className="rvp-unshown" data-why={why} role="status">
      <Icon name={why === 'offline' ? 'phone' : why === 'large' ? 'attach' : 'warn'} />
      <p>
        <b>
          {why === 'freed' && round
            ? mv('unshown.freed.round', { n: round })
            : mv(`unshown.${why}`)}
        </b>
        <span>{mv(`unshown.${why}.then`)}</span>
      </p>
      {why === 'stale' ? <Reload className="btn quiet" /> : null}
      {onRetry ? (
        <button type="button" className="btn quiet" onClick={onRetry}>
          {mv('unshown.retry')}
        </button>
      ) : null}
      {links.map((link) => (
        <a key={link.href} className="btn quiet" href={link.href} download>
          {links.length > 1 ? link.label : mv('unshown.download')}
        </a>
      ))}
    </div>
  );
}
