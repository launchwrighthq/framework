/** @jsxImportSource react */
import ImageOff from 'lucide-react/icons/image-off';
import { type ImgHTMLAttributes, type ReactNode, useEffect, useRef } from 'react';
import { type ImageFit, ImageMachine } from '../../services/machines/image.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/image.css';

export interface ImageProps {
  /** Null or a source that does not load shows the fallback. */
  src: string | null | undefined;
  /** The text alternative. Empty for a decoration. */
  alt: string;
  /** The sized candidates, as in the `srcset` of an `img`. When they fail, `src` loads. */
  srcSet?: string | undefined;
  /** The width of the frame for the choice of a candidate, as in the `sizes` of an `img`. */
  sizes?: string | undefined;
  /** The CSS `aspect-ratio` of the frame, so the page does not move when the image loads. Default `16 / 9`. */
  ratio?: string | undefined;
  /** `blur` shows the art whole over a blurred copy. `auto` does that only when a crop cuts over a third. Default `cover`. */
  fit?: ImageFit | undefined;
  /** What the frame shows without an image. Default: an icon. */
  fallback?: ReactNode;
  /** `eager` for an image in the first screen. Default `lazy`. */
  loading?: 'lazy' | 'eager' | undefined;
  /** The referrer that the image request sends. */
  referrerPolicy?: ImgHTMLAttributes<HTMLImageElement>['referrerPolicy'];
  className?: string | undefined;
}

/** An image in a frame of a fixed ratio, with sized candidates, a blur fill and a fallback. */
export function Image({ src, alt, srcSet, sizes, ratio, fit, fallback, loading, referrerPolicy, className }: ImageProps): ReactNode {
  const k = useKitClass('image');
  const art = useRef<HTMLImageElement>(null);
  const m = useKitMachine({ src, srcSet, fit }, (p) => new ImageMachine(p));
  useEffect(() => m.check(art.current), [m, src, fit]);
  const source = m.source();
  const shown = m.fit();
  const shared = { srcSet: m.candidates(), referrerPolicy, decoding: 'async', loading: loading ?? 'lazy', draggable: false } as const;
  return (
    <span className={cx(k('root', source !== null && shown !== 'cover' && shown), className)} style={{ aspectRatio: ratio ?? '16 / 9' }}>
      {source === null ? (
        <span className={k('fallback')} role={alt === '' ? undefined : 'img'} aria-label={alt === '' ? undefined : alt}>
          {fallback ?? <ImageOff aria-hidden="true" />}
        </span>
      ) : (
        <>
          {shown === 'blur' ? <img {...shared} className={k('wash')} sizes="64px" src={source} alt="" aria-hidden="true" /> : null}
          <img {...shared} ref={art} className={k('art')} sizes={shared.srcSet && sizes} src={source} alt={alt} onLoad={(event) => m.load(event.currentTarget)} onError={m.error} />
        </>
      )}
    </span>
  );
}
