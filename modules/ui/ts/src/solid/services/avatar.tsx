/** @jsxImportSource solid-js */
import { createSignal, onMount, Show, type JSX } from 'solid-js';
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
  referrerPolicy?: JSX.ImgHTMLAttributes<HTMLImageElement>['referrerPolicy'];
  class?: string;
}

/** An image with `alt`, or the initials with `role="img"` when there is no image or it does not load. */
export function Avatar(props: AvatarProps): JSX.Element {
  const k = useKitClass('avatar');
  const [failed, setFailed] = createSignal<string>();
  let image: HTMLImageElement | undefined;
  onMount(() => {
    // The image of a server page can fail before this component listens.
    if (props.src && image?.complete && image.naturalWidth === 0) setFailed(props.src);
  });
  return (
    <Show
      when={props.src && failed() !== props.src}
      fallback={
        <span class={cx(k('root', props.size ?? 'md'), props.class)} role="img" aria-label={props.name}>
          <span class={k('initials')} aria-hidden="true">
            {initialsOf(props.name)}
          </span>
        </span>
      }
    >
      <span class={cx(k('root', props.size ?? 'md'), props.class)}>
        <img ref={image} class={k('image')} referrerpolicy={props.referrerPolicy} src={props.src} alt={props.name} onError={() => setFailed(props.src)} />
      </span>
    </Show>
  );
}
