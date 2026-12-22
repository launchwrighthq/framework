import { boolean, defineStory, number, type Story } from '../../../stories/index.mts';
import { CountUp } from '../count-up.tsx';

export const countUpStories: Story[] = [
  defineStory({
    id: 'count-up',
    group: 'Content',
    component: CountUp,
    about: 'A number that travels to its next value. Change the value to see it. Under reduced motion each value shows at once.',
    controls: {
      value: number(1248, { min: 0, max: 1_000_000, about: 'The number.' }),
      fromZero: boolean(false, { about: 'The first draw counts up from 0.' }),
    },
    presets: { decimals: { value: 98.6 },  'from zero': { fromZero: true } },
  }),
];
