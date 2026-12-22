/** @jsxImportSource solid-js */
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Spinner } from '../spinner.tsx';

export const spinnerStories: Story[] = [
  defineStory({
    id: 'spinner',
    group: 'Feedback',
    component: Spinner,
    about: 'A busy indicator with an accessible name.',
    controls: {
      size: select(['sm', 'md', 'lg'], 'md', { about: '16, 24 or 40 px.' }),
      label: text('Loading', { about: 'The accessible name.' }),
    },
    presets: { saving: { label: 'Saving' }, small: { size: 'sm' }, large: { size: 'lg' } },
  }),
];
