/** @jsxImportSource solid-js */
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Divider } from '../divider.tsx';

export const dividerStories: Story[] = [
  defineStory<unknown>({
    id: 'divider',
    layout: 'fill',
    group: 'Content',
    component: Divider,
    about: 'A horizontal line between two parts, with an optional label in it.',
    controls: {
      label: text('or', { type: 'JSX.Element', about: 'The text in the line. Empty text gives a plain line.' }),
      align: select(['center', 'start'], 'center', { about: 'The place of the label.' }),
    },
    presets: { plain: { label: '' }, start: { label: 'Earlier this week', align: 'start' } },
  }),
];
