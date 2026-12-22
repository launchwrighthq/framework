/** @jsxImportSource solid-js */
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Badge } from '../badge.tsx';

const BADGE_TONES = ['neutral', 'primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'info'];

export const badgeStories: Story[] = [
  defineStory({
    id: 'badge',
    group: 'Content',
    component: Badge,
    about: 'A short label in a tinted pill, for a count, a category or a state.',
    controls: {
      children: text('Beta', { about: 'The badge text.' }),
      tone: select(BADGE_TONES, 'neutral', { type: 'BadgeTone', about: 'The colour of the badge.' }),
      variant: select(['solid', 'soft', 'outline'], 'solid', { type: 'BadgeVariant', about: 'Solid is the strongest and outline the quietest.' }),
      size: select(['sm', 'md'], 'md', { type: 'BadgeSize', about: '16 or 20 px high.' }),
    },
    presets: {
      success: { tone: 'success', children: 'Paid' },
      warning: { tone: 'warning', children: 'Due soon' },
      error: { tone: 'error', children: 'Overdue' },
      soft: { tone: 'success', variant: 'soft', children: 'Paid' },
      outline: { tone: 'warning', variant: 'outline', children: 'Due soon' },
      small: { size: 'sm', tone: 'info', variant: 'soft', children: '12' },
    },
  }),
];
