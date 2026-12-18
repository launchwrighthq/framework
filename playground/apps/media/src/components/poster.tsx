/** @jsxImportSource solid-js */
import { artSvg, svgUrl } from '../art/poster.mts';
import type { Story } from '../catalogue.mts';

/** Built art by story and shape. The art is pure, so the cache holds no state. */
const urls = new Map<string, string>();

function artUrl(story: Story, shape: 'poster' | 'wide'): string {
  const key = `${story.id}:${shape}`;
  let url = urls.get(key);
  if (url === undefined) {
    url = svgUrl(shape === 'poster' ? artSvg(story.art, 300, 400, story.title) : artSvg(story.art, 640, 400));
    urls.set(key, url);
  }
  return url;
}

export interface PosterProps {
  story: Story;
  /** `poster` is 3:4 with the lettered title, `wide` is 16:10 with no text. */
  shape?: 'poster' | 'wide';
  class?: string;
}

/** The generated art of a story. */
export function Poster(props: PosterProps) {
  return <img class={props.class} src={artUrl(props.story, props.shape ?? 'poster')} alt={props.shape === 'wide' ? '' : props.story.title} loading="lazy" decoding="async" />;
}
