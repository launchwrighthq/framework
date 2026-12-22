/** @jsxImportSource solid-js */
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import { STATUS_TONES } from '../../../stories/services/sample-controls.mts';
import { StatusBadge } from '../status-badge.tsx';

export const statusBadgeStories: Story[] = [
  defineStory({
    id: 'status-badge',
    group: 'Content',
    component: StatusBadge,
    about: 'A state word with a coloured dot, for example "Active" or "Failed". The word carries the meaning, the colour only helps.',
    controls: {
      children: text('Active', { about: 'The state word.' }),
      tone: select(STATUS_TONES, 'success', { type: 'StatusTone', about: 'The colour of the dot.' }),
      variant: select(['', 'solid', 'soft', 'outline'], '', { type: 'BadgeVariant', about: 'Draws the word in a pill. Empty: the dot and the plain word.' }),
      size: select(['sm', 'md'], 'md', { type: 'BadgeSize', about: 'The size of the word.' }),
    },
    presets: { failed: { tone: 'error', children: 'Failed' }, pending: { tone: 'warning', children: 'Pending' }, draft: { tone: 'neutral', children: 'Draft' }, pill: { variant: 'soft' }, 'small pill': { variant: 'outline', size: 'sm' } },
  }),
];
