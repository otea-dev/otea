import { type ImgHTMLAttributes, useCallback, useEffect, useState } from 'react';
import { t } from '../../i18n/i18n.ts';

// A picture of the work, as the review draws it. The browser asks for a file once: when the
// connection was cut at that moment, the picture stayed a broken-image icon with its file name for as
// long as the page lived, though the file was whole (D-6c1648). Here it says so in words, offers to
// ask again, and asks again by itself when the connection returns.

// A capture this much taller than wide is a whole page, not a screen: a phone's 390 x 844 is 2.2.
const TALL = 3;
// And this much wider than tall is a strip (a banner, a timeline): a desk screen is 1.8.
const WIDE = 3;
export const isTall = (img: HTMLImageElement): boolean =>
  img.naturalWidth > 0 && img.naturalHeight > img.naturalWidth * TALL;

export function Pic({
  src,
  name,
  opens,
  onOpen,
  openLabel,
  ...img
}: Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> & {
  src: string;
  // The file's name, for the notice that stands where it did not load.
  name: string;
  // A picture that opens the file in a page of its own: the link wraps the picture, never the notice.
  opens?: string;
  // A picture that opens somewhere in the app (a reader) on a tap: a button wraps the picture, never
  // the notice (which has a button of its own), and `openLabel` says what it does.
  onOpen?: () => void;
  openLabel?: string;
}) {
  const [failed, setFailed] = useState(false);
  // How many times it was asked for again: a new address, so the browser does not reuse the failure.
  const [tries, setTries] = useState(0);
  const again = useCallback(() => {
    setTries((n) => n + 1);
    setFailed(false);
  }, []);
  useEffect(() => {
    if (!failed) return undefined;
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [failed, again]);

  if (failed) {
    return (
      <div className="ev-broken">
        <span className="t-cap">{t('evidence.broken', { file: name })}</span>
        <button type="button" className="btn quiet sm" onClick={again}>
          {t('evidence.retry')}
        </button>
      </div>
    );
  }
  const at = tries === 0 ? src : `${src}${src.includes('?') ? '&' : '?'}again=${tries}`;
  // biome-ignore lint/a11y/useAltText: the alt text arrives with the rest of the img props
  const picture = <img {...img} src={at} onError={() => setFailed(true)} />;
  if (onOpen !== undefined) {
    return (
      <button type="button" className="fig-open" aria-label={openLabel} onClick={onOpen}>
        {picture}
      </button>
    );
  }
  return opens === undefined ? (
    picture
  ) : (
    <a href={opens} target="_blank" rel="noreferrer">
      {picture}
    </a>
  );
}

// A small picture inside a control of its own (a tile that opens the file): where it did not load it
// says so in words, never the browser's broken picture, and asks again when the connection returns.
// On a phone this happens offline: the files are not kept for it.
export function Thumb({ src, name, alt = '' }: { src: string; name: string; alt?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed) return undefined;
    const again = () => setFailed(false);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [failed]);
  return failed ? (
    <span className="ev-freed-thumb">{t('evidence.broken', { file: name })}</span>
  ) : (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      // A very long capture says so: its card shows the top, not the whole as a strip. One smaller
      // than its box is never blown up into a blur, and a very wide one is shown whole, not cut to
      // a flat piece of its middle.
      onLoad={(event) => {
        const img = event.currentTarget;
        img.toggleAttribute('data-tall', isTall(img));
        img.toggleAttribute(
          'data-small',
          img.naturalWidth < img.clientWidth && img.naturalHeight < img.clientHeight,
        );
        img.toggleAttribute('data-wide', img.naturalWidth > img.naturalHeight * WIDE);
      }}
    />
  );
}
