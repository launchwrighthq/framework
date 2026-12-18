/** @jsxImportSource solid-js */
import Bookmark from 'lucide-solid/icons/bookmark';
import BookmarkCheck from 'lucide-solid/icons/bookmark-check';
import Flame from 'lucide-solid/icons/flame';
import { type JSX, Show } from 'solid-js';
import { compact, type Story } from '../catalogue.mts';
import { href } from '../screens.mts';
import { isSaved, toggleSaved } from '../state.mts';
import { PosterBadge } from './poster-card.tsx';
import { Poster } from './poster.tsx';

export interface StoryRowProps {
  story: Story;
  /** The place in a top list: a number before the poster and a TOP badge. */
  rank?: number;
  /** The line under the tags, such as the episode. */
  detail?: JSX.Element;
  /** The views on the right, with a flame. */
  views?: number;
  /** A save button on the right. */
  saveable?: boolean;
}

/** One story in a list: poster, title, badge and genre, and an end part. */
export function StoryRow(props: StoryRowProps) {
  return (
    <div class="media-row" data-rank={props.rank}>
      <Show when={props.rank}>{(rank) => <span class="media-row__rank">{rank()}</span>}</Show>
      <a class="media-row__main" href={href('story', { id: props.story.id })}>
        <Poster class="media-row__art" story={props.story} />
        <span class="media-row__body">
          <span class="media-row__title">{props.story.title}</span>
          <span class="media-row__tags">
            <PosterBadge story={props.story} rank={props.rank !== undefined && props.rank <= 3 ? props.rank : undefined} />
            <span class="media-tag">{props.story.genres[0]}</span>
          </span>
          <Show when={props.detail}>
            <span class="media-row__detail">{props.detail}</span>
          </Show>
        </span>
      </a>
      <Show when={props.views !== undefined}>
        <span class="media-row__views">
          {compact(props.views ?? 0)}
          <Flame size={18} aria-hidden="true" />
        </span>
      </Show>
      <Show when={props.saveable}>
        <button type="button" class="media-row__save" aria-pressed={isSaved(props.story.id)} aria-label={`Save ${props.story.title}`} onClick={() => toggleSaved(props.story.id)}>
          <Show when={isSaved(props.story.id)} fallback={<Bookmark size={22} />}>
            <BookmarkCheck size={22} />
          </Show>
        </button>
      </Show>
    </div>
  );
}
