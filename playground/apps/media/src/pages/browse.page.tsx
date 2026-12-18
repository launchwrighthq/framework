/** @jsxImportSource solid-js */
import { head as defineHead, type PageProps } from '@launchwrighthq/client/solid';
import { EmptyState, ToggleGroup } from '@launchwrighthq/ui/solid';
import { createSignal, For, Show } from 'solid-js';
import { browse, type Genre, GENRES } from '../catalogue.mts';
import { useHostBack } from '../components/host-back.tsx';
import { GridCard } from '../components/poster-card.tsx';

export const head = defineHead(() => ({ title: 'Browse' }));

const CHOICES = [{ value: 'All', label: 'All' }, ...GENRES.map((g) => ({ value: g, label: g }))];

/** The catalogue by genre: filter chips over a two-column poster grid. `?q=` filters by title. */
export default function Browse(props: PageProps) {
  useHostBack();
  const [genre, setGenre] = createSignal<Genre | 'All'>('All');
  const query = () => props.query['q'] ?? '';
  const stories = () => browse(genre(), query());
  return (
    <main class="media-page">
      <h1 class="media-title">{query() === '' ? 'Browse' : `Results for "${query()}"`}</h1>
      <ToggleGroup class="media-chips" label="Genre" items={CHOICES} value={genre()} onChange={(v) => setGenre(v as Genre | 'All')} />
      <Show when={stories().length > 0} fallback={<EmptyState class="media-empty" title="No story matches" description="Try another genre or a shorter search." />}>
        <div class="media-grid">
          <For each={stories()}>{(story) => <GridCard story={story} />}</For>
        </div>
      </Show>
    </main>
  );
}
