/** @jsxImportSource solid-js */
import { createSignal, For } from 'solid-js';
import { compact, type Story } from '../catalogue.mts';
import { href } from '../screens.mts';
import { Poster } from './poster.tsx';

/** The featured stories as slides that snap one by one, with a dot per slide. */
export function HeroCarousel(props: { stories: readonly Story[] }) {
  const [current, setCurrent] = createSignal(0);
  let track: HTMLDivElement | undefined;
  const onScroll = () => {
    if (track !== undefined && track.clientWidth > 0) setCurrent(Math.round(track.scrollLeft / track.clientWidth));
  };
  const show = (i: number) => track?.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
  return (
    <section class="media-hero" aria-roledescription="carousel" aria-label="Featured">
      <div class="media-hero__track" ref={track} onScroll={onScroll}>
        <For each={props.stories}>
          {(story, i) => (
            <a class="media-hero__slide" href={href('story', { id: story.id })} aria-label={`${story.title}, slide ${i() + 1} of ${props.stories.length}`}>
              <Poster class="media-hero__glow" story={story} shape="wide" />
              <div class="media-hero__text">
                <span class="media-badge" data-kind="top">
                  TOP {i() + 1}
                </span>
                <strong>{story.title}</strong>
                <span class="media-hero__meta">
                  <span class="media-tag">{story.genres[0]}</span>
                  {story.episodes} episodes, {compact(story.views)} views
                </span>
              </div>
              <Poster class="media-hero__poster" story={story} />
            </a>
          )}
        </For>
      </div>
      <div class="media-hero__dots">
        <For each={props.stories}>
          {(story, i) => <button type="button" aria-label={`Show ${story.title}`} aria-current={current() === i() ? 'true' : undefined} onClick={() => show(i())} />}
        </For>
      </div>
    </section>
  );
}
