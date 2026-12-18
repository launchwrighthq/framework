/** @jsxImportSource solid-js */
import { head as defineHead } from '@launchwrighthq/client/solid';
import { EmptyState, Tabs } from '@launchwrighthq/ui/solid';
import { For, Show } from 'solid-js';
import { storiesOf, storyById, TRENDING } from '../catalogue.mts';
import { EmptyBoxArt } from '../components/art.tsx';
import { useHostBack } from '../components/host-back.tsx';
import { StoryRow } from '../components/story-row.tsx';
import { href } from '../screens.mts';
import { HISTORY, saved } from '../state.mts';

export const head = defineHead(() => ({ title: 'Library' }));

function Saved() {
  return (
    <Show
      when={saved().length > 0}
      fallback={
        <div class="media-empty">
          <EmptyBoxArt />
          <EmptyState
            title="Nothing saved yet"
            description="Save a story and it shows up here."
            actions={
              <a class="media-link" href={href('browse')}>
                Browse stories
              </a>
            }
          />
        </div>
      }
    >
      <div class="media-list">
        <For each={storiesOf(saved())}>{(story) => <StoryRow story={story} saveable />}</For>
      </div>
    </Show>
  );
}

function History() {
  return (
    <div class="media-list">
      <For each={HISTORY}>
        {(entry) => {
          const story = storyById(entry.id);
          return (
            <StoryRow
              story={story}
              detail={
                <>
                  EP {entry.episode} / EP {story.episodes}
                  <span class="media-progress" role="progressbar" aria-valuemin={0} aria-valuemax={story.episodes} aria-valuenow={entry.episode} aria-label={`${story.title} progress`}>
                    <span style={{ width: `${Math.round((entry.episode / story.episodes) * 100)}%` }} />
                  </span>
                </>
              }
            />
          );
        }}
      </For>
    </div>
  );
}

/** The reader's stories: Saved and History tabs, then the trending list to start from. */
export default function Library() {
  useHostBack();
  return (
    <main class="media-page">
      <h1 class="media-title">Library</h1>
      <Tabs
        class="media-pills"
        label="Library"
        items={[
          { id: 'saved', label: 'Saved', content: () => <Saved /> },
          { id: 'history', label: 'History', content: () => <History /> },
        ]}
      />
      <section class="media-section media-section--ruled" aria-label="Trending now">
        <div class="media-section__head">
          <h2>Trending now</h2>
        </div>
        <div class="media-list">
          <For each={TRENDING.slice(0, 4)}>{(story, i) => <StoryRow story={story} rank={i() + 1} saveable />}</For>
        </div>
      </section>
    </main>
  );
}
