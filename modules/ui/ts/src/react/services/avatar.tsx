/** @jsxImportSource react */
import { type ImgHTMLAttributes, type ReactNode, useEffect, useRef, useState } from 'react';
import { initialsOf } from '../../services/classes.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/avatar.css';

export interface AvatarProps {
  /** The person or thing the avatar shows. It is the image's text alternative. */
  name: string;
  src?: string;
  /** 24, 32, 40 or 56 px. Default `md`. */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** The referrer that the image request sends. Some image hosts refuse a foreign one: `no-referrer`. */
  referrerPolicy?: ImgHTMLAttributes<HTMLImageElement>['referrerPolicy'];
  className?: string;
}

/** An image with `alt`, or the initials with `role="img"` when there is no image or it does not load. */
export function Avatar({ name, src, size, referrerPolicy, className }: AvatarProps): ReactNode {
  const k = useKitClass('avatar');
  const image = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    // The image of a server page can fail before this component listens.
    if (src && image.current?.complete && image.current.naturalWidth === 0) setFailed(src);
  }, [src]);
  if (src && failed !== src) {
    return (
      <span className={cx(k('root', size ?? 'md'), className)}>
        <img ref={image} className={k('image')} referrerPolicy={referrerPolicy} src={src} alt={name} onError={() => setFailed(src)} />
      </span>
    );
  }
  return (
    <span className={cx(k('root', size ?? 'md'), className)} role="img" aria-label={name}>
      <span className={k('initials')} aria-hidden="true">
        {initialsOf(name)}
      </span>
    </span>
  );
}
