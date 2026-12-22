/** @jsxImportSource solid-js */
import { date, defineStory, number, select, type Story } from '../../../stories/index.mts';
import { LOCALES } from '../../../stories/services/sample-controls.mts';
import { RelativeTime } from '../relative-time.tsx';

export const relativeTimeStories: Story[] = [
  defineStory({
    id: 'relative-time',
    group: 'Content',
    component: RelativeTime,
    about: 'A time as "5 minutes ago" in a time element. The exact time is its tooltip, and all texts of a page share one timer.',
    controls: {
      at: date('2026-12-15T09:30:00Z', { about: 'An ISO time, a Date or milliseconds.' }),
      tickMs: number(60_000, { min: 0, max: 600_000, step: 1000, about: 'Writes the text again on this interval, in milliseconds. 0 turns it off.' }),
      locale: select(LOCALES, 'en', { about: 'The language of the text.' }),
    },
    presets: { german: { locale: 'de' }, 'last year': { at: '2025-06-01T12:00:00Z' }, 'no tick': { tickMs: 0 } },
  }),
];
