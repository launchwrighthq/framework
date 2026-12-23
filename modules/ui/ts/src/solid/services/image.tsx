/** @jsxImportSource solid-js */
import ImageOff from 'lucide-solid/icons/image-off';
import { createEffect, createMemo, type JSX, on, Show } from 'solid-js';
import { type ImageFit, ImageMachine } from '../../services/machines/image.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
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
  fallback?: JSX.Element;
  /** `eager` for an image in the first screen. Default `lazy`. */
  loading?: 'lazy' | 'eager' | undefined;
  /** The referrer that the image request sends. */
  referrerPolicy?: JSX.ImgHTMLAttributes<HTMLImageElement>['referrerPolicy'];
  class?: string | undefined;
}

/** An image in a frame of a fixed ratio, with sized candidates, a blur fill and a fallback. */
export function Image(props: ImageProps): JSX.Element {
  const k = useKitClass('image');
  let art: HTMLImageElement | undefined;
  const m = new ImageMachine(() => ({ src: props.src, srcSet: props.srcSet, fit: props.fit }));
  const state = bindKitMachine(m);
  const read = <T,>(value: () => T) => createMemo(() => (state(), value()));
  const source = read(() => m.source());
  const candidates = read(() => m.candidates());
  const shown = read(() => m.fit());
  createEffect(on([() => props.src, () => props.fit], () => m.check(art)));
  return (
    <span class={cx(k('root', source() !== null && shown() !== 'cover' && shown()), props.class)} style={{ 'aspect-ratio': props.ratio ?? '16 / 9' }}>
      <Show
        when={source()}
        fallback={
          <span class={k('fallback')} role={props.alt === '' ? undefined : 'img'} aria-label={props.alt === '' ? undefined : props.alt}>
            {props.fallback ?? <ImageOff aria-hidden="true" />}
          </span>
        }
      >
        {(src) => (
          <>
            <Show when={shown() === 'blur'}>
              <img class={k('wash')} loading={props.loading ?? 'lazy'} decoding="async" draggable={false} referrerpolicy={props.referrerPolicy} sizes="64px" srcset={candidates()} src={src()} alt="" aria-hidden="true" />
            </Show>
            <img
              ref={art}
              class={k('art')}
              loading={props.loading ?? 'lazy'}
              decoding="async"
              draggable={false}
              referrerpolicy={props.referrerPolicy}
              sizes={candidates() && props.sizes}
              srcset={candidates()}
              src={src()}
              alt={props.alt}
              onLoad={(event) => m.load(event.currentTarget)}
              onError={m.error}
            />
          </>
        )}
      </Show>
    </span>
  );
}
