/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import type { Story } from '../catalogue.mts';
import { href } from '../screens.mts';
import { Poster } from './poster.tsx';

/** The poster marker: NEW, HOT, or the place in a top list. */
export function PosterBadge(props: { story: Story; rank?: number | undefined }) {
  const text = () => (props.rank !== undefined ? `TOP ${props.rank}` : props.story.badge?.toUpperCase());
  return (
    <Show when={text()}>
      <span class="media-badge" data-kind={props.rank !== undefined ? 'top' : props.story.badge}>
        {text()}
      </span>
    </Show>
  );
}

/** A story on a rail: the poster with its badge, the first genre and the title. */
export function RailCard(props: { story: Story; rank?: number | undefined }) {
  return (
    <a class="media-rail-card" href={href('story', { id: props.story.id })}>
      <div class="media-rail-card__art">
        <Poster story={props.story} />
        <PosterBadge story={props.story} rank={props.rank} />
      </div>
      <span class="media-tag">{props.story.genres[0]}</span>
      <span class="media-rail-card__title">{props.story.title}</span>
    </a>
  );
}

/** A story in the two-column grid: the poster in a card, the genres and the title. */
export function GridCard(props: { story: Story }) {
  return (
    <a class="media-grid-card" href={href('story', { id: props.story.id })}>
      <div class="media-grid-card__art">
        <Poster story={props.story} />
        <PosterBadge story={props.story} />
      </div>
      <div class="media-grid-card__tags">
        <For each={props.story.genres}>{(genre) => <span class="media-tag">{genre}</span>}</For>
      </div>
      <span class="media-grid-card__title">{props.story.title}</span>
    </a>
  );
}
