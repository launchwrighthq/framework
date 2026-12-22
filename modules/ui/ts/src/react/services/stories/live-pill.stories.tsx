import { defineStory, number, type Story, text } from '../../../stories/index.mts';
import { LivePill } from '../live-pill.tsx';

export const livePillStories: Story[] = [
  defineStory({
    id: 'live-pill',
    group: 'Feedback',
    component: LivePill,
    about: 'A live count with its word and a dot. The dot pulses in green above zero, and is grey and still at zero.',
    controls: {
      count: number(15, { min: 0, max: 100_000, about: 'The live figure.' }),
      label: text('online', { about: 'The word after the count.' }),
    },
    presets: { zero: { count: 0, label: 'in checkout' } },
  }),
];
