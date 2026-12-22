import { defineStory, type Story, text } from '../../../stories/index.mts';
import { LoadingPill } from '../loading-pill.tsx';

export const loadingPillStories: Story[] = [
  defineStory({
    id: 'loading-pill',
    group: 'Feedback',
    component: LoadingPill,
    about: 'A spinner and a word on a small raised pill, for a wait in a panel or a list.',
    controls: {
      label: text('Loading more rows', { about: 'The word after the spinner.' }),
    },
    presets: { short: { label: 'Loading' } },
  }),
];
