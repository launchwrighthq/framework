/** @jsxImportSource solid-js */
import { platform } from '@launchwrighthq/client';
import { head as defineHead, loader, type PageProps } from '@launchwrighthq/client/solid';
import { Button } from '@launchwrighthq/ui/solid';
import Bookmark from 'lucide-solid/icons/bookmark';
import Eye from 'lucide-solid/icons/eye';
import Heart from 'lucide-solid/icons/heart';
import Play from 'lucide-solid/icons/play';
import Share2 from 'lucide-solid/icons/share-2';
import { createSignal, For, Show } from 'solid-js';
import { compact, storyById } from '../catalogue.mts';
import { useHostBack } from '../components/host-back.tsx';
import { Poster } from '../components/poster.tsx';
import { isSaved, toggleSaved } from '../state.mts';

/** `?id=` names the story; an unknown or missing id opens the first one. */
export const load = loader(({ query }) => ({ story: storyById(query['id']) }));

export const head = defineHead<typeof load>(({ data }) => ({ title: data.story.title, description: data.story.synopsis }));

/** One story: the art, the tags, the counters, the synopsis and the actions. */
export default function StoryDetail(props: PageProps<typeof load>) {
  useHostBack();
  const [open, setOpen] = createSignal(false);
  const [playing, setPlaying] = createSignal(false);
  const story = () => props.data.story;
  const share = () => platform().share(window.location.href, story().title);
  return (
    <main class="media-page media-detail">
      <div class="media-detail__hero">
        <Poster story={story()} shape="wide" />
        <button type="button" class="media-detail__share" aria-label="Share" onClick={share}>
          <Share2 size={20} />
        </button>
      </div>
      <h1 class="media-detail__title">{story().title}</h1>
      <div class="media-detail__tags">
        <Show when={story().badge}>
          <span class="media-badge" data-kind={story().badge}>
            {story().badge?.toUpperCase()}
          </span>
        </Show>
        <For each={story().genres}>{(genre) => <span class="media-chip">{genre}</span>}</For>
      </div>
      <div class="media-detail__counts">
        <span class="media-chip">{story().episodes} episodes</span>
        <span aria-label={`${compact(story().views)} views`}>
          <Eye size={20} aria-hidden="true" /> {compact(story().views)}
        </span>
        <span aria-label={`${compact(story().likes)} likes`}>
          <Heart size={20} aria-hidden="true" /> {compact(story().likes)}
        </span>
        <span aria-label={`${compact(story().saves)} saves`}>
          <Bookmark size={20} aria-hidden="true" /> {compact(story().saves)}
        </span>
      </div>
      <div class="media-detail__tags">
        <For each={story().moods}>{(mood) => <span class="media-chip">{mood}</span>}</For>
      </div>
      <h2 class="media-detail__head">Synopsis</h2>
      <p class="media-detail__synopsis" data-open={open() ? 'true' : undefined}>
        {story().synopsis}
      </p>
      <button type="button" class="media-link" aria-expanded={open()} onClick={() => setOpen(!open())}>
        {open() ? 'Read less' : 'Read more'}
      </button>
      <div class="media-actions">
        <Button class="media-button" onClick={() => setPlaying(true)}>
          <Play size={18} fill="currentColor" aria-hidden="true" />
          {playing() ? 'Playing episode 1' : 'Play episode 1'}
        </Button>
        <Button class="media-button media-button--outline" variant="secondary" aria-pressed={isSaved(story().id)} onClick={() => toggleSaved(story().id)}>
          {isSaved(story().id) ? 'Saved to library' : 'Save to library'}
        </Button>
      </div>
    </main>
  );
}
