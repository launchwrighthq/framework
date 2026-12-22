/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { boolean, defineStory, json, type Story, text } from '../../../stories/index.mts';
import { StatCard } from '../stat-card.tsx';
import { actionButton } from './action-button.tsx';

interface StatCardStoryProps {
  label: string;
  value: string;
  hint: string;
  tip: string;
  live: boolean;
  corner: string;
  action: string;
  icon: string;
  secondary: string[];
  chart: boolean;
  loading: boolean;
}

function StatCardStory(props: StatCardStoryProps): JSX.Element {
  return (
    <div style={{ width: '280px' }}>
      <StatCard
        {...props}
        action={actionButton(props.action)}
        chart={
          props.chart ? (
            <svg viewBox="0 0 280 48" width="100%" height="48" preserveAspectRatio="none" style={{ display: 'block', color: 'var(--lw-color-primary)' }} aria-hidden="true">
              <path d="M0 40 L40 30 L80 34 L120 20 L160 24 L200 12 L240 16 L280 6 V48 H0 Z" fill="currentColor" opacity="0.15" />
              <path d="M0 40 L40 30 L80 34 L120 20 L160 24 L200 12 L240 16 L280 6" fill="none" stroke="currentColor" stroke-width="2" />
            </svg>
          ) : undefined
        }
      />
    </div>
  );
}

export const statCardStories: Story[] = [
  defineStory<unknown>({
    id: 'stat-card',
    group: 'Content',
    component: StatCard,
    render: StatCardStory,
    about: 'One figure with its label: a dashboard tile. While loading, a skeleton takes the place of the value.',
    controls: {
      label: text('Revenue', { about: 'The name of the figure.' }),
      value: text('$12,480', { type: 'JSX.Element', about: 'The figure.' }),
      hint: text('+8% on the last 30 days', { type: 'JSX.Element', about: 'A line under the value.' }),
      tip: text('', { about: 'The text of an (i) tooltip after the label.' }),
      live: boolean(false, { about: 'The figure updates live: a green dot and a green edge.' }),
      corner: text('', { type: 'JSX.Element', about: 'A comparison or a small control level with the label.' }),
      action: text('', { type: 'JSX.Element', about: 'A small control after the corner. This story shows the text in a button.' }),
      icon: text('', { type: 'JSX.Element', about: 'A glyph in a tinted tile on the right.' }),
      secondary: json([], { type: 'JSX.Element[]', about: 'One line or several lines under the value and the hint.' }),
      chart: boolean(false, { type: 'JSX.Element', about: 'A chart at the foot of the card. This story draws a sample line.' }),
      loading: boolean(false, { about: 'The value is still out: the card is busy.' }),
    },
    presets: {
      loading: { loading: true },
      'with corner': { corner: 'Dec', icon: '$' },
      'no hint': { hint: '' },
      live: { label: 'Online now', value: '128', hint: '', live: true, tip: 'People with an open page in the last minute.' },
      'several lines': { hint: '', secondary: ['Cards $9,120', 'Transfers $3,360'] },
      chart: { chart: true },
      action: { action: 'Open' },
    },
  }),
];
