/** @jsxImportSource solid-js */
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import { CheckMark } from '../check-mark.tsx';

export const checkMarkStories: Story[] = [
  defineStory<unknown>({
    id: 'check-mark',
    group: 'Content',
    component: CheckMark,
    about: 'A check in a disc: a finished task or a confirmed payment.',
    controls: {
      tone: select(['success', 'muted'], 'success', { about: 'success for a finished step, muted for one that no longer matters.' }),
      size: select(['sm', 'md', 'lg'], 'md', { about: '16, 20 or 56 px.' }),
      label: text('', { about: 'The accessible name. Without one, assistive technology skips the mark.' }),
    },
    presets: { small: { size: 'sm' }, large: { size: 'lg', label: 'Paid' }, muted: { tone: 'muted' } },
  }),
];
