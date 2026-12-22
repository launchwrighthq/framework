// The data and the mounts of the date component tests. Each case holds its value and logs it.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { render as solidRender } from 'solid-js/web';
import { type DateRangePreset, PRESET_DAYS } from '../../src/services/dates.mts';
import { ReactDates } from './react/dates.tsx';
import { SolidDates } from './solid/dates.tsx';

/** Each value that a component gave, in order. Tests clear it. */
export const changes: unknown[] = [];

/** 22 December 2026, 12:00 UTC, in a browser whose zone is UTC. */
export const FACTS = { now: Date.UTC(2026, 11, 22, 12), timeZone: 'UTC', viewport: 'desktop' } as const;

export const PRESETS: DateRangePreset[] = [
  { id: 'today', label: 'Today', days: PRESET_DAYS.today },
  { id: '7d', label: 'Last 7 days', days: PRESET_DAYS.last7 },
  { id: 'last-month', label: 'Last month', days: PRESET_DAYS.lastMonth },
  { id: 'all', label: 'All time', days: () => null },
];

/** 1 to 14 December 2026 in Berlin. */
export const HALF_MONTH = { from: Date.UTC(2026, 10, 30, 23), to: Date.UTC(2026, 11, 14, 23) };

export type DateCase = 'single' | 'range' | 'input' | 'time' | 'filter' | 'disabled';

export type MountDates = (name: DateCase, container: HTMLElement) => Promise<() => void>;

export const dateKits: Array<[string, MountDates]> = [
  ['solid', async (name, container) => solidRender(() => SolidDates({ name }), container)],
  [
    'react',
    async (name, container) => {
      const root = createRoot(container);
      await act(async () => root.render(createElement(ReactDates, { name })));
      return () => act(() => root.unmount());
    },
  ],
];
