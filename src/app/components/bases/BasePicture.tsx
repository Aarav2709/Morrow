// a picture of a base: a file of the vault, a colour, or one on the web, which is only fetched once it is asked for
import { ImageDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { pictureOf } from '../../../core/bases/pictures';
import type { Value } from '../../../core/bases/values';
import { t } from '../../i18n';
import { useCover } from '../Cover';
import { useFileUrl } from '../FileViewer';
import { useBasePlace } from './place';

const hostOf = (address: string): string => {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
};

export function BasePicture({ value, className = '' }: { value: Value; className?: string }) {
  const { vault, web } = useBasePlace();
  const picture = useMemo(() => pictureOf(value, vault), [value, vault]);
  const file = useFileUrl(picture && 'path' in picture ? picture.path : null);
  // a page's cover may be one of the gradients
  const { className: gradient } = useCover(
    typeof value === 'string' && value.startsWith('gradient-') ? value : null,
  );
  const [asked, setAsked] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  if (gradient) return <span className={`${className} ${gradient}`} />;
  if (!picture) return <span className={`${className} is-empty`} />;
  if ('colour' in picture) return <span className={className} style={{ background: picture.colour }} />;
  const address = 'url' in picture ? picture.url : null;
  if (address && !web && asked !== address)
    return (
      <span className={`${className} is-waiting`}>
        <button
          type="button"
          title={address}
          onClick={(event) => {
            event.stopPropagation();
            setAsked(address);
          }}
        >
          <ImageDown size={16} aria-hidden="true" /> {t('editor.imageFrom', { host: hostOf(address) })}
        </button>
      </span>
    );
  const src = address ?? file;
  return (
    <span className={className}>
      {src && broken !== src && (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setBroken(src)} />
      )}
    </span>
  );
}
