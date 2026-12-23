import { type CSSProperties, useState } from 'react';
import { t } from '../../i18n/i18n.ts';

// A picture of the conversation or of Notes. When the server refuses it because what is stored is no
// longer the file sent, it says so in words, never a broken picture.
export function StoredPicture({
  src,
  alt,
  loading,
  style,
  'data-i': revealed,
}: {
  src: string;
  alt: string;
  loading?: 'lazy';
  style?: CSSProperties | undefined;
  'data-i'?: true;
}) {
  // The address found changed: another one is drawn afresh.
  const [changed, setChanged] = useState<string>();
  if (changed === src) {
    return (
      <span className="t-small" role="status">
        {alt}: {t('evidence.changed')}
      </span>
    );
  }
  const ask = () => {
    fetch(src)
      .then((response) => response.json())
      .then(
        (body: { error?: { code?: string } }) => {
          if (body.error?.code === 'file_changed') setChanged(src);
        },
        () => {},
      );
  };
  return (
    <img src={src} alt={alt} loading={loading} style={style} data-i={revealed} onError={ask} />
  );
}
