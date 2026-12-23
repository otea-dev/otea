import { useEffect, useState } from 'react';
import { extensionOf, isImage } from '../intake-files.ts';

// A picked image shows itself; anything else shows its extension.
export function Thumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  const image = isImage(file.name);
  useEffect(() => {
    if (!image) return undefined;
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file, image]);
  return (
    <span className="intake-thumb" aria-hidden="true">
      {url ? <img src={url} alt="" /> : <span className="t-cap">{extensionOf(file.name)}</span>}
    </span>
  );
}
