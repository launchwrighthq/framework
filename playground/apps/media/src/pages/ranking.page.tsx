/** @jsxImportSource solid-js */
import { head as defineHead } from '@launchwrighthq/client/solid';
import { ToggleGroup } from '@launchwrighthq/ui/solid';
import { createSignal, For } from 'solid-js';
import { type Period, ranking } from '../catalogue.mts';
import { useHostBack } from '../components/host-back.tsx';
import { StoryRow } from '../components/story-row.tsx';

export const head = defineHead(() => ({ title: 'Ranking' }));

const PERIODS = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];

/** The most watched stories of a period, numbered. */
export default function Ranking() {
  useHostBack();
  const [period, setPeriod] = createSignal<Period>('daily');
  return (
    <main class="media-page media-ranking">
      <h1 class="media-ranking__title">The most watched stories</h1>
      <ToggleGroup class="media-chips media-chips--center" label="Period" items={PERIODS} value={period()} onChange={(v) => setPeriod(v as Period)} />
      <ol class="media-list" aria-label="Ranking">
        <For each={ranking(period()).slice(0, 10)}>
          {(story, i) => (
            <li>
              <StoryRow story={story} rank={i() + 1} views={story.trend[period()]} />
            </li>
          )}
        </For>
      </ol>
    </main>
  );
}
