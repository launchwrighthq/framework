/** @jsxImportSource solid-js */
import { defineStory, json, type Story, text } from '../../../stories/index.mts';
import { Count } from '../count.tsx';

export const countStories: Story[] = [
  defineStory({
    id: 'count',
    group: 'Content',
    component: Count,
    about: 'A number in a neutral pill, beside a title or on a tab. A placeholder of the same height shows until the first answer.',
    controls: {
      value: json(1284, { type: 'number | null', about: 'The number. Null shows the placeholder, and undefined shows nothing.' }),
      label: text('projects', { about: 'The unit for assistive technology.' }),
      locale: text('en-US', { about: 'The locale of the digit grouping.' }),
    },
    presets: { zero: { value: 0 }, loading: { value: null }, german: { value: 1284000, locale: 'de-DE' } },
  }),
];
