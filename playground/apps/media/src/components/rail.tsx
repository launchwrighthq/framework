/** @jsxImportSource solid-js */
import { For } from 'solid-js';
import type { Story } from '../catalogue.mts';
import { href } from '../screens.mts';
import { RailCard } from './poster-card.tsx';

export interface RailProps {
  title: string;
  stories: readonly Story[];
  /** Number the posters as a top list. */
  ranked?: boolean;
  /** The "All" link of the head. */
  more?: string;
}

/** A titled row of posters that scrolls sideways. */
export function Rail(props: RailProps) {
  return (
    <section class="media-section" aria-label={props.title}>
      <div class="media-section__head">
        <h2>{props.title}</h2>
        <a href={props.more ?? href('browse')}>All</a>
      </div>
      <div class="media-rail">
        <For each={props.stories}>{(story, i) => <RailCard story={story} rank={props.ranked ? i() + 1 : undefined} />}</For>
      </div>
    </section>
  );
}
